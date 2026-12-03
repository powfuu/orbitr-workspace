//! Bitbucket Cloud pull requests. The API token lives only in the macOS Keychain; every request goes
//! to api.bitbucket.org/2.0 through a short allow-list (`route`).

use base64::Engine;

const SERVICE: &str = "orbitr-bitbucket";
const API: &str = "https://api.bitbucket.org/2.0";

const SEG: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "-_.{}%!~*'()".contains(c);
const QUERY: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "-_.%~()+,=&*:\"'".contains(c);

/// Allowed calls, relative to /2.0: who am I, repo info, default reviewers, members, and pull requests
/// (list, read, diff, comments, statuses, create, approve, comment, merge, decline).
fn route(method: &str, path: &str) -> bool {
    let (p, q) = path.split_once('?').unwrap_or((path, ""));
    // Folder listings end in "/" (src/<ref>/ or src/<ref>/dir/).
    let p = p.strip_suffix('/').unwrap_or(p);
    if path.contains("..") || path.contains("//") || !q.chars().all(QUERY) {
        return false;
    }
    let seg: Vec<&str> = p.split('/').collect();
    if seg.iter().any(|s| s.is_empty() || !s.chars().all(SEG)) {
        return false;
    }
    let num = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    match (method, seg.as_slice()) {
        ("GET", ["user"]) => true,
        ("GET", ["user", "workspaces"] | ["workspaces"]) => true,
        ("GET", ["workspaces", _, "projects"]) => true,
        ("GET", ["repositories", _]) => true,
        ("GET", ["repositories", _, _, "refs", "branches" | "tags"]) => true,
        ("POST", ["repositories", _, _, "refs", "branches"]) => q.is_empty(),
        ("GET", ["repositories", _, _, "commits"] | ["repositories", _, _, "commits", _]) => true,
        ("GET", ["repositories", _, _, "commit", _] | ["repositories", _, _, "commit", _, "statuses"]) => true,
        ("GET", ["repositories", _, _, "diff" | "diffstat", _]) => true,
        // Browse files at a commit/branch: src/<ref>/<any/path…>
        ("GET", ["repositories", _, _, "src", ..]) => true,
        ("GET", ["workspaces", _, "members"]) => true,
        ("GET", ["repositories", _, _]) => true,
        ("GET", ["repositories", _, _, "effective-default-reviewers"]) => true,
        ("GET", ["repositories", _, _, "pullrequests"]) => true,
        ("POST", ["repositories", _, _, "pullrequests"]) => q.is_empty(),
        ("GET", ["repositories", _, _, "pullrequests", id]) => num(id),
        ("GET", ["repositories", _, _, "pullrequests", id, "diff" | "diffstat" | "comments" | "statuses" | "commits"]) => num(id),
        ("POST", ["repositories", _, _, "pullrequests", id, "comments" | "merge" | "decline"]) => num(id) && q.is_empty(),
        ("POST" | "DELETE", ["repositories", _, _, "pullrequests", id, "approve" | "request-changes"]) => num(id) && q.is_empty(),
        _ => false,
    }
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
        Err("Bitbucket needs the macOS Keychain".into())
    }
    pub fn delete(_: &str) {}
}

async fn call(email: &str, token: &str, method: reqwest::Method, path: &str, body: Option<serde_json::Value>) -> Result<String, String> {
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{email}:{token}"));
    let mut req = reqwest::Client::new()
        .request(method, format!("{API}/{path}"))
        .header("Authorization", format!("Basic {auth}"))
        .header("Accept", "application/json")
        .header("User-Agent", "orbitr-workspace")
        .timeout(std::time::Duration::from_secs(25));
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| e.to_string())?;
    let detail = || {
        serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
            .unwrap_or_else(|| text.chars().take(300).collect())
    };
    match status {
        200..=299 => Ok(text),
        401 => Err("Bitbucket refused these credentials (401). Usual causes: the token is a classic Atlassian token or a Jira one (it must be created with \"Create API token with scopes\" → app Bitbucket), the email isn't the one of your Atlassian account, or it's an app password (then use your Bitbucket username instead of the email).".into()),
        403 => Err(format!("Bitbucket says you don't have permission: {}", detail())),
        404 => Err("not found in Bitbucket (or you can't see it)".into()),
        s => Err(format!("Bitbucket answered {s}: {}", detail())),
    }
}

/// Checks the token against /user, then stores it. Returns that JSON.
#[tauri::command]
pub async fn bitbucket_connect(email: String, token: String) -> Result<String, String> {
    let me = call(&email, &token, reqwest::Method::GET, "user", None).await?;
    keychain::set(&email, &token)?;
    Ok(me)
}

#[tauri::command]
pub fn bitbucket_disconnect(email: String) {
    keychain::delete(&email);
}

#[tauri::command]
pub fn bitbucket_connected(email: String) -> bool {
    keychain::get(&email).is_some()
}

/// One allow-listed call (see `route`). Returns the response text (JSON, or a unified diff).
#[tauri::command]
pub async fn bitbucket_send(email: String, method: String, path: String, body: Option<String>) -> Result<String, String> {
    let token = keychain::get(&email).ok_or("not connected to Bitbucket")?;
    if !route(&method, &path) {
        return Err(format!("{method} {path} not allowed"));
    }
    let body = body.map(|b| serde_json::from_str::<serde_json::Value>(&b).map_err(|e| e.to_string())).transpose()?;
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    call(&email, &token, m, &path, body).await
}

fn form_encode(pairs: &[(String, String)]) -> String {
    let enc = |s: &str| {
        s.bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect::<String>()
    };
    pairs.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

/// Commits edited files straight to a branch on Bitbucket (POST /src). `files`: path → new content.
#[tauri::command]
pub async fn bitbucket_commit(email: String, workspace: String, repo: String, branch: String, message: String, files: std::collections::HashMap<String, String>, parent: Option<String>) -> Result<(), String> {
    let token = keychain::get(&email).ok_or("not connected to Bitbucket")?;
    let ok = |s: &str| !s.is_empty() && s.chars().all(SEG) && !s.contains("..");
    if !ok(&workspace) || !ok(&repo) || branch.trim().is_empty() || message.trim().is_empty() || files.is_empty() {
        return Err("missing branch, message or files".into());
    }
    if files.keys().any(|p| p.starts_with('/') || p.split('/').any(|s| s == ".." || s.is_empty())) {
        return Err("bad file path".into());
    }
    let mut pairs = vec![("message".to_string(), message), ("branch".to_string(), branch)];
    if let Some(p) = parent.filter(|p| p.chars().all(|c| c.is_ascii_hexdigit()) && !p.is_empty()) {
        pairs.push(("parents".to_string(), p));
    }
    pairs.extend(files.into_iter().map(|(p, c)| (format!("/{p}"), c)));
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{email}:{token}"));
    let res = reqwest::Client::new()
        .post(format!("{API}/repositories/{workspace}/{repo}/src"))
        .header("Authorization", format!("Basic {auth}"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("User-Agent", "orbitr-workspace")
        .body(form_encode(&pairs))
        .timeout(std::time::Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    match res.status().as_u16() {
        200..=299 => Ok(()),
        401 => Err("Bitbucket refused the token".into()),
        403 => Err("No permission to push here (needs the write:repository scope, or the branch is protected)".into()),
        s => Err(format!("Bitbucket answered {s}: {}", res.text().await.unwrap_or_default().chars().take(300).collect::<String>())),
    }
}

/// Last progress line git printed ("Receiving objects:  45% (450/1000)") → (phase, percent).
fn clone_progress(line: &str) -> Option<(String, u32)> {
    let line = line.trim().trim_start_matches("remote: ");
    let (phase, rest) = line.split_once(':')?;
    let pct = rest.trim().split('%').next()?.trim().parse::<u32>().ok()?;
    Some((phase.trim().to_string(), pct.min(100)))
}

/// `git clone` of a Bitbucket repo into `parent/<name>` using the stored token (sent as an HTTP header via
/// GIT_CONFIG_* env vars: never in argv, never written to the repo's config). Emits
/// `bitbucket-clone-progress` { phase, percent } while it runs. Returns the new folder.
#[tauri::command]
pub async fn bitbucket_clone(app: tauri::AppHandle, email: String, workspace: String, repo: String, parent: String, name: Option<String>, branch: Option<String>) -> Result<String, String> {
    use std::io::Read;
    use tauri::Emitter;
    let token = keychain::get(&email).ok_or("not connected to Bitbucket")?;
    let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !s.starts_with('.');
    let name = name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| repo.clone());
    if !ok(&workspace) || !ok(&repo) || !ok(&name) {
        return Err("bad repository or folder name (letters, digits, - _ . only)".into());
    }
    if let Some(b) = &branch {
        if b.starts_with('-') || b.contains("..") || !b.chars().all(|c| c.is_ascii_graphic()) {
            return Err("bad branch name".into());
        }
    }
    let parent = std::path::Path::new(&parent);
    if !parent.is_dir() {
        return Err("choose an existing folder".into());
    }
    let dest = parent.join(&name);
    if dest.exists() {
        return Err(format!("{} already exists", dest.display()));
    }
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("x-bitbucket-api-token-auth:{token}"));
    let url = format!("https://bitbucket.org/{workspace}/{repo}.git");
    let dest_s = dest.to_string_lossy().into_owned();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut cmd = crate::process::command("git");
        cmd.args(["clone", "--progress"]);
        if let Some(b) = &branch {
            cmd.args(["--branch", b]);
        }
        let mut child = cmd
            .args(["--", &url, &dest_s])
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "http.https://bitbucket.org/.extraHeader")
            .env("GIT_CONFIG_VALUE_0", format!("Authorization: Basic {auth}"))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let mut err = child.stderr.take().ok_or("no stderr")?;
        let (mut buf, mut all, mut line) = ([0u8; 4096], String::new(), String::new());
        loop {
            let n = err.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            for ch in String::from_utf8_lossy(&buf[..n]).chars() {
                if ch == '\r' || ch == '\n' {
                    if let Some((phase, percent)) = clone_progress(&line) {
                        let _ = app.emit("bitbucket-clone-progress", serde_json::json!({ "phase": phase, "percent": percent }));
                    }
                    if ch == '\n' {
                        all.push_str(&line);
                        all.push('\n');
                    }
                    line.clear();
                } else {
                    line.push(ch);
                }
            }
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            let tail: Vec<&str> = all.lines().filter(|l| !l.trim().is_empty()).collect();
            Err(tail[tail.len().saturating_sub(4)..].join("\n"))
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    result.map(|_| dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::route;

    #[test]
    fn progress() {
        assert_eq!(super::clone_progress("Receiving objects:  45% (450/1000), 1.2 MiB"), Some(("Receiving objects".into(), 45)));
        assert_eq!(super::clone_progress("remote: Counting objects: 100% (12/12), done."), Some(("Counting objects".into(), 100)));
        assert_eq!(super::clone_progress("Cloning into 'x'..."), None);
    }

    #[test]
    fn routes() {
        assert!(route("GET", "user"));
        assert!(route("GET", "repositories/acme/web/pullrequests?state=OPEN&pagelen=50"));
        assert!(route("GET", "repositories/acme/web/pullrequests?q=state%3D%22OPEN%22%20AND%20author.uuid%3D%22%7B1-2%7D%22&pagelen=50"));
        assert!(route("GET", "repositories/acme/web/pullrequests/12/diff?path=src%2Fa.ts"));
        assert!(route("POST", "repositories/acme/web/pullrequests"));
        assert!(route("POST", "repositories/acme/web/pullrequests/12/approve"));
        assert!(route("DELETE", "repositories/acme/web/pullrequests/12/approve"));
        assert!(route("POST", "repositories/acme/web/pullrequests/12/merge"));
        assert!(route("GET", "repositories/acme/web/effective-default-reviewers?pagelen=100"));
        assert!(!route("DELETE", "repositories/acme/web"));
        assert!(!route("POST", "repositories/acme/web/pullrequests/x/merge"));
        assert!(!route("GET", "repositories/acme/../x/pullrequests"));
        assert!(!route("PUT", "repositories/acme/web/pullrequests/12"));
        assert!(route("GET", "repositories/acme/web/src/main/src/app/a%20b.ts"));
        assert!(route("GET", "repositories/acme?pagelen=100&sort=-updated_on"));
        assert!(route("GET", "repositories/acme/web/src/master/?pagelen=100&page=1"));
        assert!(route("GET", "repositories/acme/web/src/master/src/app/?pagelen=100"));
        assert!(route("POST", "repositories/acme/web/refs/branches"));
        assert!(!route("DELETE", "repositories/acme/web/refs/branches/x"));
        assert!(!route("POST", "repositories/acme/web/src"));
    }
}
