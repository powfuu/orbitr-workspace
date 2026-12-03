//! Bitbucket Cloud pull requests. The API token lives only in the macOS Keychain; every request goes
//! to api.bitbucket.org/2.0 through a short allow-list (`route`).

use base64::Engine;

const SERVICE: &str = "orbitr-bitbucket";
const API: &str = "https://api.bitbucket.org/2.0";

const SEG: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "-_.{}%".contains(c);
const QUERY: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "-_.%~()+,=&*:\"'".contains(c);

/// Allowed calls, relative to /2.0: who am I, repo info, default reviewers, members, and pull requests
/// (list, read, diff, comments, statuses, create, approve, comment, merge, decline).
fn route(method: &str, path: &str) -> bool {
    let (p, q) = path.split_once('?').unwrap_or((path, ""));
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

#[cfg(test)]
mod tests {
    use super::route;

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
        assert!(!route("GET", "repositories/acme/web/src/main/secret"));
    }
}
