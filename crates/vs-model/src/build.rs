//! Build tools: placement quotes and builds for the colony toolbar.
//!
//! A quote checks where a tool may be placed, prices it and previews its grid
//! effect. The effect is measured by applying the build to a copy of the
//! colony and comparing line loadings, reserve and capacity before and after,
//! so a quote always agrees with what `apply` then does.
//!
//! Status: these are sample values from simple rules on the sample colony.
//! Demand, output and frequency figures use fixed rules until the AC
//! power-flow, dispatch and frequency solvers replace them.

use crate::colony::{
    Building, BuildingKind, Colony, LineStatus, Point, Source, Substation as Sub, LINE_COST_PER_KM,
    UNITS_PER_KM, WORLD_H, WORLD_W,
};
use crate::json::{arr, num, obj, Json};

/// The toolbar tools that place or remove things on the map. The power line
/// tool has its own quote in `Colony::line_quote`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tool {
    House,
    Factory,
    Solar,
    Wind,
    Hydro,
    Gas,
    Battery,
    Substation,
    Bulldoze,
}

impl Tool {
    pub const ALL: [Tool; 9] = [
        Tool::House,
        Tool::Factory,
        Tool::Solar,
        Tool::Wind,
        Tool::Hydro,
        Tool::Gas,
        Tool::Battery,
        Tool::Substation,
        Tool::Bulldoze,
    ];

    pub fn parse(s: &str) -> Option<Tool> {
        Tool::ALL.into_iter().find(|t| t.key() == s)
    }

    pub fn key(self) -> &'static str {
        match self {
            Tool::House => "house",
            Tool::Factory => "factory",
            Tool::Solar => "solar",
            Tool::Wind => "wind",
            Tool::Hydro => "hydro",
            Tool::Gas => "gas",
            Tool::Battery => "battery",
            Tool::Substation => "substation",
            Tool::Bulldoze => "bulldoze",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Tool::House => "Houses",
            Tool::Factory => "Factory",
            Tool::Solar => "Solar farm",
            Tool::Wind => "Wind turbines",
            Tool::Hydro => "Hydro dam",
            Tool::Gas => "Gas plant",
            Tool::Battery => "Battery",
            Tool::Substation => "Substation",
            Tool::Bulldoze => "Bulldoze",
        }
    }
}

/// One before → after figure of a quote's grid effect.
#[derive(Clone, Debug, PartialEq)]
pub struct Effect {
    pub label: String,
    pub before: f64,
    pub after: f64,
    pub unit: &'static str,
    pub decimals: u8,
    /// The values are a line's loading in percent of its rating.
    pub loading: bool,
}

impl Effect {
    fn new(
        label: impl Into<String>,
        before: f64,
        after: f64,
        unit: &'static str,
        decimals: u8,
    ) -> Effect {
        Effect {
            label: label.into(),
            before,
            after,
            unit,
            decimals,
            loading: false,
        }
    }

    fn line(label: impl Into<String>, before: f64, after: f64) -> Effect {
        Effect {
            loading: true,
            ..Effect::new(label, before * 100.0, after * 100.0, "%", 0)
        }
    }

    pub fn to_json(&self) -> Json {
        obj([
            ("label", (&self.label).into()),
            ("before", num(self.before, self.decimals)),
            ("after", num(self.after, self.decimals)),
            ("unit", self.unit.into()),
            ("loading", self.loading.into()),
        ])
    }
}

/// The price, validity and previewed grid effect of placing a tool.
#[derive(Clone, Debug, PartialEq)]
pub struct Quote {
    pub tool: Tool,
    /// Position in 0..1 of the map width and height.
    pub x: f64,
    pub y: f64,
    /// The option actually used, after defaults and clamping.
    pub opt: String,
    pub title: String,
    pub valid: bool,
    pub reason: Option<String>,
    pub figures: Vec<(String, String)>,
    pub effect: Vec<Effect>,
    pub cost: i64,
    pub refund: i64,
    pub credits_after: i64,
    pub warning: Option<String>,
    /// Hourly output over a day (solar only).
    pub curve: Option<Vec<f64>>,
    /// What bulldoze would remove, e.g. "line L9".
    pub target: Option<String>,
}

impl Quote {
    pub fn to_json(&self) -> Json {
        obj([
            ("sample", true.into()),
            ("tool", self.tool.key().into()),
            ("title", (&self.title).into()),
            ("x", num(self.x, 4)),
            ("y", num(self.y, 4)),
            ("opt", (&self.opt).into()),
            ("valid", self.valid.into()),
            ("reason", self.reason.as_ref().into()),
            (
                "figures",
                arr(self
                    .figures
                    .iter()
                    .map(|(k, v)| obj([("k", k.into()), ("v", v.into())]))),
            ),
            ("effect", arr(self.effect.iter().map(Effect::to_json))),
            ("cost", self.cost.into()),
            ("refund", self.refund.into()),
            ("credits_after", self.credits_after.into()),
            ("warning", self.warning.as_ref().into()),
            (
                "curve",
                match &self.curve {
                    Some(c) => arr(c.iter().map(|v| num(*v, 1))),
                    None => Json::Null,
                },
            ),
            ("target", self.target.as_ref().into()),
            (
                "note",
                "Preview · sample values until the power-flow solver lands".into(),
            ),
        ])
    }
}

// ---------------------------------------------------------------------------
// Options

const HOUSE_SIZES: [(&str, u32); 3] = [("S", 12), ("M", 24), ("L", 48)];
/// (key, name, MW, cost, jobs)
const FACTORIES: [(&str, &str, f64, i64, u32); 3] = [
    ("workshop", "Workshop", 2.0, 4_000, 40),
    ("mill", "Mill", 6.0, 9_500, 140),
    ("smelter", "Smelter", 18.0, 24_000, 320),
];
const MW_PER_HOME: f64 = 0.075;
const COST_PER_HOME: i64 = 150;
const HOMES_PER_BUILDING: u32 = 8;
const PEOPLE_PER_HOME: u32 = 3;
const SOLAR_COST_PER_MW: i64 = 700;
const TURBINE_MW: f64 = 4.0;
const TURBINE_COST: i64 = 3_600;
const GAS_UNIT_MW: f64 = 100.0;
const GAS_COST: i64 = 26_000;
/// Base reserve rule and the extra reserve wanted per MW of wind.
const RESERVE_RULE_MW: f64 = 30.0;
const RESERVE_PER_WIND_MW: f64 = 0.12;
/// The trip used for the battery's frequency preview: one hydro unit.
const TRIP_MW: f64 = 56.0;
const BASE_NADIR_DROP_HZ: f64 = 0.82;
const STAGE1_HZ: f64 = 49.2;
const STAGE1_SHED_MW: f64 = 39.0;
const ORIGINAL_BATTERY_MW: f64 = 40.0;
const ORIGINAL_WIND_MW: f64 = 90.0;
/// Hydro units run on average at this share of their rating.
const HYDRO_AVERAGE_SHARE: f64 = 0.34;

#[derive(Clone, Debug, PartialEq)]
enum Opt {
    House { size: &'static str, homes: u32 },
    Factory { kind: usize },
    Solar { mw: u32 },
    Wind { turbines: u32 },
    Hydro,
    Gas,
    Battery { mw: u32, mwh: u32 },
    Substation { kv: u32, transformers: u32 },
    Bulldoze,
}

impl Opt {
    fn parse(tool: Tool, opt: Option<&str>) -> Opt {
        let o = opt.unwrap_or("").trim();
        let int = |d: u32, lo: u32, hi: u32| o.parse::<u32>().unwrap_or(d).clamp(lo, hi);
        match tool {
            Tool::House => {
                let (size, homes) = HOUSE_SIZES
                    .into_iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(o))
                    .unwrap_or(HOUSE_SIZES[1]);
                Opt::House { size, homes }
            }
            Tool::Factory => Opt::Factory {
                kind: FACTORIES
                    .iter()
                    .position(|f| f.0.eq_ignore_ascii_case(o))
                    .unwrap_or(1),
            },
            Tool::Solar => Opt::Solar { mw: int(20, 5, 40) },
            Tool::Wind => Opt::Wind {
                turbines: int(6, 1, 12),
            },
            Tool::Hydro => Opt::Hydro,
            Tool::Gas => Opt::Gas,
            Tool::Battery => {
                let mut it = o.split(':').map(|p| p.trim().parse::<u32>().ok());
                let mw = it.next().flatten().unwrap_or(40).clamp(20, 60);
                let mwh = it.next().flatten().unwrap_or(160).clamp(40, 240);
                Opt::Battery { mw, mwh }
            }
            Tool::Substation => {
                let mut it = o.split(':').map(|p| p.trim().parse::<u32>().ok());
                let kv = it
                    .next()
                    .flatten()
                    .filter(|v| matches!(v, 33 | 66 | 132))
                    .unwrap_or(66);
                let transformers = it.next().flatten().unwrap_or(2).clamp(1, 2);
                Opt::Substation { kv, transformers }
            }
            Tool::Bulldoze => Opt::Bulldoze,
        }
    }

    fn key(&self) -> String {
        match self {
            Opt::House { size, .. } => size.to_string(),
            Opt::Factory { kind } => FACTORIES[*kind].0.to_string(),
            Opt::Solar { mw } => mw.to_string(),
            Opt::Wind { turbines } => turbines.to_string(),
            Opt::Battery { mw, mwh } => format!("{mw}:{mwh}"),
            Opt::Substation { kv, transformers } => format!("{kv}:{transformers}"),
            Opt::Hydro | Opt::Gas | Opt::Bulldoze => String::new(),
        }
    }
}

// ---------------------------------------------------------------------------
// Geometry

fn world(x: f64, y: f64) -> Point {
    Point {
        x: x * WORLD_W,
        y: y * WORLD_H,
    }
}

fn on_land(c: &Colony, p: Point) -> bool {
    if !(0.0..=WORLD_W).contains(&p.x) || !(0.0..=WORLD_H).contains(&p.y) || c.island.len() < 3 {
        return false;
    }
    // Ray casting against the island outline.
    let mut inside = false;
    let mut j = c.island.len() - 1;
    for i in 0..c.island.len() {
        let (a, b) = (c.island[i], c.island[j]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn on_hill(c: &Colony, p: Point) -> bool {
    c.hills
        .iter()
        .any(|(h, rx, ry)| ((p.x - h.x) / rx).powi(2) + ((p.y - h.y) / ry).powi(2) < 1.0)
}

fn nearest_house(c: &Colony, p: Point) -> f64 {
    c.buildings
        .iter()
        .filter(|b| b.kind == BuildingKind::House)
        .map(|b| b.pos.dist(p))
        .fold(f64::INFINITY, f64::min)
}

fn nearest_sub(c: &Colony, p: Point) -> Option<(usize, f64)> {
    c.substations
        .iter()
        .enumerate()
        .map(|(i, s)| (i, s.pos.dist(p)))
        .min_by(|a, b| a.1.total_cmp(&b.1))
}

fn seg_dist(p: Point, a: Point, b: Point) -> f64 {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len2 = dx * dx + dy * dy;
    let t = if len2 == 0.0 {
        0.0
    } else {
        (((p.x - a.x) * dx + (p.y - a.y) * dy) / len2).clamp(0.0, 1.0)
    };
    p.dist(Point {
        x: a.x + t * dx,
        y: a.y + t * dy,
    })
}

fn line_dist(c: &Colony, idx: usize, p: Point) -> f64 {
    let l = &c.lines[idx];
    match (c.substation(&l.from), c.substation(&l.to)) {
        (Some(a), Some(b)) => seg_dist(p, a.pos, b.pos),
        _ => f64::INFINITY,
    }
}

fn nearest_line(c: &Colony, p: Point) -> Option<(usize, f64)> {
    (0..c.lines.len())
        .filter(|&i| c.lines[i].status == LineStatus::InService)
        .map(|i| (i, line_dist(c, i, p)))
        .min_by(|a, b| a.1.total_cmp(&b.1))
}

fn km(units: f64) -> String {
    format!("{:.1} km", units / UNITS_PER_KM)
}

fn next_sub_id(c: &Colony) -> String {
    let n = c
        .substations
        .iter()
        .filter_map(|s| s.id.strip_prefix('S')?.parse::<u32>().ok())
        .max()
        .unwrap_or(0);
    format!("S{}", n + 1)
}

fn plant_index(c: &Colony, source: Source) -> Option<usize> {
    c.plants.iter().position(|p| p.source == source)
}

fn capacity(c: &Colony, source: Source) -> f64 {
    c.plants
        .iter()
        .filter(|p| p.source == source)
        .map(|p| p.capacity_mw)
        .sum()
}

fn firm_capacity(c: &Colony) -> f64 {
    capacity(c, Source::Hydro) + capacity(c, Source::Gas) + capacity(c, Source::Battery)
}

fn reserve(c: &Colony) -> f64 {
    c.reserve_mw(&c.dispatch_now())
}

fn loading_of(c: &Colony, id: &str) -> f64 {
    let states = c.line_states();
    c.lines
        .iter()
        .position(|l| l.id == id)
        .map_or(0.0, |i| states[i].loading)
}

fn line_label(c: &Colony, idx: usize) -> String {
    let l = &c.lines[idx];
    format!("{} {}", l.id, l.name)
}

// ---------------------------------------------------------------------------
// Hydro sites

/// A dam site on the river: (river point index, head in m, flow in m³/s,
/// reservoir hours, cost).
const HYDRO_SITES: [(usize, f64, f64, u32, i64); 3] = [
    (1, 42.0, 160.0, 6, 38_000),
    (3, 42.0, 160.0, 6, 38_000),
    (5, 28.0, 175.0, 4, 28_000),
];
const SITE_RADIUS: f64 = 30.0;

/// Turbine output for a head and flow: ρ g Q H η.
fn hydro_mw(head: f64, flow: f64) -> f64 {
    (9.81 * 0.85 * flow * head / 1000.0).round()
}

/// River sites, each with whether a substation already stands on it.
pub fn hydro_sites(c: &Colony) -> Vec<(Point, bool)> {
    HYDRO_SITES
        .iter()
        .filter_map(|s| c.river.get(s.0))
        .map(|&p| {
            let used = c.substations.iter().any(|s| s.pos.dist(p) < SITE_RADIUS);
            (p, used)
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Targets

/// What bulldoze would remove at a point.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Target {
    Building(usize),
    Substation(usize),
    Plant(usize),
    Line(usize),
}

fn bulldoze_target(c: &Colony, p: Point) -> Option<Target> {
    let mut best: Option<(Target, f64)> = None;
    let mut consider = |t: Target, d: f64, r: f64| {
        if d < r && best.is_none_or(|(_, bd)| d / r < bd) {
            best = Some((t, d / r));
        }
    };
    for (i, b) in c.buildings.iter().enumerate() {
        consider(Target::Building(i), b.pos.dist(p), 12.0);
    }
    for (i, s) in c.substations.iter().enumerate() {
        consider(Target::Substation(i), s.pos.dist(p), 18.0);
    }
    for (i, pl) in c.plants.iter().enumerate() {
        consider(Target::Plant(i), pl.label_at.dist(p), 24.0);
    }
    for i in 0..c.lines.len() {
        if c.lines[i].status == LineStatus::InService {
            consider(Target::Line(i), line_dist(c, i, p), 14.0);
        }
    }
    best.map(|(t, _)| t)
}

/// In-service, load-following lines that share an end with `idx`, and the
/// share of `idx`'s flow each would pick up (in proportion to rating).
fn neighbours(c: &Colony, idx: usize) -> Vec<(usize, f64)> {
    let l = &c.lines[idx];
    let ns: Vec<usize> = (0..c.lines.len())
        .filter(|&i| {
            let o = &c.lines[i];
            i != idx
                && o.status == LineStatus::InService
                && !o.follows_solar
                && (o.from == l.from || o.from == l.to || o.to == l.from || o.to == l.to)
        })
        .collect();
    let total: f64 = ns.iter().map(|&i| c.lines[i].capacity_mw).sum();
    ns.into_iter()
        .map(|i| (i, c.lines[i].capacity_mw / total))
        .collect()
}

/// The line a new load at `p` is fed through: at the nearest substation, the
/// line whose far end lies closest to the site (houses), or the most loaded
/// line (factories, which draw through the main corridor).
fn feeder(c: &Colony, p: Point, busiest: bool) -> Option<usize> {
    let (si, _) = nearest_sub(c, p)?;
    let sid = &c.substations[si].id;
    let states = c.line_states();
    let cands = (0..c.lines.len()).filter(|&i| {
        let l = &c.lines[i];
        l.status == LineStatus::InService && !l.follows_solar && (&l.from == sid || &l.to == sid)
    });
    if busiest {
        cands.max_by(|&a, &b| states[a].loading.total_cmp(&states[b].loading))
    } else {
        cands.min_by(|&a, &b| {
            let far = |i: usize| {
                let l = &c.lines[i];
                let other = if &l.from == sid { &l.to } else { &l.from };
                c.substation(other).map_or(f64::INFINITY, |s| s.pos.dist(p))
            };
            far(a).total_cmp(&far(b))
        })
    }
}

fn battery_nadir(extra_mw: f64) -> f64 {
    50.0 - BASE_NADIR_DROP_HZ * TRIP_MW / (TRIP_MW + 0.72 * extra_mw.max(0.0))
}

fn stage1_shed(nadir: f64) -> f64 {
    if nadir <= STAGE1_HZ {
        STAGE1_SHED_MW
    } else {
        0.0
    }
}

fn site_wind_ms(c: &Colony, p: Point) -> f64 {
    // Windier towards the coast and on hills.
    let e = (((p.x - 655.0) / 520.0).powi(2) + ((p.y - 365.0) / 285.0).powi(2))
        .sqrt()
        .min(1.0);
    7.7 + 1.2 * e + if on_hill(c, p) { 1.4 } else { 0.0 }
}

fn wind_cf(v: f64) -> f64 {
    ((v - 4.0) / 13.5).clamp(0.10, 0.45)
}

fn mean_gas(c: &Colony, less_mw: f64) -> f64 {
    (0..24)
        .map(|h| (c.dispatch_at(h as f64 + 0.5).gas - less_mw).max(0.0))
        .sum::<f64>()
        / 24.0
}

// ---------------------------------------------------------------------------
// Plan: price, figures and validity, without touching the colony

struct Plan {
    opt: Opt,
    cost: i64,
    refund: i64,
    figures: Vec<(String, String)>,
    reason: Option<String>,
    target: Option<Target>,
    feeder: Option<usize>,
    site: Option<usize>,
    near_line: Option<usize>,
    curve: Option<Vec<f64>>,
}

fn fig(k: &str, v: impl Into<String>) -> (String, String) {
    (k.to_string(), v.into())
}

fn plan(c: &Colony, tool: Tool, p: Point, opt: Option<&str>) -> Plan {
    let opt = Opt::parse(tool, opt);
    let mut pl = Plan {
        opt: opt.clone(),
        cost: 0,
        refund: 0,
        figures: Vec::new(),
        reason: None,
        target: None,
        feeder: None,
        site: None,
        near_line: None,
        curve: None,
    };
    let land = on_land(c, p);
    let hill = on_hill(c, p);
    let mut why = |r: &str| {
        if pl.reason.is_none() {
            pl.reason = Some(r.to_string());
        }
    };
    let sub = nearest_sub(c, p);
    let sub_text = sub.map_or("none".to_string(), |(i, d)| {
        format!("{} {}", c.substations[i].name, km(d))
    });

    match opt {
        Opt::House { homes, .. } => {
            if !land {
                why("On water");
            } else if hill {
                why("Too steep");
            } else if sub.is_none_or(|(_, d)| d > 6.0 * UNITS_PER_KM) {
                why("No substation within 6 km");
            }
            pl.cost = homes as i64 * COST_PER_HOME;
            pl.feeder = feeder(c, p, false);
            pl.figures = vec![
                fig("Homes", homes.to_string()),
                fig(
                    "Peak demand",
                    format!("+{:.1} MW", homes as f64 * MW_PER_HOME),
                ),
                fig("Evening share", "62 %"),
                fig("Nearest substation", sub_text),
            ];
        }
        Opt::Factory { kind } => {
            let (_, name, mw, cost, jobs) = FACTORIES[kind];
            if !land {
                why("On water");
            } else if hill {
                why("Too steep");
            } else if kind == 2 && nearest_house(c, p) < 80.0 {
                why("Too close to homes");
            } else if sub.is_none_or(|(_, d)| d > 4.0 * UNITS_PER_KM) {
                why("No substation within 4 km");
            }
            pl.cost = cost;
            pl.feeder = feeder(c, p, true);
            pl.figures = vec![
                fig("Type", name),
                fig("Demand", format!("{mw:.0} MW, flat")),
                fig("Jobs", jobs.to_string()),
                fig("Connects to", sub_text),
            ];
        }
        Opt::Solar { mw } => {
            if !land {
                why("On water");
            } else if hill {
                why("Too steep");
            }
            let mw = mw as f64;
            pl.cost = mw as i64 * SOLAR_COST_PER_MW;
            pl.curve = Some(
                (0..24)
                    .map(|h| {
                        let h = h as f64;
                        if (6.0..=18.0).contains(&h) {
                            (mw * (std::f64::consts::PI * (h - 6.0) / 12.0).sin()).max(0.0)
                        } else {
                            0.0
                        }
                    })
                    .collect(),
            );
            pl.figures = vec![
                fig("Capacity", format!("{mw:.0} MW")),
                fig("Capacity factor", "19 %"),
                fig("Midday peak", format!("{mw:.0} MW")),
                fig("Evening output", "0 MW"),
            ];
        }
        Opt::Wind { turbines } => {
            if !land {
                why("On water");
            } else if nearest_house(c, p) < 60.0 {
                why("Too close to homes");
            }
            let v = site_wind_ms(c, p);
            pl.cost = turbines as i64 * TURBINE_COST;
            pl.figures = vec![
                fig(
                    "Turbines",
                    format!(
                        "{turbines} × {TURBINE_MW:.0} MW = {:.0} MW",
                        turbines as f64 * TURBINE_MW
                    ),
                ),
                fig("Average wind", format!("{v:.1} m/s")),
                fig("Capacity factor", format!("{:.0} %", wind_cf(v) * 100.0)),
            ];
        }
        Opt::Hydro => {
            let sites = hydro_sites(c);
            let near = sites
                .iter()
                .enumerate()
                .map(|(i, (sp, used))| (i, sp.dist(p), *used))
                .filter(|s| s.1 < SITE_RADIUS)
                .min_by(|a, b| a.1.total_cmp(&b.1));
            let s = match near {
                Some((i, _, used)) => {
                    if used {
                        why("Site already in use");
                    }
                    pl.site = Some(i);
                    HYDRO_SITES[i]
                }
                None => {
                    why("No river site here");
                    HYDRO_SITES[1]
                }
            };
            let (_, head, flow, hours, cost) = s;
            pl.cost = cost;
            pl.figures = vec![
                fig("Head", format!("{head:.0} m")),
                fig("Flow", format!("{flow:.0} m³/s")),
                fig("Unit", format!("{:.0} MW", hydro_mw(head, flow))),
                fig("Reservoir", format!("{hours} h at full output")),
            ];
        }
        Opt::Gas => {
            if !land {
                why("On water");
            } else if hill {
                why("Too steep");
            } else if nearest_house(c, p) < 120.0 {
                why("Too close to homes");
            }
            pl.cost = GAS_COST;
            pl.figures = vec![
                fig("Unit", format!("{GAS_UNIT_MW:.0} MW")),
                fig("Min stable", "40 MW"),
                fig("Ramp", "8 MW/min"),
                fig("Fuel", "62 credits/MWh"),
            ];
        }
        Opt::Battery { mw, mwh } => {
            if !land {
                why("On water");
            } else if hill {
                why("Too steep");
            }
            pl.cost = mw as i64 * 200 + mwh as i64 * 65;
            pl.figures = vec![
                fig("Power", format!("{mw} MW")),
                fig("Energy", format!("{mwh} MWh")),
                fig(
                    "Duration",
                    format!("{:.1} h at full power", mwh as f64 / mw as f64),
                ),
                fig("Round trip", "88 %"),
                fig("Response", "< 1 s"),
            ];
        }
        Opt::Substation { kv, transformers } => {
            if !land {
                why("On water");
            } else if hill {
                why("Too steep");
            } else if let Some((i, _)) = sub.filter(|(_, d)| *d < 40.0) {
                why(&format!(
                    "Too close to {} {}",
                    c.substations[i].id, c.substations[i].name
                ));
            }
            let base = match kv {
                33 => 7_000,
                132 => 14_000,
                _ => 9_000,
            };
            pl.cost = base + 1_500 * transformers as i64;
            pl.near_line = nearest_line(c, p)
                .filter(|(_, d)| *d < 3.0 * UNITS_PER_KM)
                .map(|(i, _)| i);
            pl.figures = vec![
                fig("Voltage", format!("{kv} kV")),
                fig("Transformers", format!("{transformers} × 60 MVA")),
                fig("Service radius", "3 km"),
                fig(
                    "Nearest line",
                    pl.near_line
                        .map_or("none within 3 km".to_string(), |i| line_label(c, i)),
                ),
            ];
        }
        Opt::Bulldoze => {
            let t = bulldoze_target(c, p);
            pl.target = t;
            let (what, refund) = match t {
                None => {
                    why("Nothing to remove here");
                    ("nothing".to_string(), 0)
                }
                Some(Target::Building(i)) => match c.buildings[i].kind {
                    BuildingKind::House => (
                        format!("Houses ({HOMES_PER_BUILDING} homes)"),
                        HOMES_PER_BUILDING as i64 * COST_PER_HOME / 2,
                    ),
                    BuildingKind::Factory => ("Factory".to_string(), FACTORIES[1].3 / 2),
                },
                Some(Target::Substation(i)) => {
                    let s = &c.substations[i];
                    let attached = c.lines.iter().any(|l| l.from == s.id || l.to == s.id)
                        || c.plants.iter().any(|pl| pl.substation == s.id);
                    if attached {
                        why("Remove its lines first");
                    }
                    (format!("Substation {} {}", s.id, s.name), 6_000)
                }
                Some(Target::Plant(i)) => {
                    why("Plants can't be demolished in this prototype");
                    (format!("Plant {} {}", c.plants[i].id, c.plants[i].name), 0)
                }
                Some(Target::Line(i)) => {
                    let l = &c.lines[i];
                    let len = c.line_length_km(l);
                    let cost = len * LINE_COST_PER_KM * l.capacity_mw / 128.0;
                    (
                        format!("Line {}", line_label(c, i)),
                        (cost / 2.0).round() as i64,
                    )
                }
            };
            pl.refund = refund;
            pl.figures = vec![fig("Selected", what), fig("Refund", "50 %")];
        }
    }

    if pl.reason.is_none() && pl.cost > c.credits {
        pl.reason = Some("Not enough credits".into());
    }
    pl
}

// ---------------------------------------------------------------------------
// Mutation: what a build does to the colony (credits excluded)

/// Applies the plan to the colony and returns the id and loading of a line
/// pushed past its rating, which has then tripped.
fn mutate(c: &mut Colony, p: Point, pl: &Plan) -> Option<(String, f64)> {
    let add_flow = |c: &mut Colony, idx: Option<usize>, mw: f64| {
        if let Some(i) = idx {
            c.lines[i].reference_flow_mw += mw;
        }
    };
    match pl.opt {
        Opt::House { homes, .. } => {
            let n = homes.div_ceil(HOMES_PER_BUILDING) as usize;
            for i in 0..n {
                c.buildings.push(Building {
                    kind: BuildingKind::House,
                    pos: Point {
                        x: p.x + ((i % 3) as f64 - 1.0) * 26.0,
                        y: p.y + (i / 3) as f64 * 24.0,
                    },
                });
            }
            c.population += homes * PEOPLE_PER_HOME;
            c.extra_load_mw += homes as f64 * MW_PER_HOME;
            add_flow(c, pl.feeder, homes as f64 * MW_PER_HOME);
        }
        Opt::Factory { kind } => {
            c.buildings.push(Building {
                kind: BuildingKind::Factory,
                pos: p,
            });
            c.extra_load_mw += FACTORIES[kind].2;
            add_flow(c, pl.feeder, FACTORIES[kind].2);
        }
        Opt::Solar { mw } => {
            if let Some(i) = plant_index(c, Source::Solar) {
                c.plants[i].capacity_mw += mw as f64;
            }
        }
        Opt::Wind { turbines } => {
            if let Some(i) = plant_index(c, Source::Wind) {
                c.plants[i].capacity_mw += turbines as f64 * TURBINE_MW;
            }
            for k in 0..turbines {
                let a = k as f64 / turbines as f64 * std::f64::consts::TAU;
                c.turbines.push(Point {
                    x: p.x + 18.0 * a.cos(),
                    y: p.y + 18.0 * a.sin(),
                });
            }
        }
        Opt::Hydro => {
            let si = pl.site?;
            let (ri, head, flow, _, _) = HYDRO_SITES[si];
            let mw = hydro_mw(head, flow);
            if let Some(i) = plant_index(c, Source::Hydro) {
                // The new unit runs at its average share and sends it to town
                // over the busiest line out of the existing dam.
                let dam = c.plants[i].substation.clone();
                let states = c.line_states();
                let out = (0..c.lines.len())
                    .filter(|&l| {
                        let ln = &c.lines[l];
                        ln.status == LineStatus::InService && (ln.from == dam || ln.to == dam)
                    })
                    .max_by(|&a, &b| states[a].loading.total_cmp(&states[b].loading));
                c.plants[i].capacity_mw += mw;
                c.plants[i].units += 1;
                add_flow(c, out, HYDRO_AVERAGE_SHARE * mw);
            }
            let n = c
                .substations
                .iter()
                .filter(|s| s.name.starts_with("Hydro"))
                .count();
            let pos = c.river.get(ri).copied().unwrap_or(p);
            let id = next_sub_id(c);
            c.substations.push(Sub {
                id,
                name: format!("Hydro {}", n + 1),
                pos,
                load_share: 0.0,
                voltage_pu: 1.02,
            });
        }
        Opt::Gas => {
            if let Some(i) = plant_index(c, Source::Gas) {
                c.plants[i].capacity_mw += GAS_UNIT_MW;
                c.plants[i].units += 1;
            }
        }
        Opt::Battery { mw, .. } => {
            if let Some(i) = plant_index(c, Source::Battery) {
                c.plants[i].capacity_mw += mw as f64;
                c.plants[i].units += 1;
            }
        }
        Opt::Substation { transformers, .. } => {
            let n = c
                .substations
                .iter()
                .filter(|s| s.name.starts_with("Substation"))
                .count();
            let id = next_sub_id(c);
            c.substations.push(Sub {
                id,
                name: format!("Substation {}", n + 1),
                pos: p,
                load_share: 0.0,
                voltage_pu: 1.0,
            });
            // A second path through the new transformers relieves the line.
            if let Some(i) = pl.near_line {
                let cap = c.lines[i].capacity_mw * (1.0 + 0.175 * transformers as f64);
                c.lines[i].capacity_mw = cap.round();
            }
        }
        Opt::Bulldoze => match pl.target {
            Some(Target::Building(i)) => {
                let b = c.buildings.remove(i);
                if b.kind == BuildingKind::House {
                    c.population = c
                        .population
                        .saturating_sub(HOMES_PER_BUILDING * PEOPLE_PER_HOME);
                }
                c.extra_load_mw -= match b.kind {
                    BuildingKind::House => HOMES_PER_BUILDING as f64 * MW_PER_HOME,
                    BuildingKind::Factory => FACTORIES[1].2,
                };
            }
            Some(Target::Substation(i)) => {
                c.substations.remove(i);
            }
            Some(Target::Line(i)) => {
                let shares = neighbours(c, i);
                let moved = c.lines[i].reference_flow_mw;
                for &(n, share) in &shares {
                    c.lines[n].reference_flow_mw += moved * share;
                }
                c.lines.remove(i);
                // Any neighbour now past its rating trips.
                let states = c.line_states();
                let worst = (0..c.lines.len())
                    .filter(|&k| c.lines[k].status == LineStatus::InService)
                    .max_by(|&a, &b| states[a].loading.total_cmp(&states[b].loading));
                if let Some(k) = worst.filter(|&k| states[k].loading > 1.0) {
                    let over = states[k].loading;
                    c.lines[k].status = LineStatus::Tripped;
                    return Some((c.lines[k].id.clone(), over));
                }
            }
            Some(Target::Plant(_)) | None => {}
        },
    }
    None
}

// ---------------------------------------------------------------------------
// Public API

/// Prices a build at (x, y) in 0..1 of the map and previews its grid effect.
pub fn quote(c: &Colony, tool: Tool, x: f64, y: f64, opt: Option<&str>) -> Quote {
    let p = world(x, y);
    let pl = plan(c, tool, p, opt);
    let mut q = Quote {
        tool,
        x,
        y,
        opt: pl.opt.key(),
        title: tool.title().to_string(),
        valid: pl.reason.is_none(),
        reason: pl.reason.clone(),
        figures: pl.figures.clone(),
        effect: Vec::new(),
        cost: pl.cost,
        refund: pl.refund,
        credits_after: c.credits - pl.cost + pl.refund,
        warning: None,
        curve: pl.curve.clone(),
        target: pl.target.map(|t| match t {
            Target::Building(i) => format!("building {i}"),
            Target::Substation(i) => format!("substation {}", c.substations[i].id),
            Target::Plant(i) => format!("plant {}", c.plants[i].id),
            Target::Line(i) => format!("line {}", c.lines[i].id),
        }),
    };
    if !q.valid {
        return q;
    }

    let mut after = c.clone();
    let tripped = mutate(&mut after, p, &pl);
    let d = c.dispatch_now();
    let line_effect = |idx: usize| {
        let id = &c.lines[idx].id;
        Effect::line(
            line_label(c, idx),
            loading_of(c, id),
            loading_of(&after, id),
        )
    };
    let near_limit = |e: &Effect| {
        if e.after > 100.0 {
            Some(format!("{} would overload", e.label))
        } else if e.after > 95.0 {
            Some(format!("{} near its limit", e.label))
        } else {
            None
        }
    };

    match pl.opt {
        Opt::House { homes, .. } => {
            let add = homes as f64 * MW_PER_HOME;
            q.effect
                .push(Effect::new("Demand", d.load, d.load + add, "MW", 0));
            // Gas picks up the new load out of its headroom.
            let r = reserve(c);
            // Gas also covers the extra line losses (1.5 % of load).
            q.effect
                .push(Effect::new("Reserve", r, r - add * 1.015, "MW", 0));
            if let Some(i) = pl.feeder {
                let e = line_effect(i);
                q.warning = near_limit(&e);
                q.effect.push(e);
            }
        }
        Opt::Factory { kind } => {
            let add = FACTORIES[kind].2;
            q.effect
                .push(Effect::new("Demand", d.load, d.load + add, "MW", 0));
            // Gas picks up the new load out of its headroom.
            let r = reserve(c);
            // Gas also covers the extra line losses (1.5 % of load).
            q.effect
                .push(Effect::new("Reserve", r, r - add * 1.015, "MW", 0));
            if let Some(i) = pl.feeder {
                let e = line_effect(i);
                q.warning = near_limit(&e);
                q.effect.push(e);
            }
        }
        Opt::Solar { mw } => {
            let noon = c.dispatch_at(12.0).gas;
            q.effect.push(Effect::new(
                "Midday gas",
                noon,
                (noon - mw as f64).max(0.0),
                "MW",
                0,
            ));
            q.effect
                .push(Effect::new("Evening gas", d.gas, d.gas, "MW", 0));
        }
        Opt::Wind { turbines } => {
            let mw = turbines as f64 * TURBINE_MW;
            let cf = wind_cf(site_wind_ms(c, p));
            q.effect.push(Effect::new(
                "Average gas",
                mean_gas(c, 0.0),
                mean_gas(c, mw * cf),
                "MW",
                0,
            ));
            let need =
                |w: f64| RESERVE_RULE_MW + RESERVE_PER_WIND_MW * (w - ORIGINAL_WIND_MW).max(0.0);
            q.effect.push(Effect::new(
                "Reserve need",
                need(capacity(c, Source::Wind)),
                need(capacity(&after, Source::Wind)),
                "MW",
                0,
            ));
        }
        Opt::Hydro => {
            q.effect.push(Effect::new(
                "Firm capacity",
                firm_capacity(c),
                firm_capacity(&after),
                "MW",
                0,
            ));
            q.effect
                .push(Effect::new("Reserve", reserve(c), reserve(&after), "MW", 0));
            if let Some(i) = (0..c.lines.len()).find(|&i| {
                let id = &c.lines[i].id;
                (loading_of(c, id) - loading_of(&after, id)).abs() > 1e-9
            }) {
                q.effect.push(line_effect(i));
            }
            q.warning = Some("Connect the new dam with the Power line tool".into());
        }
        Opt::Gas => {
            q.effect.push(Effect::new(
                "Gas capacity",
                capacity(c, Source::Gas),
                capacity(&after, Source::Gas),
                "MW",
                0,
            ));
            q.effect
                .push(Effect::new("Reserve", reserve(c), reserve(&after), "MW", 0));
        }
        Opt::Battery { .. } => {
            let extra = |k: &Colony| capacity(k, Source::Battery) - ORIGINAL_BATTERY_MW;
            let (nb, na) = (battery_nadir(extra(c)), battery_nadir(extra(&after)));
            q.effect.push(Effect::new(
                "Lowest frequency after a hydro trip",
                nb,
                na,
                "Hz",
                2,
            ));
            q.effect.push(Effect::new(
                "Stage-1 shedding",
                stage1_shed(nb),
                stage1_shed(na),
                "MW",
                0,
            ));
            q.effect
                .push(Effect::new("Reserve", reserve(c), reserve(&after), "MW", 0));
        }
        Opt::Substation { .. } => match pl.near_line {
            Some(i) => q.effect.push(line_effect(i)),
            None => q.warning = Some("No line within 3 km to relieve".into()),
        },
        Opt::Bulldoze => match pl.target {
            Some(Target::Building(i)) => {
                let mw = match c.buildings[i].kind {
                    BuildingKind::House => HOMES_PER_BUILDING as f64 * MW_PER_HOME,
                    BuildingKind::Factory => FACTORIES[1].2,
                };
                q.effect
                    .push(Effect::new("Demand", d.load, d.load - mw, "MW", 0));
            }
            Some(Target::Line(i)) => {
                let id = &c.lines[i].id;
                q.effect
                    .push(Effect::line(line_label(c, i), loading_of(c, id), 0.0));
                let states = c.line_states();
                let moved = states[i].flow_mw;
                let after_of = |(n, share): (usize, f64)| {
                    (
                        n,
                        share,
                        (states[n].flow_mw + moved * share) / c.lines[n].capacity_mw,
                    )
                };
                let mut ns: Vec<(usize, f64, f64)> =
                    neighbours(c, i).into_iter().map(after_of).collect();
                ns.sort_by(|a, b| b.2.total_cmp(&a.2));
                for &(n, _, after_loading) in ns.iter().take(3) {
                    q.effect.push(Effect::line(
                        line_label(c, n),
                        states[n].loading,
                        after_loading,
                    ));
                }
                if let (Some((tid, over)), Some(&(n, share, _))) = (&tripped, ns.first()) {
                    let cap = c.lines[n].capacity_mw;
                    q.warning = Some(format!(
                        "Removing {id} shifts {:.0} MW onto {tid}: {:.0} of {:.0} MW ({:.0} %), so it would trip",
                        moved * share,
                        over * cap,
                        cap,
                        over * 100.0
                    ));
                }
            }
            _ => {}
        },
    }
    q
}

/// Builds at (x, y) if the quote is valid, and charges or refunds credits.
/// Returns the quote that was applied.
pub fn apply(
    c: &mut Colony,
    tool: Tool,
    x: f64,
    y: f64,
    opt: Option<&str>,
) -> Result<Quote, String> {
    let q = quote(c, tool, x, y, opt);
    if let Some(r) = &q.reason {
        return Err(r.clone());
    }
    let p = world(x, y);
    let pl = plan(c, tool, p, opt);
    mutate(c, p, &pl);
    c.credits = q.credits_after;
    Ok(q)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::colony::DEFAULT_SEED;

    fn colony() -> Colony {
        Colony::generate(DEFAULT_SEED)
    }

    fn at(x: f64, y: f64) -> (f64, f64) {
        (x / WORLD_W, y / WORLD_H)
    }

    fn q(c: &Colony, tool: Tool, p: (f64, f64), opt: Option<&str>) -> Quote {
        quote(c, tool, p.0, p.1, opt)
    }

    fn effect<'a>(q: &'a Quote, label: &str) -> &'a Effect {
        q.effect
            .iter()
            .find(|e| e.label.starts_with(label))
            .unwrap_or_else(|| panic!("no effect {label} in {:?}", q.effect))
    }

    fn l7_mid() -> (f64, f64) {
        at(690.0, 380.0)
    }

    #[test]
    fn quoted_demand_and_reserve_match_the_colony_after_apply() {
        let cases: [(Tool, (f64, f64), Option<&str>); 3] = [
            (Tool::House, at(535.0, 355.0), Some("L")),
            (Tool::Factory, at(800.0, 470.0), Some("mill")),
            // The centre of the first house of the town.
            (
                Tool::Bulldoze,
                {
                    let h = colony().buildings[0].pos;
                    at(h.x + 8.0, h.y + 6.0)
                },
                None,
            ),
        ];
        for (tool, p, opt) in cases {
            let mut c = colony();
            let r = q(&c, tool, p, opt);
            assert!(r.valid, "{tool:?}: {:?}", r.reason);
            apply(&mut c, tool, r.x, r.y, opt).unwrap();
            let d = c.dispatch_now();
            let want = effect(&r, "Demand").after;
            assert!(
                (d.load - want).abs() < 1e-9,
                "{tool:?}: {} vs {want}",
                d.load
            );
            if tool != Tool::Bulldoze {
                let res = effect(&r, "Reserve").after;
                assert!((c.reserve_mw(&d) - res).abs() < 1e-6, "{tool:?} reserve");
            }
        }
    }

    #[test]
    fn tools_round_trip_by_key() {
        for t in Tool::ALL {
            assert_eq!(Tool::parse(t.key()), Some(t));
        }
        assert_eq!(Tool::parse("tower"), None);
    }

    #[test]
    fn house_default_quote() {
        let c = colony();
        let r = q(&c, Tool::House, at(535.0, 355.0), None);
        assert!(r.valid, "{:?}", r.reason);
        assert_eq!((r.opt.as_str(), r.cost), ("M", 3_600));
        let d = effect(&r, "Demand");
        assert_eq!((d.before.round(), d.after.round()), (392.0, 394.0));
        let l9 = effect(&r, "L9");
        assert_eq!((l9.before.round(), l9.after.round()), (40.0, 42.0));
        assert_eq!(r.credits_after, c.credits - 3_600);
    }

    #[test]
    fn factory_pushes_l7_near_its_limit() {
        let c = colony();
        let r = q(&c, Tool::Factory, at(800.0, 470.0), Some("mill"));
        assert!(r.valid, "{:?}", r.reason);
        assert_eq!(r.cost, 9_500);
        let l7 = effect(&r, "L7");
        assert_eq!((l7.before.round(), l7.after.round()), (92.0, 97.0));
        assert!(r.warning.as_deref().unwrap().contains("near its limit"));
    }

    #[test]
    fn solar_wind_gas_battery_defaults() {
        let c = colony();
        let s = q(&c, Tool::Solar, at(300.0, 380.0), None);
        assert!(s.valid, "{:?}", s.reason);
        assert_eq!((s.opt.as_str(), s.cost), ("20", 14_000));
        let mg = effect(&s, "Midday gas");
        assert!((mg.before - mg.after - 20.0).abs() < 1e-9 || mg.after == 0.0);
        assert_eq!(s.curve.as_ref().unwrap().len(), 24);

        let w = q(&c, Tool::Wind, at(1000.0, 260.0), None);
        assert!(w.valid, "{:?}", w.reason);
        assert_eq!((w.opt.as_str(), w.cost), ("6", 21_600));
        let rn = effect(&w, "Reserve need");
        assert_eq!((rn.after - rn.before).round(), 3.0);

        let g = q(&c, Tool::Gas, at(950.0, 560.0), None);
        assert!(g.valid, "{:?}", g.reason);
        assert_eq!(g.cost, 26_000);
        let gc = effect(&g, "Gas capacity");
        assert_eq!(gc.after - gc.before, 100.0);

        let b = q(&c, Tool::Battery, at(400.0, 480.0), None);
        assert!(b.valid, "{:?}", b.reason);
        assert_eq!((b.opt.as_str(), b.cost), ("40:160", 18_400));
        let n = effect(&b, "Lowest frequency");
        assert_eq!(
            (format!("{:.2}", n.before), format!("{:.2}", n.after)),
            ("49.18".to_string(), "49.46".to_string())
        );
        let shed = effect(&b, "Stage-1");
        assert_eq!((shed.before, shed.after), (39.0, 0.0));
    }

    #[test]
    fn hydro_needs_a_free_river_site() {
        let c = colony();
        let site = c.river[3];
        let r = q(&c, Tool::Hydro, at(site.x, site.y), None);
        assert!(r.valid, "{:?}", r.reason);
        assert_eq!(r.cost, 38_000);
        let res = effect(&r, "Reserve");
        assert_eq!((res.after - res.before).round(), 56.0);
        let l1 = effect(&r, "L1");
        assert_eq!((l1.before.round(), l1.after.round()), (46.0, 58.0));

        let used = c.river[1];
        let r = q(&c, Tool::Hydro, at(used.x, used.y), None);
        assert_eq!(r.reason.as_deref(), Some("Site already in use"));
        let r = q(&c, Tool::Hydro, at(300.0, 380.0), None);
        assert_eq!(r.reason.as_deref(), Some("No river site here"));
    }

    #[test]
    fn substation_relieves_the_nearest_line() {
        let c = colony();
        let r = q(&c, Tool::Substation, l7_mid(), None);
        assert!(r.valid, "{:?}", r.reason);
        assert_eq!((r.opt.as_str(), r.cost), ("66:2", 12_000));
        let l7 = effect(&r, "L7");
        assert_eq!((l7.before.round(), l7.after.round()), (92.0, 68.0));
        let near = q(&c, Tool::Substation, at(570.0, 340.0), None);
        assert_eq!(near.reason.as_deref(), Some("Too close to S4 Town"));
    }

    #[test]
    fn bulldozing_l9_overloads_l7() {
        let c = colony();
        // Midpoint of L9, Town (560, 330) to Battery (430, 500).
        let r = q(&c, Tool::Bulldoze, at(495.0, 415.0), None);
        assert!(r.valid, "{:?}", r.reason);
        assert_eq!(r.target.as_deref(), Some("line L9"));
        assert!(r.refund > 0);
        let l7 = effect(&r, "L7");
        assert_eq!(l7.before.round(), 92.0);
        assert!(l7.after > 100.0 && l7.after < 106.0, "{}", l7.after);
        assert!(r.warning.as_deref().unwrap().contains("would trip"));

        let mut c2 = c.clone();
        apply(&mut c2, Tool::Bulldoze, r.x, r.y, None).unwrap();
        assert!(c2.line("L9").is_none());
        assert_eq!(c2.line("L7").unwrap().status, LineStatus::Tripped);
        assert_eq!(c2.credits, c.credits + r.refund);
    }

    #[test]
    fn invalid_placements_are_refused() {
        let c = colony();
        assert_eq!(
            q(&c, Tool::House, (0.01, 0.01), None).reason.as_deref(),
            Some("On water")
        );
        assert_eq!(
            q(&c, Tool::Gas, at(550.0, 420.0), None).reason.as_deref(),
            Some("Too close to homes")
        );
        let (hx, hy) = (c.hills[0].0.x, c.hills[0].0.y);
        assert_eq!(
            q(&c, Tool::Factory, at(hx, hy), None).reason.as_deref(),
            Some("Too steep")
        );
        // Town substation still has lines attached.
        let s4 = c.substation("S4").unwrap().pos;
        let r = q(&c, Tool::Bulldoze, at(s4.x, s4.y), None);
        assert_eq!(r.reason.as_deref(), Some("Remove its lines first"));
        assert!(r.effect.is_empty());
        let r = q(&c, Tool::Bulldoze, (0.01, 0.01), None);
        assert_eq!(r.reason.as_deref(), Some("Nothing to remove here"));

        let mut poor = c.clone();
        poor.credits = 100;
        let r = q(&poor, Tool::House, at(535.0, 355.0), None);
        assert_eq!(r.reason.as_deref(), Some("Not enough credits"));
        assert!(apply(&mut poor, Tool::House, r.x, r.y, None).is_err());
        assert_eq!(poor, {
            let mut p = c.clone();
            p.credits = 100;
            p
        });
    }

    #[test]
    fn options_are_clamped_and_normalised() {
        let c = colony();
        let p = at(300.0, 380.0);
        assert_eq!(q(&c, Tool::Solar, p, Some("500")).opt, "40");
        assert_eq!(q(&c, Tool::Solar, p, Some("x")).opt, "20");
        assert_eq!(q(&c, Tool::Battery, p, Some("10:999")).opt, "20:240");
        assert_eq!(q(&c, Tool::Substation, p, Some("99:5")).opt, "66:2");
        assert_eq!(q(&c, Tool::House, p, Some("l")).opt, "L");
        assert_eq!(q(&c, Tool::Factory, p, Some("smelter")).cost, 24_000);
    }

    #[test]
    fn quotes_are_deterministic() {
        for tool in Tool::ALL {
            let a = q(&colony(), tool, l7_mid(), None)
                .to_json()
                .to_json_string();
            let b = q(&colony(), tool, l7_mid(), None)
                .to_json()
                .to_json_string();
            assert_eq!(a, b);
        }
    }

    #[test]
    fn apply_matches_the_quote() {
        let mut c = colony();
        let before = c.clone();
        let r = apply(
            &mut c,
            Tool::House,
            535.0 / WORLD_W,
            355.0 / WORLD_H,
            Some("M"),
        )
        .unwrap();
        assert_eq!(c.credits, before.credits - r.cost);
        assert_eq!(c.buildings.len(), before.buildings.len() + 3);
        assert_eq!(c.population, before.population + 72);
        let l9 = effect(&r, "L9");
        assert!((loading_of(&c, "L9") * 100.0 - l9.after).abs() < 1e-9);

        let site = c.river[3];
        apply(
            &mut c,
            Tool::Hydro,
            site.x / WORLD_W,
            site.y / WORLD_H,
            None,
        )
        .unwrap();
        assert_eq!(
            capacity(&c, Source::Hydro),
            capacity(&before, Source::Hydro) + 56.0
        );
        let again = quote(&c, Tool::Hydro, site.x / WORLD_W, site.y / WORLD_H, None);
        assert_eq!(again.reason.as_deref(), Some("Site already in use"));
    }

    #[test]
    fn quote_json_has_the_api_fields() {
        let c = colony();
        let j = q(&c, Tool::Factory, at(800.0, 470.0), None)
            .to_json()
            .to_json_string();
        for k in [
            "\"tool\":\"factory\"",
            "\"valid\":true",
            "\"reason\":null",
            "\"figures\":[{\"k\":\"Type\",\"v\":\"Mill\"}",
            "\"effect\":[",
            "\"cost\":9500",
            "\"refund\":0",
            "\"credits_after\":",
            "\"warning\":",
        ] {
            assert!(j.contains(k), "missing {k} in {j}");
        }
    }
}
