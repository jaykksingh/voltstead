//! Minimal HTTP/1.1: request parsing and response writing.
//!
//! One request per connection (`Connection: close`). Enough for a local game
//! client; not a general web server.

use std::fmt;
use std::io::{Read, Write};

pub const MAX_HEAD: usize = 16 * 1024;
pub const MAX_BODY: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub method: String,
    /// Percent-decoded path, always starting with '/'.
    pub path: String,
    pub query: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Request {
    pub fn query_value(&self, key: &str) -> Option<&str> {
        self.query
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HttpError {
    Incomplete,
    BadRequest(&'static str),
    TooLarge,
}

impl fmt::Display for HttpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HttpError::Incomplete => write!(f, "incomplete request"),
            HttpError::BadRequest(m) => write!(f, "bad request: {m}"),
            HttpError::TooLarge => write!(f, "request too large"),
        }
    }
}

/// Decodes %XX escapes; with `plus_is_space`, '+' becomes ' ' (query strings).
pub fn percent_decode(s: &str, plus_is_space: bool) -> Result<String, HttpError> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                let hex = b
                    .get(i + 1..i + 3)
                    .ok_or(HttpError::BadRequest("truncated escape"))?;
                let hex =
                    std::str::from_utf8(hex).map_err(|_| HttpError::BadRequest("bad escape"))?;
                let v =
                    u8::from_str_radix(hex, 16).map_err(|_| HttpError::BadRequest("bad escape"))?;
                out.push(v);
                i += 3;
            }
            b'+' if plus_is_space => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).map_err(|_| HttpError::BadRequest("path is not UTF-8"))
}

pub fn parse_query(q: &str) -> Result<Vec<(String, String)>, HttpError> {
    q.split('&')
        .filter(|p| !p.is_empty())
        .map(|pair| {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            Ok((percent_decode(k, true)?, percent_decode(v, true)?))
        })
        .collect()
}

fn find_head_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4)
}

/// Parses a complete request from `buf`. Returns `Incomplete` when more bytes
/// are needed.
pub fn parse_request(buf: &[u8]) -> Result<Request, HttpError> {
    let head_end = match find_head_end(buf) {
        Some(e) => e,
        None if buf.len() > MAX_HEAD => return Err(HttpError::TooLarge),
        None => return Err(HttpError::Incomplete),
    };
    if head_end > MAX_HEAD {
        return Err(HttpError::TooLarge);
    }
    let head = std::str::from_utf8(&buf[..head_end - 4])
        .map_err(|_| HttpError::BadRequest("head is not UTF-8"))?;
    let mut lines = head.split("\r\n");
    let request_line = lines.next().ok_or(HttpError::BadRequest("empty"))?;
    let mut parts = request_line.split(' ');
    let (method, target, version) = match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some(m), Some(t), Some(v), None) => (m, t, v),
        _ => return Err(HttpError::BadRequest("malformed request line")),
    };
    if method.is_empty() || !method.bytes().all(|c| c.is_ascii_uppercase()) {
        return Err(HttpError::BadRequest("bad method"));
    }
    if version != "HTTP/1.1" && version != "HTTP/1.0" {
        return Err(HttpError::BadRequest("unsupported version"));
    }
    if !target.starts_with('/') {
        return Err(HttpError::BadRequest("target must be a path"));
    }
    let (raw_path, raw_query) = target.split_once('?').unwrap_or((target, ""));
    let path = percent_decode(raw_path, false)?;
    let query = parse_query(raw_query)?;
    let mut headers = Vec::new();
    for line in lines {
        let (k, v) = line
            .split_once(':')
            .ok_or(HttpError::BadRequest("malformed header"))?;
        if k.is_empty() || k.contains(' ') {
            return Err(HttpError::BadRequest("malformed header name"));
        }
        headers.push((k.to_string(), v.trim().to_string()));
    }
    let length = match headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
    {
        Some((_, v)) => v
            .parse::<usize>()
            .map_err(|_| HttpError::BadRequest("bad content-length"))?,
        None => 0,
    };
    if headers
        .iter()
        .any(|(k, _)| k.eq_ignore_ascii_case("transfer-encoding"))
    {
        return Err(HttpError::BadRequest("chunked bodies are not supported"));
    }
    if length > MAX_BODY {
        return Err(HttpError::TooLarge);
    }
    if buf.len() < head_end + length {
        return Err(HttpError::Incomplete);
    }
    Ok(Request {
        method: method.to_string(),
        path,
        query,
        headers,
        body: buf[head_end..head_end + length].to_vec(),
    })
}

/// Reads one request from a stream.
pub fn read_request<R: Read>(stream: &mut R) -> Result<Request, HttpError> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 4096];
    loop {
        let n = stream
            .read(&mut chunk)
            .map_err(|_| HttpError::BadRequest("read failed"))?;
        if n == 0 {
            return match parse_request(&buf) {
                Err(HttpError::Incomplete) => Err(HttpError::BadRequest("connection closed early")),
                other => other,
            };
        }
        buf.extend_from_slice(&chunk[..n]);
        match parse_request(&buf) {
            Err(HttpError::Incomplete) => continue,
            other => return other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub content_type: &'static str,
    pub body: Vec<u8>,
    pub cache: bool,
    pub allow: Option<&'static str>,
}

impl Response {
    pub fn new(status: u16, content_type: &'static str, body: Vec<u8>) -> Self {
        Self {
            status,
            content_type,
            body,
            cache: false,
            allow: None,
        }
    }

    pub fn json(status: u16, body: String) -> Self {
        Self::new(status, "application/json; charset=utf-8", body.into_bytes())
    }

    pub fn error(status: u16, message: &str) -> Self {
        let mut s = String::from("{\"error\":");
        vs_model::json::escape_into(&mut s, message);
        s.push('}');
        Self::json(status, s)
    }

    pub fn reason(status: u16) -> &'static str {
        match status {
            200 => "OK",
            400 => "Bad Request",
            403 => "Forbidden",
            404 => "Not Found",
            405 => "Method Not Allowed",
            409 => "Conflict",
            413 => "Content Too Large",
            500 => "Internal Server Error",
            _ => "Unknown",
        }
    }

    pub fn to_bytes(&self, head_only: bool) -> Vec<u8> {
        let mut head = format!(
            "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nCache-Control: {}\r\n",
            self.status,
            Self::reason(self.status),
            self.content_type,
            self.body.len(),
            if self.cache { "max-age=60" } else { "no-store" },
        );
        if let Some(a) = self.allow {
            head.push_str(&format!("Allow: {a}\r\n"));
        }
        head.push_str("\r\n");
        let mut out = head.into_bytes();
        if !head_only {
            out.extend_from_slice(&self.body);
        }
        out
    }

    pub fn write_to<W: Write>(&self, w: &mut W, head_only: bool) -> std::io::Result<()> {
        w.write_all(&self.to_bytes(head_only))?;
        w.flush()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_get_with_query() {
        let r =
            parse_request(b"GET /api/tick?minutes=5&x=a+b%21 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .unwrap();
        assert_eq!(r.method, "GET");
        assert_eq!(r.path, "/api/tick");
        assert_eq!(r.query_value("minutes"), Some("5"));
        assert_eq!(r.query_value("x"), Some("a b!"));
        assert_eq!(r.header("host"), Some("127.0.0.1"));
    }

    #[test]
    fn waits_for_the_body() {
        let head = b"POST /api/saves HTTP/1.1\r\nContent-Length: 4\r\n\r\nab";
        assert_eq!(parse_request(head), Err(HttpError::Incomplete));
        let full = b"POST /api/saves HTTP/1.1\r\nContent-Length: 4\r\n\r\nabcd";
        assert_eq!(parse_request(full).unwrap().body, b"abcd");
    }

    #[test]
    fn rejects_malformed_requests() {
        for bad in [
            &b"GET\r\n\r\n"[..],
            b"get / HTTP/1.1\r\n\r\n",
            b"GET / HTTP/2\r\n\r\n",
            b"GET http://x/ HTTP/1.1\r\n\r\n",
            b"GET / HTTP/1.1\r\nNoColon\r\n\r\n",
            b"GET /%zz HTTP/1.1\r\n\r\n",
            b"GET /%ff HTTP/1.1\r\n\r\n",
            b"POST / HTTP/1.1\r\nContent-Length: x\r\n\r\n",
            b"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n",
        ] {
            assert!(
                matches!(parse_request(bad), Err(HttpError::BadRequest(_))),
                "{:?}",
                String::from_utf8_lossy(bad)
            );
        }
    }

    #[test]
    fn rejects_oversized_requests() {
        let mut big = b"GET / HTTP/1.1\r\nX: ".to_vec();
        big.extend(std::iter::repeat_n(b'a', MAX_HEAD + 10));
        assert_eq!(parse_request(&big), Err(HttpError::TooLarge));
        let body = format!(
            "POST / HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
            MAX_BODY + 1
        );
        assert_eq!(parse_request(body.as_bytes()), Err(HttpError::TooLarge));
    }

    #[test]
    fn writes_a_response() {
        let r = Response::error(404, "no \"such\" thing");
        let s = String::from_utf8(r.to_bytes(false)).unwrap();
        assert!(s.starts_with("HTTP/1.1 404 Not Found\r\n"));
        assert!(s.contains("Content-Length: 29\r\n"));
        assert!(s.ends_with("{\"error\":\"no \\\"such\\\" thing\"}"));
        let h = String::from_utf8(r.to_bytes(true)).unwrap();
        assert!(h.ends_with("\r\n\r\n"));
    }
}
