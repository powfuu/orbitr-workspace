//! Jenkins: front-end to the user's own Jenkins (any URL they type). The API token lives only in the
//! macOS Keychain; every request goes to that base URL and through a short allow-list (`route`).

use base64::Engine;

const SERVICE: &str = "orbitr-jenkins";

/// `https://host[:port][/prefix]` without query, fragment or credentials; trailing slash removed.
fn valid_base(url: &str) -> bool {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"));
    let Some(rest) = rest else { return false };
    let host = rest.split('/').next().unwrap_or("");
    !host.is_empty()
        && !url.ends_with('/')
        && !url.contains(['?', '#', '@', ' ', '\\'])
        && !url.contains("..")
        && url.chars().all(|c| c.is_ascii_graphic())
}

const SEG: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "-_.%~()+".contains(c);
const QUERY: fn(char) -> bool = |c| c.is_ascii_alphanumeric() || "-_.%~()+,=&[]*:{}".contains(c);

/// Allowed calls, relative to the base URL. Reads: server/job/build/queue JSON, pipeline stages,
/// progressive log. Writes: start a build (with or without parameters) and stop one.
fn route(method: &str, path: &str) -> bool {
    let (p, q) = path.split_once('?').unwrap_or((path, ""));
    if path.contains("..") || path.contains("//") || !q.chars().all(QUERY) {
        return false;
    }
    let seg: Vec<&str> = p.split('/').collect();
    if seg.iter().any(|s| s.is_empty() || !s.chars().all(SEG)) {
        return false;
    }
    let num = |s: &str| s.chars().all(|c| c.is_ascii_digit());
    // Leading job/<name>/job/<name>… then the tail.
    let mut i = 0;
    while i + 1 < seg.len() && seg[i] == "job" {
        i += 2;
    }
    let (jobs, tail) = (i > 0, &seg[i..]);
    match (method, tail) {
        ("GET", ["api", "json"]) => true,
        ("GET", ["me", "api", "json"] | ["crumbIssuer", "api", "json"]) => !jobs,
        ("GET", ["queue", "item", n, "api", "json"]) => !jobs && num(n),
        ("GET", [n, "api", "json"] | [n, "wfapi", "describe"] | [n, "logText", "progressiveText"]) => jobs && num(n),
        ("POST", ["build"] | ["buildWithParameters"]) => jobs,
        ("POST", [n, "stop"]) => jobs && num(n) && q.is_empty(),
        _ => false,
    }
}

fn account(url: &str, user: &str) -> String {
    format!("{user} {url}")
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
        Err("Jenkins needs the macOS Keychain".into())
    }
    pub fn delete(_: &str) {}
}

#[derive(serde::Serialize)]
pub struct Reply {
    status: u16,
    /// Location header (queue item after starting a build).
    location: Option<String>,
    /// Progressive log: more to come, and where to continue.
    more: bool,
    size: Option<String>,
    body: String,
}

async fn call(url: &str, user: &str, token: &str, method: reqwest::Method, path: &str) -> Result<Reply, String> {
    let auth = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{token}"));
    let client = reqwest::Client::new();
    let header = |r: reqwest::RequestBuilder| r.header("Authorization", format!("Basic {auth}")).header("User-Agent", "orbitr-workspace").timeout(std::time::Duration::from_secs(20));
    let mut req = header(client.request(method.clone(), format!("{url}/{path}")));
    if method == reqwest::Method::POST {
        // API-token calls are usually exempt from CSRF; send a crumb anyway when the server offers one.
        if let Ok(r) = header(client.get(format!("{url}/crumbIssuer/api/json"))).send().await {
            if let Ok(c) = r.json::<serde_json::Value>().await {
                if let (Some(f), Some(v)) = (c["crumbRequestField"].as_str(), c["crumb"].as_str()) {
                    req = req.header(f, v);
                }
            }
        }
    }
    let res = req.send().await.map_err(|e| {
        if e.is_connect() || e.is_timeout() { format!("can't reach {url} — is the VPN on?") } else { e.to_string() }
    })?;
    let status = res.status().as_u16();
    let h = |n: &str| res.headers().get(n).and_then(|v| v.to_str().ok()).map(str::to_string);
    let (location, more, size) = (h("location"), h("x-more-data").is_some_and(|v| v == "true"), h("x-text-size"));
    match status {
        200..=399 => Ok(Reply { status, location, more, size, body: res.text().await.map_err(|e| e.to_string())? }),
        401 => Err(format!("Jenkins refused the token for {user} — reconnect with a new API token")),
        403 => Err("Jenkins says you don't have permission for that".into()),
        404 => Err("not found in Jenkins (or you can't see it)".into()),
        s => Err(format!("Jenkins answered {s}: {}", res.text().await.unwrap_or_default().chars().take(300).collect::<String>())),
    }
}

/// Checks the token against /me/api/json, then stores it. Returns that JSON.
#[tauri::command]
pub async fn jenkins_connect(url: String, user: String, token: String) -> Result<String, String> {
    if !valid_base(&url) {
        return Err("the URL must look like https://jenkins.yourcompany.com".into());
    }
    let me = call(&url, &user, &token, reqwest::Method::GET, "me/api/json").await?;
    keychain::set(&account(&url, &user), &token)?;
    Ok(me.body)
}

#[tauri::command]
pub fn jenkins_disconnect(url: String, user: String) {
    keychain::delete(&account(&url, &user));
}

#[tauri::command]
pub fn jenkins_connected(url: String, user: String) -> bool {
    valid_base(&url) && keychain::get(&account(&url, &user)).is_some()
}

/// One allow-listed Jenkins call (see `route`).
#[tauri::command]
pub async fn jenkins_send(url: String, user: String, method: String, path: String) -> Result<Reply, String> {
    if !valid_base(&url) {
        return Err("bad Jenkins URL".into());
    }
    let token = keychain::get(&account(&url, &user)).ok_or("not connected to Jenkins")?;
    if !route(&method, &path) {
        return Err(format!("{method} {path} not allowed"));
    }
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    call(&url, &user, &token, m, &path).await
}

/// A VPN tunnel is up when a tunnel interface (utun/ppp/ipsec/tun/tap) carries an IPv4 address.
/// macOS's own utun interfaces (iCloud relay, etc.) only have IPv6 link-local addresses.
fn vpn_in_ifconfig(out: &str) -> bool {
    let mut tunnel = false;
    for line in out.lines() {
        if !line.starts_with(['\t', ' ']) {
            let name = line.split(':').next().unwrap_or("");
            tunnel = ["utun", "ppp", "ipsec", "tun", "tap", "gpd"].iter().any(|p| name.starts_with(p));
        } else if tunnel && line.trim_start().starts_with("inet ") {
            return true;
        }
    }
    false
}

#[tauri::command]
pub fn jenkins_vpn() -> bool {
    std::process::Command::new("/sbin/ifconfig").output().map(|o| vpn_in_ifconfig(&String::from_utf8_lossy(&o.stdout))).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_urls() {
        assert!(valid_base("https://jenkins.acme.com"));
        assert!(valid_base("http://10.0.0.5:8080/jenkins"));
        assert!(!valid_base("https://jenkins.acme.com/"));
        assert!(!valid_base("ftp://x"));
        assert!(!valid_base("https://u:p@x.com"));
        assert!(!valid_base("https://x.com?a=1"));
    }

    #[test]
    fn routes() {
        assert!(route("GET", "api/json?tree=jobs[name,url,color]"));
        assert!(route("GET", "me/api/json"));
        assert!(route("GET", "queue/item/42/api/json"));
        assert!(route("GET", "job/app/job/main/api/json?tree=builds[number]{0,15}"));
        assert!(route("GET", "job/deploy/12/wfapi/describe"));
        assert!(route("GET", "job/deploy/12/logText/progressiveText?start=100"));
        assert!(route("POST", "job/deploy/buildWithParameters?BRANCH=feature%2Fx&ENV=qa"));
        assert!(route("POST", "job/app/job/feature%252Fx/build"));
        assert!(route("POST", "job/deploy/12/stop"));
        assert!(!route("POST", "job/deploy/doDelete"));
        assert!(!route("POST", "job/deploy/config.xml"));
        assert!(!route("GET", "script"));
        assert!(!route("POST", "build"));
        assert!(!route("GET", "job/../script"));
        assert!(!route("GET", "job/a/12/api/json?x=<y>"));
        assert!(!route("GET", "queue/item/x/api/json"));
    }

    #[test]
    fn vpn() {
        let off = "en0: flags=8863<UP>\n\tinet 192.168.1.32 netmask 0xffffff00\nutun0: flags=8051<UP>\n\tinet6 fe80::1%utun0 prefixlen 64\n";
        let on = "en0: flags=8863<UP>\n\tinet 192.168.1.32\nutun4: flags=8051<UP>\n\tinet 172.24.93.225 --> 172.24.93.225 netmask 0xffffffff\n";
        assert!(!vpn_in_ifconfig(off));
        assert!(vpn_in_ifconfig(on));
    }
}
