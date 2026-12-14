//! End-to-end: start the server on a free port and talk to it over TCP.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use vs_server::App;

fn start() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let web = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../web");
    let app = Arc::new(Mutex::new(App::new(7)));
    std::thread::spawn(move || vs_server::run(listener, app, web));
    port
}

fn send(port: u16, raw: &str) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.write_all(raw.as_bytes()).unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).unwrap();
    out
}

#[test]
fn serves_api_and_client_over_tcp() {
    let port = start();
    let r = send(port, "GET /api/health HTTP/1.1\r\nHost: x\r\n\r\n");
    assert!(r.starts_with("HTTP/1.1 200 OK\r\n"), "{r}");
    assert!(r.contains("\"ok\":true"));

    let r = send(port, "GET / HTTP/1.1\r\nHost: x\r\n\r\n");
    assert!(r.starts_with("HTTP/1.1 200 OK\r\n"));
    assert!(r.contains("text/html"));

    let r = send(port, "HEAD /api/colony HTTP/1.1\r\nHost: x\r\n\r\n");
    assert!(r.starts_with("HTTP/1.1 200 OK\r\n"));
    assert!(r.ends_with("\r\n\r\n"));

    let r = send(port, "GET /../Cargo.toml HTTP/1.1\r\nHost: x\r\n\r\n");
    assert!(r.starts_with("HTTP/1.1 404"));

    let r = send(port, "BROKEN\r\n\r\n");
    assert!(r.starts_with("HTTP/1.1 400"));

    let r = send(
        port,
        "POST /api/tick?minutes=20 HTTP/1.1\r\nContent-Length: 0\r\n\r\n",
    );
    assert!(r.contains("\"clock\":\"19:00\""));
}
