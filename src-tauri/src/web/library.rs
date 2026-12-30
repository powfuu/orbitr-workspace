//! Captures on disk (recordings, screenshots, saved states): one folder per item in the app data dir.

use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Item and file names come from the UI: a strict alphabet keeps every path inside the library.
fn safe(name: &str) -> bool {
    !name.is_empty() && name.len() <= 80 && !name.starts_with('.') && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

pub fn item_dir(root: &Path, item: &str) -> Result<PathBuf, String> {
    if safe(item) { Ok(root.join(item)) } else { Err(format!("invalid capture id: {item}")) }
}

/// `name` is a file of the item, or `frames/<file>`.
pub fn file_path(root: &Path, item: &str, name: &str) -> Result<PathBuf, String> {
    let dir = item_dir(root, item)?;
    let leaf = name.strip_prefix("frames/").unwrap_or(name);
    if !safe(leaf) {
        return Err(format!("invalid file name: {name}"));
    }
    Ok(dir.join(name))
}

pub fn create(root: &Path, kind: &str) -> Result<(String, PathBuf), String> {
    let ms = super::now_ms();
    let item = format!("{kind}-{ms}");
    let dir = item_dir(root, &item)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Saved states can hold session tokens: readable by this user only.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(root, std::fs::Permissions::from_mode(0o700));
    }
    Ok((item, dir))
}

pub fn save(root: &Path, item: &str, files: &BTreeMap<String, String>) -> Result<(), String> {
    let dir = item_dir(root, item)?;
    if !dir.is_dir() {
        return Err("that capture no longer exists".into());
    }
    for (name, text) in files {
        std::fs::write(file_path(root, item, name)?, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Every item's meta.json (plus its id), newest first. Items without one were interrupted: skipped.
pub fn list(root: &Path) -> Vec<Value> {
    let mut v: Vec<Value> = std::fs::read_dir(root)
        .map(|r| {
            r.flatten()
                .filter_map(|e| {
                    let mut meta: Value = serde_json::from_slice(&std::fs::read(e.path().join("meta.json")).ok()?).ok()?;
                    meta.as_object_mut()?.insert("id".into(), e.file_name().to_string_lossy().into());
                    Some(meta)
                })
                .collect()
        })
        .unwrap_or_default();
    v.sort_by_key(|m| std::cmp::Reverse(m["at"].as_u64().unwrap_or(0)));
    v
}

pub fn delete(root: &Path, item: &str) -> Result<(), String> {
    match std::fs::remove_dir_all(item_dir(root, item)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Copies an item into `<project>/.orbitr/<item>`, where agents can read it without asking.
/// `state.json` (raw values, possibly tokens) stays behind; the folder ignores itself in git.
pub fn share(root: &Path, item: &str, project: &Path) -> Result<PathBuf, String> {
    let e = |e: std::io::Error| e.to_string();
    let from = item_dir(root, item)?;
    if !project.is_dir() {
        return Err(format!("folder no longer exists: {}", project.display()));
    }
    let base = project.join(".orbitr");
    let to = base.join(item);
    std::fs::create_dir_all(&to).map_err(e)?;
    std::fs::write(base.join(".gitignore"), "*\n").map_err(e)?;
    for entry in std::fs::read_dir(&from).map_err(e)?.flatten() {
        let name = entry.file_name();
        if entry.path().is_dir() {
            std::fs::create_dir_all(to.join(&name)).map_err(e)?;
            for f in std::fs::read_dir(entry.path()).map_err(e)?.flatten() {
                std::fs::copy(f.path(), to.join(&name).join(f.file_name())).map_err(e)?;
            }
        } else if name != "state.json" && name != "meta.json" {
            std::fs::copy(entry.path(), to.join(&name)).map_err(e)?;
        }
    }
    Ok(to)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_lists_shares_and_deletes() {
        let tmp = std::env::temp_dir().join(format!("orbitr-lib-{}", std::process::id()));
        let (root, project) = (tmp.join("lib"), tmp.join("app"));
        std::fs::create_dir_all(&project).unwrap();
        let (item, dir) = create(&root, "rec").unwrap();
        assert!(list(&root).is_empty(), "no meta yet");
        let files = [("meta.json", r#"{"at":5,"title":"x"}"#), ("report.md", "# hi"), ("state.json", "secret")];
        save(&root, &item, &files.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()).unwrap();
        std::fs::create_dir_all(dir.join("frames")).unwrap();
        std::fs::write(dir.join("frames/1.jpg"), "j").unwrap();
        assert_eq!(list(&root)[0]["id"], item.as_str());
        let to = share(&root, &item, &project).unwrap();
        assert!(to.join("report.md").exists() && to.join("frames/1.jpg").exists());
        assert!(!to.join("state.json").exists(), "raw state must not leave the library");
        assert_eq!(std::fs::read_to_string(project.join(".orbitr/.gitignore")).unwrap(), "*\n");
        for bad in ["../x", "a/b", "", ".hidden"] {
            assert!(item_dir(&root, bad).is_err() && file_path(&root, &item, bad).is_err());
        }
        assert!(file_path(&root, &item, "frames/../../x").is_err());
        delete(&root, &item).unwrap();
        assert!(list(&root).is_empty());
        let _ = std::fs::remove_dir_all(tmp);
    }
}
