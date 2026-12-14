//! A small hand-written JSON value and writer.
//!
//! Object fields keep their insertion order, and numbers are written with a
//! fixed number of decimals, so the output is byte-for-byte stable. That makes
//! it suitable for checksums as well as for the HTTP API.

use std::fmt::Write;

#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Int(i64),
    /// A float written with the given number of decimals.
    Num(f64, u8),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

/// A float rounded to `decimals` places when written.
pub fn num(v: f64, decimals: u8) -> Json {
    Json::Num(v, decimals)
}

/// An object from a fixed list of fields.
pub fn obj<const N: usize>(fields: [(&str, Json); N]) -> Json {
    Json::Obj(
        fields
            .into_iter()
            .map(|(k, v)| (k.to_string(), v))
            .collect(),
    )
}

pub fn arr<I: IntoIterator<Item = Json>>(items: I) -> Json {
    Json::Arr(items.into_iter().collect())
}

impl From<&str> for Json {
    fn from(s: &str) -> Self {
        Json::Str(s.to_string())
    }
}
impl From<String> for Json {
    fn from(s: String) -> Self {
        Json::Str(s)
    }
}
impl From<&String> for Json {
    fn from(s: &String) -> Self {
        Json::Str(s.clone())
    }
}
impl From<bool> for Json {
    fn from(b: bool) -> Self {
        Json::Bool(b)
    }
}
impl From<i64> for Json {
    fn from(v: i64) -> Self {
        Json::Int(v)
    }
}
impl From<i32> for Json {
    fn from(v: i32) -> Self {
        Json::Int(v as i64)
    }
}
impl From<u32> for Json {
    fn from(v: u32) -> Self {
        Json::Int(v as i64)
    }
}
impl From<u64> for Json {
    fn from(v: u64) -> Self {
        Json::Int(v as i64)
    }
}
impl From<usize> for Json {
    fn from(v: usize) -> Self {
        Json::Int(v as i64)
    }
}
impl<T: Into<Json>> From<Option<T>> for Json {
    fn from(v: Option<T>) -> Self {
        v.map_or(Json::Null, Into::into)
    }
}

/// Writes `s` as a JSON string literal, quotes included.
pub fn escape_into(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            // Line and paragraph separators break some script parsers.
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_num(out: &mut String, v: f64, decimals: u8) {
    if !v.is_finite() {
        out.push_str("null");
        return;
    }
    let s = format!("{:.*}", decimals as usize, v);
    // Never write negative zero ("-0", "-0.00").
    if s.starts_with('-') && s[1..].chars().all(|c| c == '0' || c == '.') {
        out.push_str(&s[1..]);
    } else {
        out.push_str(&s);
    }
}

impl Json {
    pub fn write_to(&self, out: &mut String) {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Json::Int(i) => {
                let _ = write!(out, "{i}");
            }
            Json::Num(v, d) => write_num(out, *v, *d),
            Json::Str(s) => escape_into(out, s),
            Json::Arr(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write_to(out);
                }
                out.push(']');
            }
            Json::Obj(fields) => {
                out.push('{');
                for (i, (k, v)) in fields.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    escape_into(out, k);
                    out.push(':');
                    v.write_to(out);
                }
                out.push('}');
            }
        }
    }

    pub fn to_json_string(&self) -> String {
        let mut s = String::new();
        self.write_to(&mut s);
        s
    }

    /// Adds a field to an object; does nothing for other values.
    pub fn with(mut self, key: &str, value: impl Into<Json>) -> Json {
        if let Json::Obj(fields) = &mut self {
            fields.push((key.to_string(), value.into()));
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_specials() {
        let mut s = String::new();
        escape_into(&mut s, "a\"b\\c\nd\te\u{01}f\u{2028}");
        assert_eq!(s, r#""a\"b\\c\nd\te\u0001f\u2028""#);
    }

    #[test]
    fn keeps_unicode_text() {
        let j = Json::from("Town–Industry · 92 %");
        assert_eq!(j.to_json_string(), "\"Town–Industry · 92 %\"");
    }

    #[test]
    fn writes_nested_values_in_order() {
        let j = obj([
            ("b", 1.into()),
            ("a", arr([num(1.25, 1), Json::Null, true.into()])),
            ("z", obj([])),
        ]);
        assert_eq!(j.to_json_string(), r#"{"b":1,"a":[1.2,null,true],"z":{}}"#);
    }

    #[test]
    fn numbers_are_stable() {
        assert_eq!(num(-0.0001, 2).to_json_string(), "0.00");
        assert_eq!(num(-0.4, 0).to_json_string(), "0");
        assert_eq!(num(f64::NAN, 2).to_json_string(), "null");
        assert_eq!(num(f64::INFINITY, 2).to_json_string(), "null");
        assert_eq!(num(392.245, 0).to_json_string(), "392");
        assert_eq!(num(-1.5, 1).to_json_string(), "-1.5");
    }

    #[test]
    fn escapes_keys() {
        let j = Json::Obj(vec![("k\"ey".into(), Json::Null)]);
        assert_eq!(j.to_json_string(), r#"{"k\"ey":null}"#);
    }
}
