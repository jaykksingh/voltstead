//! Static files for the browser client, with path traversal refused.

use std::path::{Component, Path, PathBuf};

pub fn content_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

/// Maps a decoded URL path to a file under `root`, or `None` when the path
/// is unsafe or the file does not exist. Refuses `..`, hidden segments,
/// backslashes, NUL bytes, absolute components and symlinks that leave the
/// root.
pub fn resolve(root: &Path, url_path: &str) -> Option<PathBuf> {
    if url_path.contains('\0') || url_path.contains('\\') || !url_path.starts_with('/') {
        return None;
    }
    let rel = if url_path == "/" {
        "index.html"
    } else {
        &url_path[1..]
    };
    let mut out = root.to_path_buf();
    for seg in rel.split('/') {
        if seg.is_empty() || seg.starts_with('.') {
            return None;
        }
        let p = Path::new(seg);
        let mut comps = p.components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) => out.push(seg),
            _ => return None,
        }
    }
    content_type(&out)?;
    let root_real = root.canonicalize().ok()?;
    let real = out.canonicalize().ok()?;
    if !real.starts_with(&root_real) || !real.is_file() {
        return None;
    }
    Some(real)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vs-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("web/dist")).unwrap();
        fs::write(dir.join("web/index.html"), "<!doctype html>").unwrap();
        fs::write(dir.join("web/dist/main.js"), "export {}").unwrap();
        fs::write(dir.join("web/.secret.txt"), "x").unwrap();
        fs::write(dir.join("outside.txt"), "x").unwrap();
        fs::write(dir.join("web/notes.md"), "x").unwrap();
        dir
    }

    #[test]
    fn serves_files_under_the_root() {
        let d = temp_root("ok");
        let root = d.join("web");
        assert!(resolve(&root, "/").unwrap().ends_with("index.html"));
        assert!(resolve(&root, "/dist/main.js")
            .unwrap()
            .ends_with("main.js"));
        assert!(resolve(&root, "/missing.js").is_none());
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn refuses_path_traversal() {
        let d = temp_root("trav");
        let root = d.join("web");
        for bad in [
            "/../outside.txt",
            "/dist/../../outside.txt",
            "/./index.html",
            "/.secret.txt",
            "/dist//main.js",
            "/..\\outside.txt",
            "/index.html\0",
            "relative.html",
            "/notes.md",
        ] {
            assert!(resolve(&root, bad).is_none(), "{bad:?} should be refused");
        }
        let _ = fs::remove_dir_all(d);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_out_of_the_root() {
        let d = temp_root("link");
        let root = d.join("web");
        std::os::unix::fs::symlink(d.join("outside.txt"), root.join("link.txt")).unwrap();
        assert!(resolve(&root, "/link.txt").is_none());
        let _ = fs::remove_dir_all(d);
    }
}
