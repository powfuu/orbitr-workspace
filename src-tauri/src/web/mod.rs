//! Built-in browser. Each tab is a native web view (WKWebView / WebView2) placed over the UI, created
//! with wry directly: pages never get Tauri's IPC, so a site can't reach Orbitr's commands. Its only
//! way out is `bridge.js`, whose messages are treated as data.

mod capture;
pub mod library;
mod video;

use capture::Frame;
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

const BRIDGE: &str = include_str!("bridge.js");
/// How far back a page can be saved; the UI stops recordings at this mark too.
const MAX_SECS: u64 = 300;
const VIDEO_SIDE: u32 = 1440;
const MAX_STILL_BYTES: usize = 64 << 20;

thread_local! {
    // Web views only live on the main thread.
    static VIEWS: RefCell<HashMap<String, wry::WebView>> = RefCell::new(HashMap::new());
    static CONTEXT: RefCell<Option<wry::WebContext>> = const { RefCell::new(None) };
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|d| d.join("web-captures")).map_err(|e| e.to_string())
}

/// Runs `f` on the main thread and waits. Callers are `async` commands or workers, never the main thread.
fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || drop(tx.send(f(&handle)))).map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(20)).map_err(|_| "the app is busy".to_string())?
}

fn with_view<T: Send + 'static>(app: &AppHandle, id: String, f: impl FnOnce(&wry::WebView) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    on_main(app, move |_| VIEWS.with_borrow(|v| f(v.get(&id).ok_or("the page is closed")?)))
}

fn snapshot(app: &AppHandle, id: &str, max_side: u32) -> Result<Frame, String> {
    let (tx, rx) = mpsc::channel();
    with_view(app, id.to_string(), move |v| {
        capture::snapshot(v, max_side, Box::new(move |f| drop(tx.send(f))));
        Ok(())
    })?;
    rx.recv_timeout(Duration::from_secs(4)).map_err(|_| "the page didn't answer the capture".to_string())?
}

#[derive(Deserialize, Clone, Copy)]
pub struct Bounds {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    visible: bool,
}

impl Bounds {
    fn rect(self) -> wry::Rect {
        wry::Rect {
            position: wry::dpi::LogicalPosition::new(self.x, self.y).into(),
            size: wry::dpi::LogicalSize::new(self.w.max(1.0), self.h.max(1.0)).into(),
        }
    }
}

#[derive(Serialize, Clone)]
struct Message {
    id: String,
    body: String,
}

fn allowed(url: &str) -> bool {
    ["http://", "https://", "about:", "blob:", "data:"].iter().any(|p| url.get(..p.len()).is_some_and(|s| s.eq_ignore_ascii_case(p)))
}

/// Creates the page's web view, or navigates it when it already exists.
#[tauri::command(async)]
pub fn web_open(app: AppHandle, id: String, url: String, bounds: Bounds) -> Result<(), String> {
    if !allowed(&url) {
        return Err("only http(s) addresses can be opened".into());
    }
    on_main(&app, move |app| {
        if let Some(r) = VIEWS.with_borrow(|v| v.get(&id).map(|v| v.load_url(&url))) {
            return r.map_err(|e| e.to_string());
        }
        let window = app.get_webview_window("main").ok_or("no window")?;
        // Own profile: cookies and storage survive restarts and stay apart from the app's.
        let profile = app.path().app_data_dir().map_err(|e| e.to_string())?.join("web-profile");
        let (ipc, title, popup) = (app.clone(), app.clone(), app.clone());
        let (ipc_id, title_id, popup_id) = (id.clone(), id.clone(), id.clone());
        let send = |app: &AppHandle, id: &str, body: String| drop(app.emit_to("main", "web-message", Message { id: id.into(), body }));
        let view = CONTEXT.with_borrow_mut(|ctx| {
            wry::WebViewBuilder::new_with_web_context(ctx.get_or_insert_with(|| wry::WebContext::new(Some(profile))))
                .with_initialization_script_for_main_only(BRIDGE, true)
                .with_ipc_handler(move |req| send(&ipc, &ipc_id, req.into_body()))
                .with_document_title_changed_handler(move |t| send(&title, &title_id, serde_json::json!([{ "k": "title", "title": t }]).to_string()))
                .with_navigation_handler(|u| allowed(&u))
                // Links that open a window go through the UI, which shows them in a new web tab.
                .with_new_window_req_handler(move |u, _| {
                    send(&popup, &popup_id, serde_json::json!([{ "k": "popup", "url": u }]).to_string());
                    wry::NewWindowResponse::Deny
                })
                .with_devtools(true)
                .with_accept_first_mouse(true)
                .with_back_forward_navigation_gestures(true)
                .with_focused(false)
                .with_visible(bounds.visible)
                .with_bounds(bounds.rect())
                .with_url(&url)
                .build_as_child(&window)
                .map_err(|e| e.to_string())
        })?;
        VIEWS.with_borrow_mut(|v| v.insert(id, view));
        Ok(())
    })
}

#[tauri::command(async)]
pub fn web_bounds(app: AppHandle, id: String, bounds: Bounds) -> Result<(), String> {
    with_view(&app, id, move |v| {
        if bounds.visible {
            v.set_bounds(bounds.rect()).map_err(|e| e.to_string())?;
        }
        v.set_visible(bounds.visible).map_err(|e| e.to_string())
    })
}

#[tauri::command(async)]
pub fn web_action(app: AppHandle, id: String, action: String) -> Result<(), String> {
    with_view(&app, id, move |v| {
        match action.as_str() {
            "back" => v.go_back(),
            "forward" => v.go_forward(),
            "reload" => v.reload(),
            "focus" => v.focus(),
            "devtools" => {
                v.open_devtools();
                Ok(())
            }
            _ => return Err(format!("unknown action: {action}")),
        }
        .map_err(|e| e.to_string())
    })
}

/// Runs a script in the page (bridge calls and the console prompt). Answers come back as messages.
#[tauri::command(async)]
pub fn web_eval(app: AppHandle, id: String, script: String) -> Result<(), String> {
    with_view(&app, id, move |v| v.evaluate_script(&script).map_err(|e| e.to_string()))
}

#[tauri::command(async)]
pub fn web_close(app: AppHandle, rec: State<'_, Recordings>, id: String) -> Result<(), String> {
    web_record_stop(rec, id.clone());
    on_main(&app, move |_| {
        let view = VIEWS.with_borrow_mut(|v| v.remove(&id));
        drop(view);
        Ok(())
    })
}

/// A JPEG of the page: stands in for the native view while a menu or dialog is over it.
#[tauri::command(async)]
pub fn web_still(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(snapshot(&app, &id, 1600)?.jpeg(80)?))
}

/// Saves a full-resolution PNG as a new item and copies it to the clipboard.
#[tauri::command(async)]
pub fn web_shot(app: AppHandle, id: String, copy: bool) -> Result<String, String> {
    let png = snapshot(&app, &id, 8192)?.png()?;
    let (item, dir) = library::create(&root(&app)?, "shot")?;
    let file = dir.join("screenshot.png");
    std::fs::write(&file, png).map_err(|e| e.to_string())?;
    if copy {
        copy_to_clipboard(&file, true)?;
    }
    Ok(item)
}

/// The last minutes of a page: any piece of them can be saved after the fact.
struct Film {
    mp4: video::Mp4,
    /// (ms since the start, JPEG) of each moment the picture changed.
    stills: VecDeque<(u64, Vec<u8>)>,
    still_bytes: usize,
}

struct Job {
    started: Instant,
    started_at: u64,
    stop: Arc<AtomicBool>,
    film: Arc<Mutex<Film>>,
    worker: std::thread::JoinHandle<Result<(), String>>,
}

#[derive(Default)]
pub struct Recordings(Mutex<HashMap<String, Job>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recorded {
    item: String,
    started_at: u64,
    seconds: f64,
    bytes: u64,
    /// Stills kept in `frames/<ms>.jpg`, in ms since the start.
    frames: Vec<u64>,
}

/// Starts filming a page if it isn't being filmed already. Returns the time (epoch ms) from which there is picture.
#[tauri::command(async)]
pub fn web_record_start(app: AppHandle, rec: State<'_, Recordings>, id: String) -> Result<u64, String> {
    let mut jobs = rec.0.lock().unwrap();
    if jobs.get(&id).is_some_and(|j| !j.worker.is_finished()) {
        return Ok(now_ms());
    }
    let first = snapshot(&app, &id, VIDEO_SIDE)?; // fails early if the page can't be filmed
    let film = Arc::new(Mutex::new(Film { mp4: video::Mp4::new(first.w, first.h)?, stills: VecDeque::new(), still_bytes: 0 }));
    let stop = Arc::new(AtomicBool::new(false));
    let (started, started_at) = (Instant::now(), now_ms());
    let (halt, page, reel) = (stop.clone(), id.clone(), film.clone());
    let worker = std::thread::spawn(move || {
        let slot = Duration::from_micros(1_000_000 / video::FPS as u64);
        let (mut last_sig, mut last_still, mut changed) = (None, None::<u64>, Instant::now());
        let mut frame = Some(first);
        while !halt.load(Ordering::Relaxed) {
            let t = started.elapsed();
            if frame.is_none() {
                frame = match snapshot(&app, &page, VIDEO_SIDE) {
                    Ok(f) => Some(f),
                    Err(e) if e == "the page is closed" => break,
                    Err(_) => None, // e.g. mid-navigation: the previous image fills the gap
                };
            }
            if let Some(f) = frame.take() {
                let ms = t.as_millis() as u64;
                let sig = Some(f.signature());
                let still = if last_still.is_none_or(|l| ms >= l + 400) && last_sig != sig { Some(f.jpeg(82)?) } else { None };
                let mut film = reel.lock().unwrap();
                film.mp4.push(&f, tick(ms))?;
                if let Some(jpg) = still {
                    film.still_bytes += jpg.len();
                    film.stills.push_back((ms, jpg));
                    (last_sig, last_still, changed) = (sig, Some(ms), Instant::now());
                }
                let oldest = ms.saturating_sub(MAX_SECS * 1000);
                film.mp4.forget_before(tick(oldest));
                while film.stills.len() > 1 && (film.stills[1].0 <= oldest || film.still_bytes > MAX_STILL_BYTES) {
                    film.still_bytes -= film.stills.pop_front().map_or(0, |s| s.1.len());
                }
            }
            // Nothing moves: look less often, so filming in the background costs little.
            let pace = if changed.elapsed().as_secs() >= 3 { slot * 4 } else { slot };
            std::thread::sleep(pace.saturating_sub(started.elapsed() - t).max(Duration::from_millis(4)));
        }
        Ok(())
    });
    jobs.insert(id, Job { started, started_at, stop, film, worker });
    Ok(started_at)
}

fn tick(ms: u64) -> usize {
    (ms * video::FPS as u64 / 1000) as usize
}

/// How long the screen takes to show what an event caused. Same value in report.ts.
const SETTLE_MS: u64 = 700;

/// Keeps the still shown at each marker (plus first and last), at most `max`.
fn pick_stills(all: &[u64], markers: &[u64], max: usize) -> Vec<u64> {
    let mut keep: Vec<u64> = all.first().into_iter().chain(all.last()).copied().collect();
    for m in markers {
        // Stills exist only where the picture changed: the last one shortly after the event shows its effect.
        if let Some(f) = all.iter().rev().find(|f| **f <= m + SETTLE_MS).or(all.first()) {
            if keep.len() < max && !keep.contains(f) {
                keep.push(*f);
            }
        }
    }
    // Spare room: spread the rest evenly so quiet stretches are covered too.
    let step = (all.len() / max.max(1)).max(1);
    for f in all.iter().step_by(step) {
        if keep.len() < max && !keep.contains(f) {
            keep.push(*f);
        }
    }
    keep.sort_unstable();
    keep.dedup();
    keep
}

/// Saves what was filmed between two moments (epoch ms) while filming goes on. `markers` are the moments
/// worth a still, most important first.
#[tauri::command(async)]
pub fn web_record_cut(app: AppHandle, rec: State<'_, Recordings>, id: String, from: u64, to: u64, markers: Vec<u64>) -> Result<Recorded, String> {
    let (film, started, started_at) = {
        let jobs = rec.0.lock().unwrap();
        let j = jobs.get(&id).ok_or("this page isn't being filmed")?;
        (j.film.clone(), j.started, j.started_at)
    };
    let root = root(&app)?;
    let (item, dir) = library::create(&root, "rec")?;
    let save = || -> Result<Recorded, String> {
        let mut film = film.lock().unwrap();
        let now = started.elapsed().as_millis() as u64;
        let (from, to) = (from.saturating_sub(started_at), to.saturating_sub(started_at).min(now));
        film.mp4.pad_to(tick(to))?;
        let file = dir.join("video.mp4");
        let first = film.mp4.write(tick(from), tick(to), &file)?;
        let zero = first as u64 * 1000 / video::FPS as u64;
        // What was on screen when the piece starts is the last change before it.
        let start = film.stills.iter().rposition(|s| s.0 <= zero).unwrap_or(0);
        let piece: Vec<(u64, &Vec<u8>)> = film.stills.iter().skip(start).filter(|s| s.0 <= to).map(|(ms, jpg)| (ms.saturating_sub(zero), jpg)).collect();
        let all: Vec<u64> = piece.iter().map(|s| s.0).collect();
        let markers: Vec<u64> = markers.iter().map(|m| m.saturating_sub(started_at + zero)).collect();
        let frames = pick_stills(&all, &markers, 24);
        std::fs::create_dir_all(dir.join("frames")).map_err(|e| e.to_string())?;
        for (ms, jpg) in piece.iter().filter(|s| frames.contains(&s.0)) {
            std::fs::write(dir.join(format!("frames/{ms:06}.jpg")), jpg).map_err(|e| e.to_string())?;
        }
        Ok(Recorded { item: item.clone(), started_at: started_at + zero, seconds: to.saturating_sub(zero) as f64 / 1000.0, bytes: std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0), frames })
    };
    let result = save();
    if result.is_err() {
        let _ = library::delete(&root, &item);
    }
    result
}

/// Stops filming and forgets what wasn't saved.
#[tauri::command(async)]
pub fn web_record_stop(rec: State<'_, Recordings>, id: String) {
    if let Some(job) = rec.0.lock().unwrap().remove(&id) {
        job.stop.store(true, Ordering::Relaxed);
    }
}

#[tauri::command(async)]
pub fn web_item_new(app: AppHandle, kind: String) -> Result<String, String> {
    Ok(library::create(&root(&app)?, &kind)?.0)
}

#[tauri::command(async)]
pub fn web_item_save(app: AppHandle, item: String, files: BTreeMap<String, String>) -> Result<(), String> {
    library::save(&root(&app)?, &item, &files)
}

#[tauri::command(async)]
pub fn web_items(app: AppHandle) -> Result<Vec<serde_json::Value>, String> {
    Ok(library::list(&root(&app)?))
}

#[tauri::command(async)]
pub fn web_item_read(app: AppHandle, item: String, name: String) -> Result<tauri::ipc::Response, String> {
    let bytes = std::fs::read(library::file_path(&root(&app)?, &item, &name)?).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command(async)]
pub fn web_item_delete(app: AppHandle, item: String) -> Result<(), String> {
    library::delete(&root(&app)?, &item)
}

#[tauri::command(async)]
pub fn web_item_share(app: AppHandle, item: String, project: String) -> Result<String, String> {
    library::share(&root(&app)?, &item, std::path::Path::new(&project)).map(|p| p.to_string_lossy().into_owned())
}

/// Copies a screenshot (as an image) or a video (as a file) so it pastes into Slack, Jira, Finder…
#[tauri::command(async)]
pub fn web_item_copy(app: AppHandle, item: String, name: String) -> Result<(), String> {
    copy_to_clipboard(&library::file_path(&root(&app)?, &item, &name)?, name.ends_with(".png"))
}

#[tauri::command(async)]
pub fn web_item_path(app: AppHandle, item: String) -> Result<String, String> {
    Ok(library::item_dir(&root(&app)?, &item)?.to_string_lossy().into_owned())
}

fn copy_to_clipboard(file: &std::path::Path, image: bool) -> Result<(), String> {
    // Paths go in as arguments / environment, never into the script text.
    #[cfg(target_os = "macos")]
    let out = {
        let script = if image {
            "on run argv\nset the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)\nend run"
        } else {
            "on run argv\nset the clipboard to (POSIX file (item 1 of argv))\nend run"
        };
        crate::process::command("/usr/bin/osascript").args(["-e", script]).arg(file).output()
    };
    #[cfg(windows)]
    let out = {
        let script = if image {
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[System.Drawing.Image]::FromFile($env:ORBITR_FILE); [System.Windows.Forms.Clipboard]::SetImage($i); $i.Dispose()"
        } else {
            "Set-Clipboard -LiteralPath $env:ORBITR_FILE"
        };
        crate::process::command("powershell").args(["-NoProfile", "-STA", "-Command", script]).env("ORBITR_FILE", file).output()
    };
    #[cfg(not(any(target_os = "macos", windows)))]
    let out: std::io::Result<std::process::Output> = Err(std::io::Error::other(format!("not supported ({}, {image})", file.display())));
    match out {
        Ok(o) if o.status.success() => Ok(()),
        Ok(o) => Err(String::from_utf8_lossy(&o.stderr).trim().to_string()),
        Err(e) => Err(e.to_string()),
    }
}

#[derive(Serialize)]
pub struct DevServer {
    url: String,
    title: String,
}

/// Web apps answering on this machine's usual dev ports.
#[tauri::command]
pub async fn web_dev_servers() -> Vec<DevServer> {
    // ponytail: usual ports only; any other can be typed | upgrade: list the machine's listening sockets
    let ports = [3333, 4000, 4173, 4300, 4321, 5000, 5500, 6006, 7000, 8000, 8100, 8101, 8888, 9000].into_iter().chain(3000..=3010).chain(4200..=4210).chain(5173..=5183).chain(8080..=8090);
    let Ok(client) = reqwest::Client::builder().timeout(Duration::from_millis(1500)).no_proxy().build() else { return vec![] };
    let probes = ports.map(|port: u16| {
        let client = client.clone();
        async move {
            let url = format!("http://localhost:{port}");
            let res = client.get(&url).header("accept", "text/html").send().await.ok()?;
            let html = res.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|t| t.contains("text/html"));
            if !html {
                return None;
            }
            let body = res.text().await.unwrap_or_default();
            let title = body.split_once("<title>").and_then(|(_, r)| r.split_once("</title>")).map(|(t, _)| t.trim().chars().take(60).collect()).unwrap_or_default();
            Some(DevServer { url, title })
        }
    });
    futures_util::future::join_all(probes).await.into_iter().flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_load() {
        assert!(allowed("http://localhost:4200") && allowed("HTTPS://x.dev") && allowed("about:blank"));
        assert!(!allowed("file:///etc/passwd") && !allowed("javascript:alert(1)") && !allowed("ñ"));
    }

    #[test]
    fn stills_follow_the_markers() {
        let all: Vec<u64> = (0..100).map(|i| i * 500).collect();
        let s = pick_stills(&all, &[1200, 49_400, 999_999], 6);
        assert!(s.contains(&0) && s.contains(&1500) && s.contains(&49_500));
        assert!(s.len() <= 6 && s.windows(2).all(|w| w[0] < w[1]));
        assert!(pick_stills(&[], &[5], 6).is_empty());
    }
}
