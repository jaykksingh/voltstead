//! Game state held by the server, and the JSON API router.

use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

use vs_model::build;
use vs_model::colony::{Colony, DEFAULT_SEED};
use vs_model::json::{arr, obj, Json};
use vs_model::screens::{self, RESTORE_START, RESTORE_STEPS};

use crate::files;
use crate::http::{Request, Response};

const MAX_SAVES: usize = 24;

#[derive(Clone, Debug)]
pub struct Save {
    pub id: u32,
    pub name: String,
    /// "save" or "replay".
    pub kind: &'static str,
    pub colony: Colony,
    pub restore_step: usize,
    pub route: &'static str,
    pub note: String,
}

#[derive(Debug)]
pub struct App {
    pub colony: Colony,
    pub restore_step: usize,
    pub saves: Vec<Save>,
    next_save: u32,
}

impl App {
    pub fn new(seed: u64) -> App {
        let colony = Colony::generate(seed);
        let mut app = App {
            colony: colony.clone(),
            restore_step: RESTORE_START,
            saves: Vec::new(),
            next_save: 1,
        };
        let mut earlier = Colony::generate(seed);
        earlier.day = 30;
        earlier.minute = 8 * 60 + 15;
        earlier.credits = 391_800;
        let mut cascade = Colony::generate(seed);
        cascade.minute += 1;
        let mut trip = Colony::generate(seed);
        trip.minute = 18 * 60 + 52;
        app.push_save(
            "Autosave",
            "save",
            colony,
            RESTORE_START,
            "#/colony",
            "Saved every in-game hour",
        );
        app.push_save(
            "Before the east line",
            "save",
            earlier,
            RESTORE_START,
            "#/colony",
            "Manual save",
        );
        app.push_save(
            "Day 34 cascade",
            "replay",
            cascade,
            RESTORE_START,
            "#/blackout",
            "1 min 12 s · L7, L3, L5 and L6 trip",
        );
        app.push_save(
            "Day 34 hydro trip",
            "replay",
            trip,
            RESTORE_START,
            "#/frequency",
            "60 s · 56 MW lost, stage 1 shedding",
        );
        app
    }

    fn push_save(
        &mut self,
        name: &str,
        kind: &'static str,
        colony: Colony,
        restore_step: usize,
        route: &'static str,
        note: &str,
    ) -> u32 {
        let id = self.next_save;
        self.next_save += 1;
        self.saves.push(Save {
            id,
            name: name.to_string(),
            kind,
            colony,
            restore_step,
            route,
            note: note.to_string(),
        });
        id
    }

    fn saves_json(&self) -> Json {
        obj([
            (
                "note",
                "Saves are kept in memory while the server runs. Files on disk and full input replays are planned work."
                    .into(),
            ),
            (
                "saves",
                arr(self.saves.iter().rev().map(|s| {
                    obj([
                        ("id", s.id.into()),
                        ("name", (&s.name).into()),
                        ("kind", s.kind.into()),
                        ("colony", (&s.colony.name).into()),
                        ("seed", s.colony.seed.into()),
                        ("day", s.colony.day.into()),
                        ("clock", s.colony.clock().into()),
                        ("credits", s.colony.credits.into()),
                        ("lines", s.colony.lines.len().into()),
                        ("checksum", vs_model::colony_checksum(&s.colony).into()),
                        ("route", s.route.into()),
                        ("note", (&s.note).into()),
                    ])
                })),
            ),
        ])
    }
}

fn param<'a>(req: &'a Request, key: &str) -> Result<&'a str, Response> {
    req.query_value(key)
        .ok_or_else(|| Response::error(400, &format!("missing parameter {key}")))
}

fn param_u64(req: &Request, key: &str, default: u64, max: u64) -> Result<u64, Response> {
    match req.query_value(key) {
        None | Some("") => Ok(default),
        Some(v) => match v.parse::<u64>() {
            Ok(n) if n <= max => Ok(n),
            _ => Err(Response::error(
                400,
                &format!("{key} must be a whole number up to {max}"),
            )),
        },
    }
}

fn ok(j: Json) -> Response {
    Response::json(200, j.to_json_string())
}

/// The routes: (path, allowed methods).
pub const ROUTES: &[(&str, &str)] = &[
    ("/api/health", "GET"),
    ("/api/colony", "GET"),
    ("/api/preview", "GET"),
    ("/api/new", "POST"),
    ("/api/tick", "POST"),
    ("/api/checksum", "GET"),
    ("/api/dispatch", "GET"),
    ("/api/events/blackout", "GET"),
    ("/api/events/blackout/restore", "POST"),
    ("/api/frequency", "GET"),
    ("/api/checks", "GET"),
    ("/api/scenarios", "GET"),
    ("/api/tutorial", "GET"),
    ("/api/reports", "GET"),
    ("/api/saves", "GET, POST"),
    ("/api/saves/load", "POST"),
    ("/api/lines/quote", "GET"),
    ("/api/lines", "POST"),
    ("/api/lines/upgrade", "POST"),
    ("/api/build/quote", "GET"),
    ("/api/build", "POST"),
];

/// Handles one request: API routes first, then static files.
pub fn handle(app: &Mutex<App>, web_root: &Path, req: &Request) -> Response {
    let method = if req.method == "HEAD" {
        "GET"
    } else {
        req.method.as_str()
    };
    if req.path == "/api" || req.path.starts_with("/api/") {
        let Some((_, allowed)) = ROUTES.iter().find(|(p, _)| *p == req.path) else {
            return Response::error(404, "no such endpoint");
        };
        if !allowed.split(", ").any(|m| m == method) {
            let mut r = Response::error(405, "method not allowed");
            r.allow = Some(allowed);
            return r;
        }
        let mut state = match app.lock() {
            Ok(s) => s,
            Err(poisoned) => poisoned.into_inner(),
        };
        return api(&mut state, method, req).unwrap_or_else(|e| e);
    }
    if method != "GET" {
        let mut r = Response::error(405, "method not allowed");
        r.allow = Some("GET");
        return r;
    }
    match files::resolve(web_root, &req.path) {
        Some(path) => match std::fs::read(&path) {
            Ok(body) => {
                let ct = files::content_type(&path).unwrap_or("application/octet-stream");
                Response::new(200, ct, body)
            }
            Err(_) => Response::error(500, "could not read file"),
        },
        None => Response::new(404, "text/plain; charset=utf-8", b"Not found\n".to_vec()),
    }
}

fn api(app: &mut App, method: &str, req: &Request) -> Result<Response, Response> {
    Ok(match (method, req.path.as_str()) {
        ("GET", "/api/health") => ok(obj([
            ("ok", true.into()),
            ("name", "voltstead".into()),
            ("version", env!("CARGO_PKG_VERSION").into()),
            (
                "status",
                "UI prototype on sample data; solvers are planned work".into(),
            ),
        ])),
        ("GET", "/api/colony") => ok(app.colony.to_json()),
        ("GET", "/api/preview") => {
            let seed = param_u64(req, "seed", DEFAULT_SEED, u64::MAX)?;
            ok(Colony::generate(seed).to_json())
        }
        ("POST", "/api/new") => {
            let (colony, route) = match req.query_value("scenario") {
                Some(id) if !id.is_empty() => {
                    let s = screens::scenario_start(id)
                        .ok_or_else(|| Response::error(404, "no such scenario"))?;
                    let mut c = Colony::generate(s.seed);
                    c.day = s.day;
                    c.minute = s.minute;
                    (c, s.route)
                }
                _ => {
                    let seed = param_u64(req, "seed", DEFAULT_SEED, u64::MAX)?;
                    let mut c = Colony::generate(seed);
                    if let Some(name) = req.query_value("name") {
                        let name = name.trim();
                        if !name.is_empty() {
                            c.name = clean_name(name)?;
                        }
                    }
                    (c, "#/colony")
                }
            };
            app.colony = colony;
            app.restore_step = RESTORE_START;
            ok(obj([
                ("route", route.into()),
                ("colony", app.colony.to_json()),
            ]))
        }
        ("POST", "/api/tick") => {
            let minutes = param_u64(req, "minutes", 1, 1440)?;
            app.colony.advance(minutes as u32);
            ok(app.colony.to_json())
        }
        ("GET", "/api/checksum") => ok(obj([
            ("seed", app.colony.seed.into()),
            ("checksum", vs_model::colony_checksum(&app.colony).into()),
        ])),
        ("GET", "/api/dispatch") => ok(screens::dispatch_json(&app.colony)),
        ("GET", "/api/events/blackout") => {
            ok(screens::blackout_json(&app.colony, app.restore_step))
        }
        ("POST", "/api/events/blackout/restore") => {
            if req.query_value("reset").is_some() {
                app.restore_step = RESTORE_START;
            } else if app.restore_step < RESTORE_STEPS.len() {
                app.restore_step += 1;
            }
            ok(screens::blackout_json(&app.colony, app.restore_step))
        }
        ("GET", "/api/frequency") => ok(screens::frequency_json(&app.colony)),
        ("GET", "/api/checks") => {
            let timings = measure_ticks(&app.colony, 200);
            ok(screens::checks_json(&app.colony, &timings))
        }
        ("GET", "/api/scenarios") => ok(screens::scenarios_json()),
        ("GET", "/api/tutorial") => ok(screens::tutorial_json()),
        ("GET", "/api/reports") => ok(screens::reports_json(&app.colony)
            .with("weekly", vs_model::history::weekly_json(&app.colony))),
        ("GET", "/api/saves") => ok(app.saves_json()),
        ("POST", "/api/saves") => {
            let name = clean_name(param(req, "name")?)?;
            if req.query_value("replace").is_some() {
                if let Some(s) = app
                    .saves
                    .iter_mut()
                    .find(|s| s.name == name && s.kind == "save")
                {
                    s.colony = app.colony.clone();
                    s.restore_step = app.restore_step;
                    return Ok(ok(app.saves_json()));
                }
            }
            if app.saves.len() >= MAX_SAVES {
                return Err(Response::error(409, "save slots are full"));
            }
            let c = app.colony.clone();
            let step = app.restore_step;
            app.push_save(&name, "save", c, step, "#/colony", "Manual save");
            ok(app.saves_json())
        }
        ("POST", "/api/saves/load") => {
            let id = param_u64(req, "id", 0, u32::MAX as u64)? as u32;
            let s = app
                .saves
                .iter()
                .find(|s| s.id == id)
                .cloned()
                .ok_or_else(|| Response::error(404, "no such save"))?;
            app.colony = s.colony;
            app.restore_step = s.restore_step;
            ok(obj([
                ("route", s.route.into()),
                ("colony", app.colony.to_json()),
            ]))
        }
        ("GET", "/api/lines/quote") => {
            let cap = param_u64(req, "capacity", 128, 1024)? as f64;
            let q = app
                .colony
                .line_quote(param(req, "from")?, param(req, "to")?, cap)
                .map_err(|e| Response::error(400, &e))?;
            ok(q.to_json())
        }
        ("POST", "/api/lines") => {
            let cap = param_u64(req, "capacity", 128, 1024)? as f64;
            let id = app
                .colony
                .build_line(param(req, "from")?, param(req, "to")?, cap)
                .map_err(|e| Response::error(400, &e))?;
            ok(obj([
                ("built", id.into()),
                ("colony", app.colony.to_json()),
            ]))
        }
        ("POST", "/api/lines/upgrade") => {
            let cost = app
                .colony
                .upgrade_line(param(req, "id")?)
                .map_err(|e| Response::error(400, &e))?;
            ok(obj([
                ("cost", cost.into()),
                ("colony", app.colony.to_json()),
            ]))
        }
        ("GET", "/api/build/quote") => {
            let (tool, x, y) = build_params(req)?;
            ok(build::quote(&app.colony, tool, x, y, req.query_value("opt")).to_json())
        }
        ("POST", "/api/build") => {
            let (tool, x, y) = build_params(req)?;
            let q = build::apply(&mut app.colony, tool, x, y, req.query_value("opt"))
                .map_err(|e| Response::error(409, &e))?;
            ok(obj([
                ("built", q.to_json()),
                ("colony", app.colony.to_json()),
            ]))
        }
        _ => Response::error(404, "no such endpoint"),
    })
}

/// Tool id and map position (0..1 on each axis) for the build endpoints.
fn build_params(req: &Request) -> Result<(build::Tool, f64, f64), Response> {
    let tool = build::Tool::parse(param(req, "tool")?)
        .ok_or_else(|| Response::error(400, "unknown tool"))?;
    let coord = |k: &str| -> Result<f64, Response> {
        match param(req, k)?.parse::<f64>() {
            Ok(v) if (0.0..=1.0).contains(&v) => Ok(v),
            _ => Err(Response::error(
                400,
                &format!("{k} must be between 0 and 1"),
            )),
        }
    };
    Ok((tool, coord("x")?, coord("y")?))
}

fn clean_name(name: &str) -> Result<String, Response> {
    let name = name.trim();
    let len = name.chars().count();
    if len == 0 || len > 40 || name.chars().any(char::is_control) {
        return Err(Response::error(400, "names are 1 to 40 characters"));
    }
    Ok(name.to_string())
}

/// Times the prototype's per-tick work: advance the clock and encode the state.
fn measure_ticks(c: &Colony, runs: usize) -> Vec<f64> {
    (0..runs)
        .map(|_| {
            let start = Instant::now();
            let mut copy = c.clone();
            copy.advance(1);
            let s = copy.to_json().to_json_string();
            std::hint::black_box(s.len());
            start.elapsed().as_secs_f64() * 1e6
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::parse_request;
    use std::path::PathBuf;

    fn call(app: &Mutex<App>, raw: &str) -> Response {
        let req = parse_request(raw.as_bytes()).unwrap();
        handle(app, &PathBuf::from("/nonexistent"), &req)
    }

    fn body(r: &Response) -> String {
        String::from_utf8(r.body.clone()).unwrap()
    }

    #[test]
    fn every_get_route_answers_json() {
        let app = Mutex::new(App::new(DEFAULT_SEED));
        for (path, methods) in ROUTES {
            if methods.contains("GET") {
                let q = match *path {
                    "/api/lines/quote" => "?from=S4&to=S5",
                    "/api/build/quote" => "?tool=house&x=0.45&y=0.55",
                    _ => "",
                };
                let r = call(&app, &format!("GET {path}{q} HTTP/1.1\r\n\r\n"));
                assert_eq!(r.status, 200, "{path}: {}", body(&r));
                assert!(r.content_type.starts_with("application/json"));
                assert!(body(&r).starts_with('{'));
            }
        }
    }

    #[test]
    fn unknown_and_wrong_method() {
        let app = Mutex::new(App::new(DEFAULT_SEED));
        assert_eq!(call(&app, "GET /api/nope HTTP/1.1\r\n\r\n").status, 404);
        let r = call(&app, "GET /api/tick HTTP/1.1\r\n\r\n");
        assert_eq!((r.status, r.allow), (405, Some("POST")));
        assert_eq!(
            call(&app, "DELETE /index.html HTTP/1.1\r\n\r\n").status,
            405
        );
        assert_eq!(
            call(&app, "GET /../Cargo.toml HTTP/1.1\r\n\r\n").status,
            404
        );
        assert_eq!(
            call(&app, "GET /%2e%2e/Cargo.toml HTTP/1.1\r\n\r\n").status,
            404
        );
    }

    #[test]
    fn tick_is_deterministic() {
        let run = || {
            let app = Mutex::new(App::new(DEFAULT_SEED));
            for _ in 0..5 {
                call(&app, "POST /api/tick?minutes=7 HTTP/1.1\r\n\r\n");
            }
            body(&call(&app, "GET /api/checksum HTTP/1.1\r\n\r\n"))
        };
        assert_eq!(run(), run());
        let app = Mutex::new(App::new(DEFAULT_SEED));
        let r = call(&app, "POST /api/tick?minutes=20 HTTP/1.1\r\n\r\n");
        assert!(body(&r).contains("\"clock\":\"19:00\""));
        assert_eq!(
            call(&app, "POST /api/tick?minutes=99999 HTTP/1.1\r\n\r\n").status,
            400
        );
    }

    #[test]
    fn build_save_and_load() {
        let app = Mutex::new(App::new(DEFAULT_SEED));
        let r = call(&app, "POST /api/lines?from=S4&to=S5 HTTP/1.1\r\n\r\n");
        assert_eq!(r.status, 200);
        assert!(body(&r).contains("\"built\":\"L10\""));
        assert_eq!(
            call(&app, "POST /api/lines?from=S4&to=S4 HTTP/1.1\r\n\r\n").status,
            400
        );
        let r = call(&app, "POST /api/saves?name=With+L10 HTTP/1.1\r\n\r\n");
        assert!(body(&r).contains("With L10"));
        call(&app, "POST /api/new?seed=99 HTTP/1.1\r\n\r\n");
        assert_eq!(app.lock().unwrap().colony.seed, 99);
        let r = call(&app, "POST /api/saves/load?id=5 HTTP/1.1\r\n\r\n");
        assert_eq!(r.status, 200);
        assert_eq!(app.lock().unwrap().colony.lines.len(), 10);
        assert_eq!(
            call(&app, "POST /api/saves/load?id=77 HTTP/1.1\r\n\r\n").status,
            404
        );
        let before = app.lock().unwrap().saves.len();
        call(
            &app,
            "POST /api/saves?name=Autosave&replace=1 HTTP/1.1\r\n\r\n",
        );
        assert_eq!(app.lock().unwrap().saves.len(), before);
    }

    #[test]
    fn build_endpoints_validate_input() {
        let app = Mutex::new(App::new(DEFAULT_SEED));
        for bad in [
            "GET /api/build/quote?tool=castle&x=0.5&y=0.5 HTTP/1.1\r\n\r\n",
            "GET /api/build/quote?tool=house&x=2&y=0.5 HTTP/1.1\r\n\r\n",
            "GET /api/build/quote?tool=house&y=0.5 HTTP/1.1\r\n\r\n",
        ] {
            assert_eq!(call(&app, bad).status, 400, "{bad}");
        }
        // The sea corner is never a valid place to build.
        let before = app.lock().unwrap().colony.credits;
        let r = call(
            &app,
            "POST /api/build?tool=house&x=0.01&y=0.01 HTTP/1.1\r\n\r\n",
        );
        assert_eq!(r.status, 409);
        assert_eq!(app.lock().unwrap().colony.credits, before);
        // A gas plant on land near the gas substation is accepted and paid for.
        let r = call(
            &app,
            "POST /api/build?tool=gas&x=0.66&y=0.72 HTTP/1.1\r\n\r\n",
        );
        assert_eq!(r.status, 200, "{}", body(&r));
        assert!(app.lock().unwrap().colony.credits < before);
    }

    #[test]
    fn blackout_restore_steps_and_reset() {
        let app = Mutex::new(App::new(DEFAULT_SEED));
        for _ in 0..10 {
            call(&app, "POST /api/events/blackout/restore HTTP/1.1\r\n\r\n");
        }
        let r = call(&app, "GET /api/events/blackout HTTP/1.1\r\n\r\n");
        assert!(body(&r).contains("\"restored\":true"));
        call(
            &app,
            "POST /api/events/blackout/restore?reset=1 HTTP/1.1\r\n\r\n",
        );
        let r = call(&app, "GET /api/events/blackout HTTP/1.1\r\n\r\n");
        assert!(body(&r).contains("\"restored\":false"));
    }

    #[test]
    fn scenarios_start_on_their_screen() {
        let app = Mutex::new(App::new(DEFAULT_SEED));
        let r = call(&app, "POST /api/new?scenario=cascade HTTP/1.1\r\n\r\n");
        assert!(body(&r).contains("\"route\":\"#/blackout\""));
        assert_eq!(
            call(&app, "POST /api/new?scenario=zzz HTTP/1.1\r\n\r\n").status,
            404
        );
        let r = call(&app, "POST /api/new?seed=5&name=%00bad HTTP/1.1\r\n\r\n");
        assert_eq!(r.status, 400);
    }
}
