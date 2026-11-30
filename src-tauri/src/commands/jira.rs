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

/// Read-only REST paths under /rest/api/3/: `myself`, `search/jql?…`, `issue/<KEY>[?…]`.
fn valid_path(path: &str) -> bool {
    let safe = !path.contains("..") && !path.contains('#') && !path.contains('@') && !path.contains("//") && path.chars().all(|c| c.is_ascii_graphic());
    if !safe {
        return false;
    }
    if path == "myself" || path.starts_with("search/jql?") {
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
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{email}:{token}"));
    let res = reqwest::Client::new()
        .get(url)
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

#[derive(serde::Serialize)]
pub struct Found {
    site: String,
    email: String,
    name: String,
}

/// Site names to try: email domains (profile.es → profile) and remote owners (bitbucket.org/mutuamm → mutuamm).
fn site_guesses(emails: &[String], remotes: &[String], known: Option<&str>) -> Vec<String> {
    let mut out: Vec<String> = known.map(|k| vec![k.to_string()]).unwrap_or_default();
    let labels = emails
        .iter()
        .filter_map(|e| e.split('@').nth(1)?.split('.').next().map(String::from))
        .chain(remotes.iter().filter_map(|u| {
            // https://user@host/owner/repo.git or git@host:owner/repo.git
            let path = u.rsplit_once(':').filter(|_| !u.contains("://")).map(|(_, p)| p).unwrap_or_else(|| u.splitn(4, '/').nth(3).unwrap_or(""));
            path.split('/').next().map(|o| o.to_ascii_lowercase())
        }));
    for l in labels {
        let site = format!("{l}.atlassian.net");
        if valid_site(&site) && !out.contains(&site) {
            out.push(site);
        }
    }
    out
}

/// Token-only connect: email from git config, site guessed; tries each pair against /myself.
#[tauri::command]
pub async fn jira_discover(token: String, repos: Vec<String>, known_site: Option<String>, known_email: Option<String>) -> Result<Found, String> {
    let (emails, remotes) = tauri::async_runtime::spawn_blocking(move || {
        let mut emails: Vec<String> = known_email.into_iter().filter(|e| e.contains('@')).collect();
        let mut remotes = vec![];
        let global = std::env::var("HOME").unwrap_or_default();
        for r in repos.iter().map(String::as_str).chain(std::iter::once(global.as_str())) {
            if let Ok(e) = crate::git::git(r, &["config", "user.email"]) {
                let e = e.trim().to_string();
                if e.contains('@') && !emails.contains(&e) {
                    emails.push(e);
                }
            }
            if let Ok(u) = crate::git::git(r, &["remote", "get-url", "origin"]) {
                remotes.push(u.trim().to_string());
            }
        }
        (emails, remotes)
    })
    .await
    .map_err(|e| e.to_string())?;
    let token = token.trim().to_string();
    for site in site_guesses(&emails, &remotes, known_site.as_deref()).into_iter().take(6) {
        for email in emails.iter().take(3) {
            if let Ok(res) = get(&site, email, &token, &format!("https://{site}/rest/api/3/myself")).await {
                let me: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
                keychain::set(&account(&site, email), &token)?;
                return Ok(Found { site, email: email.clone(), name: me["displayName"].as_str().unwrap_or(email).to_string() });
            }
        }
    }
    Err("not found".into())
}

#[tauri::command]
pub fn jira_disconnect(site: String, email: String) {
    keychain::delete(&account(&site, &email));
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

/// An attachment as a data: URL (images shown inline / copied). Capped at 10 MB.
#[tauri::command]
pub async fn jira_attachment(site: String, email: String, id: String) -> Result<String, String> {
    let token = checked(&site, &email)?;
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("bad attachment id".into());
    }
    let res = get(&site, &email, &token, &format!("https://{site}/rest/api/3/attachment/content/{id}")).await?;
    let mime = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
    if res.content_length().is_some_and(|n| n as usize > MAX_ATTACHMENT) {
        return Err("attachment too large to preview".into());
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_ATTACHMENT {
        return Err("attachment too large to preview".into());
    }
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    // jira-integration-AC-4
    #[test]
    fn only_atlassian_sites_and_read_paths() {
        assert!(valid_site("acme.atlassian.net"));
        assert!(valid_site("my-team2.atlassian.net"));
        for bad in ["evil.com", "acme.atlassian.net.evil.com", ".atlassian.net", "ACME.atlassian.net", "a/b.atlassian.net", "-x.atlassian.net"] {
            assert!(!valid_site(bad), "{bad}");
        }
        assert_eq!(
            site_guesses(&["e@profile.es".into()], &["https://u@bitbucket.org/mutuamm/app.git".into(), "git@github.com:Acme/x.git".into()], None),
            vec!["profile.atlassian.net", "mutuamm.atlassian.net", "acme.atlassian.net"]
        );
        assert!(valid_path("myself"));
        assert!(valid_path("search/jql?jql=key%20%3D%20UAPM-185&fields=summary"));
        assert!(valid_path("issue/UAPM-185"));
        assert!(valid_path("issue/UAPM-185?fields=*all"));
        for bad in ["issue/UAPM-185/transitions", "issue/../user", "issue/lower-1", "user/search", "search?jql=x", "issue/UAPM-185?x=1#y", "https://x", "issue/UAPM-185 x"] {
            assert!(!valid_path(bad), "{bad}");
        }
    }
}
