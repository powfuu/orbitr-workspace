//! Read-only Jira Cloud access. The API token lives only in the macOS Keychain; every request is
//! checked against an `*.atlassian.net` site and a short list of read-only REST paths.

use base64::Engine;

const SERVICE: &str = "orbitr-jira";
const MAX_ATTACHMENT: usize = 10 * 1024 * 1024;

fn valid_site(site: &str) -> bool {
    let Some(name) = site.strip_suffix(".atlassian.net") else { return false };
    !name.is_empty()
        && name.len() <= 63
        && !name.starts_with('-')
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn valid_key(k: &str) -> bool {
    let Some((proj, num)) = k.split_once('-') else { return false };
    proj.len() >= 2
        && proj.chars().next().is_some_and(|c| c.is_ascii_uppercase())
        && proj.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && !num.is_empty()
        && num.chars().all(|c| c.is_ascii_digit())
}

/// Read-only REST paths under /rest/api/3/: `myself`, `field`, `search/jql?…`, `issue/<KEY>[?…]`.
fn valid_path(path: &str) -> bool {
    let safe = !path.contains("..") && !path.contains('#') && !path.contains('@') && !path.contains("//") && path.chars().all(|c| c.is_ascii_graphic());
    if !safe {
        return false;
    }
    if path == "myself" || path == "field" || path.starts_with("search/jql?") {
        return true;
    }
    match path.strip_prefix("issue/") {
        Some(rest) => {
            let key = rest.split('?').next().unwrap_or("");
            valid_key(key) && !rest[key.len()..].contains('/')
        }
        None => false,
    }
}

const SAFE_QUERY: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "%&=-_.,*+~():".contains(c);

/// The only calls Orbitr makes: method + path → URL path under the site. Reads as before, plus the
/// few edits the issue page offers (status, sprint, fields, assignee, comment). Anything else: None.
fn route(method: &str, path: &str) -> Option<String> {
    if path.contains("..") || path.contains('#') || path.contains('@') || path.contains("//") || !path.chars().all(|c| c.is_ascii_graphic()) {
        return None;
    }
    let (p, q) = path.split_once('?').unwrap_or((path, ""));
    if !q.chars().all(SAFE_QUERY) {
        return None;
    }
    let seg: Vec<&str> = p.split('/').collect();
    let num = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    let api = |p: &str| Some(format!("/rest/api/3/{p}"));
    let agile = |p: &str| Some(format!("/rest/agile/1.0/{p}"));
    match (method, seg.as_slice()) {
        ("GET", _) if valid_path(path) => api(path),
        ("GET", ["issue", k, "transitions"]) if valid_key(k) => api(path),
        ("GET", ["user", "assignable", "search"]) if q.starts_with("issueKey=") => api(path),
        ("GET", ["user", "search"]) if q.starts_with("query=") => api(path),
        ("GET", ["agile", "board"]) if q.starts_with("projectKeyOrId=") => agile(&path[6..]),
        ("GET", ["agile", "board", id, "sprint"]) if num(id) => agile(&path[6..]),
        ("POST", ["issue", k, "transitions" | "comment"]) if valid_key(k) && q.is_empty() => api(path),
        ("PUT", ["issue", k]) if valid_key(k) && q.is_empty() => api(path),
        ("PUT", ["issue", k, "assignee"]) if valid_key(k) && q.is_empty() => api(path),
        ("POST", ["agile", "sprint", id, "issue"]) if num(id) && q.is_empty() => agile(&path[6..]),
        // Comment reactions: Atlassian's reactions service (what Jira's web uses; not in the REST API).
        ("GET", ["tenant_info"]) if q.is_empty() => Some("/_edge/tenant_info".into()),
        ("POST", ["reactions", "view"]) if q.is_empty() => Some("/gateway/api/reactions/reactions/view".into()),
        ("POST", ["reactions"]) if q.is_empty() => Some("/gateway/api/reactions/reactions".into()),
        ("DELETE", ["reactions"]) if q.starts_with("ari=") => Some(format!("/gateway/api/reactions/{path}")),
        _ => None,
    }
}

fn account(site: &str, email: &str) -> String {
    format!("{email} {site}")
}

#[cfg(target_os = "macos")]
mod keychain {
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
    pub fn get(acc: &str) -> Option<String> {
        get_generic_password(super::SERVICE, acc).ok().and_then(|b| String::from_utf8(b).ok())
    }
    pub fn set(acc: &str, token: &str) -> Result<(), String> {
        set_generic_password(super::SERVICE, acc, token.as_bytes()).map_err(|e| e.to_string())
    }
    pub fn delete(acc: &str) {
        let _ = delete_generic_password(super::SERVICE, acc);
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain {
    pub fn get(_: &str) -> Option<String> {
        None
    }
    pub fn set(_: &str, _: &str) -> Result<(), String> {
        Err("Jira needs the macOS Keychain".into())
    }
    pub fn delete(_: &str) {}
}

async fn get(site: &str, email: &str, token: &str, url: &str) -> Result<reqwest::Response, String> {
    send(site, email, token, reqwest::Method::GET, url, None).await
}

async fn send(site: &str, email: &str, token: &str, method: reqwest::Method, url: &str, body: Option<serde_json::Value>) -> Result<reqwest::Response, String> {
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{email}:{token}"));
    let mut req = reqwest::Client::new().request(method, url);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req
        .header("Authorization", format!("Basic {auth}"))
        .header("Accept", "application/json")
        .header("User-Agent", "orbitr-workspace")
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    match res.status().as_u16() {
        200..=299 => Ok(res),
        401 | 403 => Err(format!("Jira refused the token for {email} on {site} — reconnect with a new API token")),
        404 => Err("not found (or you don't have access)".into()),
        400 => Err(format!("Jira rejected the change: {}", res.text().await.unwrap_or_default().chars().take(400).collect::<String>())),
        s => Err(format!("Jira answered {s}")),
    }
}

fn checked(site: &str, email: &str) -> Result<String, String> {
    if !valid_site(site) {
        return Err("site must look like yourcompany.atlassian.net".into());
    }
    keychain::get(&account(site, email)).ok_or_else(|| "not connected to Jira".into())
}

/// Checks the token against /myself, then stores it. Returns your display name.
#[tauri::command]
pub async fn jira_connect(site: String, email: String, token: String) -> Result<String, String> {
    if !valid_site(&site) {
        return Err("site must look like yourcompany.atlassian.net".into());
    }
    let me: serde_json::Value = get(&site, &email, &token, &format!("https://{site}/rest/api/3/myself")).await?.json().await.map_err(|e| e.to_string())?;
    keychain::set(&account(&site, &email), &token)?;
    Ok(me["displayName"].as_str().unwrap_or(&email).to_string())
}

#[tauri::command]
pub fn jira_disconnect(site: String, email: String) {
    keychain::delete(&account(&site, &email));
    keychain::delete(&session_account(&site, &email));
}

#[tauri::command]
pub fn jira_connected(site: String, email: String) -> bool {
    valid_site(&site) && keychain::get(&account(&site, &email)).is_some()
}

/// GET /rest/api/3/<path> (read-only paths only) → JSON text.
#[tauri::command]
pub async fn jira_get(site: String, email: String, path: String) -> Result<String, String> {
    let token = checked(&site, &email)?;
    if !valid_path(&path) {
        return Err("path not allowed".into());
    }
    get(&site, &email, &token, &format!("https://{site}/rest/api/3/{path}")).await?.text().await.map_err(|e| e.to_string())
}

async fn fetch_attachment(site: &str, email: &str, id: &str) -> Result<(String, Vec<u8>), String> {
    let token = checked(site, email)?;
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("bad attachment id".into());
    }
    let res = get(site, email, &token, &format!("https://{site}/rest/api/3/attachment/content/{id}")).await?;
    let mime = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
    if res.content_length().is_some_and(|n| n as usize > MAX_ATTACHMENT) {
        return Err("attachment too large".into());
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_ATTACHMENT {
        return Err("attachment too large".into());
    }
    Ok((mime, bytes.to_vec()))
}

/// One allow-listed Jira call (see `route`): reads and the issue-page edits. Returns the response text.
#[tauri::command]
pub async fn jira_send(site: String, email: String, method: String, path: String, body: Option<String>) -> Result<String, String> {
    let token = checked(&site, &email)?;
    let Some(p) = route(&method, &path) else { return Err(format!("{method} {path} not allowed")) };
    let body = body.map(|b| serde_json::from_str::<serde_json::Value>(&b).map_err(|e| e.to_string())).transpose()?;
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let url = format!("https://{site}{p}");
    if p.starts_with("/gateway/api/reactions/") {
        return send_web(&site, &email, m, &url, body).await;
    }
    send(&site, &email, &token, m, &url, body).await?.text().await.map_err(|e| e.to_string())
}

const SESSION_COOKIE: &str = "tenant.session.token";
fn session_account(site: &str, email: &str) -> String {
    format!("web {email} {site}")
}

/// Reactions only accept Jira's web session (an API token gets 401), so they go with the session
/// cookie saved by `jira_web_login`.
async fn send_web(site: &str, email: &str, method: reqwest::Method, url: &str, body: Option<serde_json::Value>) -> Result<String, String> {
    let Some(session) = keychain::get(&session_account(site, email)) else { return Err("needs web sign-in".into()) };
    let mut req = reqwest::Client::new()
        .request(method, url)
        .header("Cookie", format!("{SESSION_COOKIE}={session}"))
        .header("Accept", "application/json")
        .header("Origin", format!("https://{site}"))
        .header("User-Agent", "orbitr-workspace")
        .timeout(std::time::Duration::from_secs(20));
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    match res.status().as_u16() {
        200..=299 => res.text().await.map_err(|e| e.to_string()),
        401 | 403 => {
            keychain::delete(&session_account(site, email));
            Err("needs web sign-in".into())
        }
        s => Err(format!("Jira answered {s}: {}", res.text().await.unwrap_or_default().chars().take(300).collect::<String>())),
    }
}

/// Opens Jira's own sign-in in an Orbitr window (you type your credentials there, Orbitr never
/// sees them). Once signed in, only the session cookie is kept in the Keychain, for likes.
#[tauri::command]
pub async fn jira_web_login(app: tauri::AppHandle, site: String, email: String) -> Result<(), String> {
    use tauri::Manager;
    if !valid_site(&site) {
        return Err("bad site".into());
    }
    const LABEL: &str = "jira-web-login";
    let url = tauri::Url::parse(&format!("https://{site}/jira")).map_err(|e| e.to_string())?;
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.set_focus();
    } else {
        tauri::WebviewWindowBuilder::new(&app, LABEL, tauri::WebviewUrl::External(url))
            .title("Sign in to Jira — for likes")
            .inner_size(520.0, 760.0)
            .build()
            .map_err(|e| e.to_string())?;
    }
    let site_url = tauri::Url::parse(&format!("https://{site}/")).map_err(|e| e.to_string())?;
    // Wait (up to 10 min) for the session cookie, or for the window to be closed.
    tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..400 {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            let Some(w) = app.get_webview_window(LABEL) else { return Err("sign-in window closed".to_string()) };
            if let Some(c) = w.cookies_for_url(site_url.clone()).ok().and_then(|cs| cs.into_iter().find(|c| c.name() == SESSION_COOKIE)) {
                keychain::set(&session_account(&site, &email), c.value())?;
                let _ = w.close();
                return Ok(());
            }
        }
        Err("timed out".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// An attachment as a data: URL (images shown inline). Capped at 10 MB.
#[tauri::command]
pub async fn jira_attachment(site: String, email: String, id: String) -> Result<String, String> {
    let (mime, bytes) = fetch_attachment(&site, &email, &id).await?;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

fn cache_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    app.path().app_cache_dir().map(|d| d.join("jira")).map_err(|e| e.to_string())
}

/// Only letters, digits, dot, dash, underscore: never a path.
fn safe_name(s: &str) -> String {
    let n: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' }).collect();
    let n = n.trim_start_matches('.').to_string();
    if n.is_empty() { "file".into() } else { n }
}

/// Saves an attachment under the app cache (…/jira/<KEY>/<id>-<name>) and returns its path,
/// so an agent can open it. Reused when already downloaded.
#[tauri::command]
pub async fn jira_attachment_file(app: tauri::AppHandle, site: String, email: String, id: String, key: String, filename: String) -> Result<String, String> {
    if !valid_key(&key) {
        return Err("bad issue key".into());
    }
    let dir = cache_dir(&app)?.join(&key);
    let path = dir.join(format!("{}-{}", safe_name(&id), safe_name(&filename)));
    if !path.exists() {
        let (_, bytes) = fetch_attachment(&site, &email, &id).await?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Puts an image file (one saved by jira_attachment_file) on the macOS clipboard as an image.
#[tauri::command]
pub async fn jira_copy_image(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let root = cache_dir(&app)?.canonicalize().map_err(|e| e.to_string())?;
    let file = std::path::Path::new(&path).canonicalize().map_err(|e| e.to_string())?;
    if !file.starts_with(&root) {
        return Err("not a Jira attachment".into());
    }
    // The path goes in as an argument, never into the script text.
    const SCRIPT: &str = r#"use framework "AppKit"
on run argv
  set img to current application's NSImage's alloc()'s initWithContentsOfFile:(item 1 of argv)
  if img is missing value then error "not an image"
  set pb to current application's NSPasteboard's generalPasteboard()
  pb's clearContents()
  pb's writeObjects:{img}
end run"#;
    let out = std::process::Command::new("/usr/bin/osascript").args(["-e", SCRIPT]).arg(&file).output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Inlines `src="file://…"` images that live in the Jira cache as data: URLs (others are dropped).
fn inline_images(html: &str, root: &std::path::Path) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(i) = rest.find("src=\"file://") {
        out.push_str(&rest[..i]);
        let after = &rest[i + 12..];
        let Some(end) = after.find('"') else { break };
        let path = &after[..end];
        let data = std::path::Path::new(path)
            .canonicalize()
            .ok()
            .filter(|p| p.starts_with(root))
            .and_then(|p| std::fs::read(&p).ok().map(|b| (p, b)))
            .map(|(p, b)| {
                let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("png").to_ascii_lowercase();
                let mime = match ext.as_str() { "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", _ => "image/png" };
                format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b))
            })
            .unwrap_or_default();
        out.push_str(&format!("src=\"{data}\""));
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

/// Copies plain text (Markdown, for agents/terminals) and HTML with embedded images (for rich apps)
/// as one clipboard entry, so each app pastes the version it understands.
#[tauri::command]
pub async fn jira_copy_rich(app: tauri::AppHandle, markdown: String, html: String) -> Result<(), String> {
    let root = cache_dir(&app)?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let html = format!("<meta charset=\"utf-8\">{}", inline_images(&html, &root));
    let (md_file, html_file) = (root.join(".clip.md"), root.join(".clip.html"));
    std::fs::write(&md_file, markdown).map_err(|e| e.to_string())?;
    std::fs::write(&html_file, html).map_err(|e| e.to_string())?;
    const SCRIPT: &str = r#"use framework "AppKit"
on run argv
  set md to current application's NSString's stringWithContentsOfFile:(item 1 of argv) encoding:4 |error|:(missing value)
  set ht to current application's NSString's stringWithContentsOfFile:(item 2 of argv) encoding:4 |error|:(missing value)
  set pb to current application's NSPasteboard's generalPasteboard()
  pb's clearContents()
  pb's setString:ht forType:"public.html"
  pb's setString:md forType:"public.utf8-plain-text"
end run"#;
    let out = std::process::Command::new("/usr/bin/osascript").args(["-e", SCRIPT]).arg(&md_file).arg(&html_file).output().map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&md_file);
    let _ = std::fs::remove_file(&html_file);
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // jira-integration-AC-4
    // jira-integration-AC-8
    #[test]
    fn only_the_issue_page_edits_are_allowed() {
        assert_eq!(route("GET", "issue/UAPM-185/transitions").as_deref(), Some("/rest/api/3/issue/UAPM-185/transitions"));
        assert_eq!(route("POST", "issue/UAPM-185/transitions").as_deref(), Some("/rest/api/3/issue/UAPM-185/transitions"));
        assert_eq!(route("POST", "issue/UAPM-185/comment").as_deref(), Some("/rest/api/3/issue/UAPM-185/comment"));
        assert_eq!(route("PUT", "issue/UAPM-185").as_deref(), Some("/rest/api/3/issue/UAPM-185"));
        assert_eq!(route("PUT", "issue/UAPM-185/assignee").as_deref(), Some("/rest/api/3/issue/UAPM-185/assignee"));
        assert_eq!(route("GET", "agile/board?projectKeyOrId=UAPM").as_deref(), Some("/rest/agile/1.0/board?projectKeyOrId=UAPM"));
        assert_eq!(route("GET", "agile/board/12/sprint?state=active,future").as_deref(), Some("/rest/agile/1.0/board/12/sprint?state=active,future"));
        assert_eq!(route("POST", "agile/sprint/42/issue").as_deref(), Some("/rest/agile/1.0/sprint/42/issue"));
        assert_eq!(route("GET", "tenant_info").as_deref(), Some("/_edge/tenant_info"));
        assert_eq!(route("POST", "reactions").as_deref(), Some("/gateway/api/reactions/reactions"));
        assert_eq!(route("POST", "reactions/view").as_deref(), Some("/gateway/api/reactions/reactions/view"));
        assert_eq!(
            route("DELETE", "reactions?ari=ari%3Acloud%3Ajira%3Ax%3Acomment%2F1&emojiId=1f44d&containerAri=ari%3Acloud%3Ajira%3Ax%3Aissue%2F2").as_deref(),
            Some("/gateway/api/reactions/reactions?ari=ari%3Acloud%3Ajira%3Ax%3Acomment%2F1&emojiId=1f44d&containerAri=ari%3Acloud%3Ajira%3Ax%3Aissue%2F2")
        );
        assert_eq!(route("GET", "user/assignable/search?issueKey=UAPM-185&query=ana").as_deref(), Some("/rest/api/3/user/assignable/search?issueKey=UAPM-185&query=ana"));
        assert_eq!(route("GET", "user/search?query=ana").as_deref(), Some("/rest/api/3/user/search?query=ana"));
        for (m, p) in [
            ("DELETE", "issue/UAPM-185"),
            ("DELETE", "reactions"),
            ("GET", "reactions"),
            ("PUT", "issue/UAPM-185?notifyUsers=false"),
            ("POST", "issue"),
            ("POST", "issue/UAPM-185/attachments"),
            ("PUT", "user"),
            ("POST", "agile/sprint/x/issue"),
            ("GET", "agile/board/12/issue"),
            ("POST", "issue/../user"),
            ("GET", "user/search?accountId=x"),
        ] {
            assert!(route(m, p).is_none(), "{m} {p}");
        }
    }

    #[test]
    fn only_atlassian_sites_and_read_paths() {
        assert!(valid_site("acme.atlassian.net"));
        assert!(valid_site("my-team2.atlassian.net"));
        for bad in ["evil.com", "acme.atlassian.net.evil.com", ".atlassian.net", "ACME.atlassian.net", "a/b.atlassian.net", "-x.atlassian.net"] {
            assert!(!valid_site(bad), "{bad}");
        }
        assert_eq!(inline_images(r#"<img src="file:///etc/passwd">"#, std::path::Path::new("/nonexistent-root")), r#"<img src="">"#);
        assert_eq!(safe_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(safe_name("bug shot.png"), "bug_shot.png");
        assert!(valid_path("myself"));
        assert!(valid_path("field"));
        assert!(valid_path("search/jql?jql=key%20%3D%20UAPM-185&fields=summary"));
        assert!(valid_path("issue/UAPM-185"));
        assert!(valid_path("issue/UAPM-185?fields=*all"));
        for bad in ["issue/UAPM-185/transitions", "issue/../user", "issue/lower-1", "user/search", "search?jql=x", "issue/UAPM-185?x=1#y", "https://x", "issue/UAPM-185 x"] {
            assert!(!valid_path(bad), "{bad}");
        }
    }
}
