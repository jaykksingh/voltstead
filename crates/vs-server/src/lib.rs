//! Voltstead local server: serves the browser client and a JSON API from
//! 127.0.0.1, using only the standard library.

pub mod app;
pub mod files;
pub mod http;

use std::io;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub use app::App;

/// Serves one connection: read a request, answer it, close.
pub fn serve_connection(mut stream: TcpStream, app: &Mutex<App>, web_root: &Path) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let resp = match http::read_request(&mut stream) {
        Ok(req) => {
            let head_only = req.method == "HEAD";
            let r = app::handle(app, web_root, &req);
            let _ = r.write_to(&mut stream, head_only);
            return;
        }
        Err(http::HttpError::TooLarge) => http::Response::error(413, "request too large"),
        Err(e) => http::Response::error(400, &e.to_string()),
    };
    let _ = resp.write_to(&mut stream, false);
}

/// Accepts connections forever, one thread per connection.
pub fn run(listener: TcpListener, app: Arc<Mutex<App>>, web_root: PathBuf) -> io::Result<()> {
    let web_root = Arc::new(web_root);
    for stream in listener.incoming() {
        let stream = match stream {
            Ok(s) => s,
            Err(_) => continue,
        };
        let app = Arc::clone(&app);
        let root = Arc::clone(&web_root);
        std::thread::spawn(move || serve_connection(stream, &app, &root));
    }
    Ok(())
}

/// Finds the client folder: `./web` when run from the repository, otherwise
/// the folder next to this crate's sources.
pub fn default_web_root() -> PathBuf {
    let local = PathBuf::from("web");
    if local.join("index.html").is_file() {
        return local;
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../web")
}
