//! Microsoft 365 (Outlook) through Microsoft Graph, read-only. Sign-in happens in the system
//! browser (OAuth 2 + PKCE, redirect to http://localhost:<free port>); only the refresh token is
//! kept, in the Keychain. Requests are limited to the calendar, mail and profile paths below.

use base64::Engine;
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CLIENT_ID: &str = "fbb7ec9d-47ce-4c99-9de9-90bf469cf380";
const AUTHORITY: &str = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPES: &str = "offline_access User.Read Mail.Read Calendars.Read";
const SERVICE: &str = "orbitr-outlook";
const ACCOUNT: &str = "refresh-token";

static ACCESS: Mutex<Option<(String, Instant)>> = Mutex::new(None);

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}
fn random(n: usize) -> Result<String, String> {
    let mut buf = vec![0u8; n];
    getrandom::fill(&mut buf).map_err(|e| e.to_string())?;
    Ok(b64url(&buf))
}

#[cfg(target_os = "macos")]
mod keychain {
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
    pub fn get() -> Option<String> {
        get_generic_password(super::SERVICE, super::ACCOUNT).ok().and_then(|b| String::from_utf8(b).ok())
    }
    pub fn set(v: &str) -> Result<(), String> {
        set_generic_password(super::SERVICE, super::ACCOUNT, v.as_bytes()).map_err(|e| e.to_string())
    }
    pub fn delete() {
        let _ = delete_generic_password(super::SERVICE, super::ACCOUNT);
    }
}
#[cfg(not(target_os = "macos"))]
mod keychain {
    // ponytail: in-memory only off macOS | upgrade: Windows Credential Manager when Windows ships
    use std::sync::Mutex;
    static V: Mutex<Option<String>> = Mutex::new(None);
    pub fn get() -> Option<String> {
        V.lock().ok()?.clone()
    }
    pub fn set(v: &str) -> Result<(), String> {
        *V.lock().map_err(|e| e.to_string())? = Some(v.to_string());
        Ok(())
    }
    pub fn delete() {
        if let Ok(mut v) = V.lock() {
            *v = None;
        }
    }
}

#[derive(serde::Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
}

async fn token_request(form: &[(&str, &str)]) -> Result<String, String> {
    let body = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(form).finish();
    let res = reqwest::Client::new()
        .post(format!("{AUTHORITY}/token"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let ok = res.status().is_success();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !ok {
        let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
        return Err(v["error_description"].as_str().unwrap_or(&text).lines().next().unwrap_or("sign-in failed").to_string());
    }
    let t: Tokens = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if let Some(r) = &t.refresh_token {
        keychain::set(r)?;
    }
    *ACCESS.lock().map_err(|e| e.to_string())? = Some((t.access_token.clone(), Instant::now() + Duration::from_secs(t.expires_in.saturating_sub(60))));
    Ok(t.access_token)
}

/// A valid access token: cached, or renewed with the Keychain refresh token.
async fn access_token() -> Result<String, String> {
    if let Some((t, until)) = ACCESS.lock().map_err(|e| e.to_string())?.clone() {
        if Instant::now() < until {
            return Ok(t);
        }
    }
    let refresh = keychain::get().ok_or("not signed in to Outlook")?;
    token_request(&[("client_id", CLIENT_ID), ("grant_type", "refresh_token"), ("refresh_token", &refresh), ("scope", SCOPES)])
        .await
        .map_err(|e| {
            keychain::delete();
            format!("not signed in to Outlook ({e})")
        })
}

/// Waits for the browser to come back to http://localhost:<port>/?code=…&state=… and answers it.
fn wait_for_code(listener: TcpListener, state: String) -> Result<String, String> {
    listener.set_nonblocking(false).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if Instant::now() > deadline {
            return Err("sign-in timed out".into());
        }
        let (mut stream, _) = listener.accept().map_err(|e| e.to_string())?;
        let mut line = String::new();
        BufReader::new(&stream).read_line(&mut line).map_err(|e| e.to_string())?;
        // "GET /?code=…&state=… HTTP/1.1"
        let target = line.split_whitespace().nth(1).unwrap_or("/");
        let Ok(url) = url::Url::parse(&format!("http://localhost{target}")) else { continue };
        let q: std::collections::HashMap<String, String> = url.query_pairs().into_owned().collect();
        if q.is_empty() {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            continue;
        }
        let (title, text, result) = match (q.get("code"), q.get("state")) {
            (Some(code), Some(s)) if *s == state => ("Signed in", "You're signed in to Outlook. You can close this tab and go back to Orbitr.", Ok(code.clone())),
            _ => {
                let why = q.get("error_description").cloned().unwrap_or_else(|| "Sign-in was cancelled.".into());
                ("Sign-in didn't finish", "Go back to Orbitr and try again.", Err(why))
            }
        };
        let html = format!(
            "<!doctype html><meta charset=utf-8><title>Orbitr</title><body style=\"font:15px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#0b0b0b;color:#eee\"><div style=\"text-align:center\"><h2 style=\"margin:0 0 8px\">{title}</h2><p style=\"opacity:.7\">{text}</p></div>"
        );
        let _ = stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len()).as_bytes());
        return result;
    }
}

/// Opens Microsoft's sign-in in the browser and finishes it when the browser comes back.
#[tauri::command]
pub async fn outlook_login(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let redirect = format!("http://localhost:{}", listener.local_addr().map_err(|e| e.to_string())?.port());
    let verifier = random(48)?;
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let state = random(16)?;
    let mut auth = url::Url::parse(&format!("{AUTHORITY}/authorize")).map_err(|e| e.to_string())?;
    auth.query_pairs_mut()
        .append_pair("client_id", CLIENT_ID)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_mode", "query")
        .append_pair("scope", SCOPES)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state)
        .append_pair("prompt", "select_account");
    app.opener().open_url(auth.as_str(), None::<&str>).map_err(|e| e.to_string())?;
    let code = tauri::async_runtime::spawn_blocking(move || wait_for_code(listener, state)).await.map_err(|e| e.to_string())??;
    token_request(&[
        ("client_id", CLIENT_ID),
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("redirect_uri", &redirect),
        ("code_verifier", &verifier),
        ("scope", SCOPES),
    ])
    .await
    .map(|_| ())
}

#[tauri::command]
pub fn outlook_logout() {
    keychain::delete();
    if let Ok(mut a) = ACCESS.lock() {
        *a = None;
    }
}

#[tauri::command]
pub fn outlook_signed_in() -> bool {
    keychain::get().is_some()
}

/// Read-only Graph paths: profile, calendar view / events, mail folders and messages.
fn valid_path(path: &str) -> bool {
    if path.contains("..") || path.contains('#') || path.contains("//") || !path.chars().all(|c| c.is_ascii_graphic()) {
        return false;
    }
    let p = path.split('?').next().unwrap_or("");
    let seg: Vec<&str> = p.split('/').collect();
    let id = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_=".contains(c));
    match seg.as_slice() {
        ["me"] | ["me", "calendarView"] | ["me", "mailFolders"] | ["me", "messages"] => true,
        ["me", "events", e] | ["me", "messages", e] => id(e),
        ["me", "mailFolders", f, "messages"] => id(f),
        ["me", "photos", "48x48", "$value"] => true,
        _ => false,
    }
}

/// GET https://graph.microsoft.com/v1.0/<path> → JSON text. Times come in `tz` (IANA name);
/// mail bodies as plain text.
#[tauri::command]
pub async fn outlook_get(path: String, tz: String) -> Result<String, String> {
    if !valid_path(&path) {
        return Err("path not allowed".into());
    }
    if !tz.chars().all(|c| c.is_ascii_alphanumeric() || "/_-+".contains(c)) {
        return Err("bad time zone".into());
    }
    let token = access_token().await?;
    let res = reqwest::Client::new()
        .get(format!("https://graph.microsoft.com/v1.0/{path}"))
        .bearer_auth(token)
        .header("Prefer", format!("outlook.timezone=\"{tz}\", outlook.body-content-type=\"text\""))
        .header("ConsistencyLevel", "eventual")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| e.to_string())?;
    match status {
        200..=299 => Ok(text),
        401 => {
            if let Ok(mut a) = ACCESS.lock() {
                *a = None;
            }
            Err("Outlook session expired — sign in again".into())
        }
        403 => Err("Microsoft denied access (your organisation may need to approve Orbitr)".into()),
        s => {
            let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
            Err(format!("Outlook answered {s}: {}", v["error"]["message"].as_str().unwrap_or("")))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // outlook-AC-1
    #[test]
    fn only_read_paths() {
        for ok in [
            "me",
            "me/calendarView?startDateTime=2026-12-01T00:00:00&endDateTime=2026-12-08T00:00:00&$top=100",
            "me/events/AAMkAD-x_y=",
            "me/messages?$filter=isRead%20eq%20false&$top=50",
            "me/mailFolders",
            "me/mailFolders/inbox/messages?$top=50",
            "me/messages/AAMkAGI2=",
        ] {
            assert!(valid_path(ok), "{ok}");
        }
        for bad in ["users/x/messages", "me/sendMail", "me/messages/a/attachments", "me/events/../users", "me/drive/root", "https://x", "me/messages/a b"] {
            assert!(!valid_path(bad), "{bad}");
        }
    }

    #[test]
    fn pkce_challenge_is_base64url_sha256() {
        // RFC 7636 appendix B
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(b64url(&Sha256::digest(v.as_bytes())), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }
}
