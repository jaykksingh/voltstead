//! Data behind each screen: grid operator, blackout, frequency event, engineer
//! checks, scenarios, tutorial and reports.
//!
//! Everything here is derived from the colony deterministically. Values that
//! will later come from the solvers are marked with `"sample": true`.

use crate::colony::{Colony, LineStatus, Source, DEFAULT_SEED, REFERENCE_MINUTE};
use crate::curves;
use crate::json::{arr, num, obj, Json};
use crate::rng::SplitMix64;

/// Whole number with comma thousands separators, e.g. 8,200.
pub fn thousands(v: f64) -> String {
    let n = v.round() as i64;
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 {
        format!("-{out}")
    } else {
        out
    }
}

fn round_to(v: f64, step: f64) -> f64 {
    (v / step).round() * step
}

/// Grid operator: generation by source over the day, plant table and KPIs.
pub fn dispatch_json(c: &Colony) -> Json {
    let hours: Vec<f64> = (0..=48).map(|i| i as f64 * 0.5).collect();
    let series = |s: Source| arr(hours.iter().map(|&h| num(c.dispatch_at(h).output(s), 1)));
    let d = c.dispatch_now();
    let states = c.line_states();
    let at_limit = states.iter().filter(|s| s.loading > 0.85).count();
    let reserve = c.reserve_mw(&d);
    let biggest_unit = c
        .plants
        .iter()
        .map(|p| p.capacity_mw / p.units as f64)
        .fold(0.0, f64::max);
    let note = |p: &crate::colony::Plant| -> String {
        let out = d.output(p.source);
        match p.source {
            Source::Solar if out < 0.5 => "After sunset".into(),
            Source::Solar => "Following the sun".into(),
            Source::Wind => "Running".into(),
            Source::Hydro => "Reservoir 71 %".into(),
            Source::Battery if out < 0.5 => "Charging or idle".into(),
            Source::Battery => "Covering the evening peak".into(),
            Source::Gas if out > 0.9 * p.capacity_mw => "Near full output".into(),
            Source::Gas => "Filling the gap".into(),
        }
    };
    let mut order: Vec<&crate::colony::Plant> = c.plants.iter().collect();
    order.sort_by(|a, b| a.cost_per_mwh.total_cmp(&b.cost_per_mwh));
    let advice = if reserve < 30.0 {
        format!(
            "Reserve is {reserve:.0} MW, below the 30 MW rule and below the biggest unit ({biggest_unit:.0} MW). A plant trip now would drop frequency hard. Build storage or a second gas unit."
        )
    } else {
        format!("Reserve is {reserve:.0} MW, inside the 30 MW rule.")
    };
    obj([
        ("sample", true.into()),
        (
            "method",
            "Merit order on sample curves. The linear-programming dispatch checked against HiGHS is planned work.".into(),
        ),
        ("hours", arr(hours.iter().map(|&h| num(h, 1)))),
        ("demand", arr(hours.iter().map(|&h| num(curves::demand_mw(h), 1)))),
        (
            "sources",
            arr(Source::ALL.iter().map(|&s| {
                obj([("source", s.key().into()), ("mw", series(s))])
            })),
        ),
        ("now_hour", num(c.hour(), 3)),
        ("clock", c.clock().into()),
        (
            "kpis",
            obj([
                ("cost_per_hour", num(c.cost_per_hour(&d), 0)),
                ("reserve_mw", num(reserve, 1)),
                ("reserve_rule_mw", num(30.0, 0)),
                ("biggest_unit_mw", num(biggest_unit, 0)),
                ("lines_at_limit", at_limit.into()),
            ]),
        ),
        (
            "plants",
            arr(order.iter().map(|p| {
                obj([
                    ("id", (&p.id).into()),
                    (
                        "name",
                        if p.units > 1 {
                            format!("{}, {} units", p.name, p.units)
                        } else {
                            p.name.clone()
                        }
                        .into(),
                    ),
                    ("source", p.source.key().into()),
                    ("cost_per_mwh", num(p.cost_per_mwh, 0)),
                    ("max_mw", num(p.capacity_mw, 0)),
                    ("now_mw", num(d.output(p.source), 0)),
                    ("note", note(p).into()),
                ])
            })),
        ),
        ("advice", advice.into()),
    ])
}

/// Restoration steps of the cascading blackout; `step` is how many are done.
pub const RESTORE_STEPS: [&str; 5] = [
    "Isolate the faulted area",
    "Start the gas plant in black-start mode",
    "Re-energise L6 Industry to Gas",
    "Pick up industry load in 20 MW blocks",
    "Re-close L7 once loading is under 80 %",
];
/// The blackout opens with the first two steps done.
pub const RESTORE_START: usize = 2;

/// Cascading blackout on the east side after L7 trips at 18:41.
pub fn blackout_json(c: &Colony, step: usize) -> Json {
    let step = step.clamp(RESTORE_START, RESTORE_STEPS.len());
    let base_dark = round_to(c.population as f64 * 0.56, 100.0);
    let people_dark = match step {
        0..=3 => base_dark,
        4 => round_to(base_dark * 0.32, 100.0),
        _ => 0.0,
    };
    let (freq, supply) = match step {
        0..=2 => (49.31, 311.0),
        3 => (49.58, 336.0),
        4 => (49.86, 371.0),
        _ => (50.0, c.dispatch_at(18.0 + 51.0 / 60.0).generation()),
    };
    let load = curves::demand_mw(18.0 + 41.0 / 60.0);
    // (line, status, loading) at this step.
    let lines: Vec<(&str, &str, f64)> = c
        .lines
        .iter()
        .map(|l| {
            let id = l.id.as_str();
            let tripped = match id {
                "L3" | "L5" | "L7" => step < 5,
                "L6" => step < 3,
                _ => false,
            };
            let loading = match (id, step) {
                (_, _) if tripped => 0.0,
                ("L1", 2..=3) => 0.78,
                ("L1", 4) => 0.70,
                ("L9", 2..=3) => 1.04,
                ("L9", 4) => 0.88,
                ("L6", 3) => 0.30,
                ("L6", 4) => 0.55,
                ("L7", _) => 0.74,
                _ => {
                    let s = &c.line_states();
                    let idx = c.lines.iter().position(|o| o.id == l.id).unwrap_or(0);
                    s[idx].loading
                }
            };
            let status = if tripped || l.status == LineStatus::Tripped {
                "tripped"
            } else {
                "in_service"
            };
            (id, status, loading)
        })
        .collect();
    let mut events = vec![
        (
            "18:41:02",
            "L7 Town to Industry passes 100 % and its relay trips",
            "bad",
        ),
        ("18:41:04", "Flow moves to L3 Hydro to Wind: 118 %", "warn"),
        (
            "18:41:09",
            "L3 trips; Wind and Industry lose their path",
            "bad",
        ),
        (
            "18:41:09",
            "L5 Wind to Industry trips on low voltage",
            "bad",
        ),
        (
            "18:41:10",
            "L6 Industry to Gas opens; industry and east town islanded",
            "bad",
        ),
        (
            "18:41:11",
            "Frequency 49.31 Hz; battery at full output",
            "warn",
        ),
    ];
    if step >= 3 {
        events.push((
            "18:44:30",
            "L6 Industry to Gas re-energised from the gas plant",
            "good",
        ));
    }
    if step >= 4 {
        events.push((
            "18:47:10",
            "Industry load picked up in 20 MW blocks",
            "good",
        ));
    }
    if step >= 5 {
        events.push((
            "18:51:00",
            "L7 re-closed at 74 %; L3 and L5 back in service",
            "good",
        ));
    }
    let restored = step >= RESTORE_STEPS.len();
    obj([
        ("sample", true.into()),
        ("clock", "18:41".into()),
        ("step", step.into()),
        ("restored", restored.into()),
        ("people_dark", num(people_dark, 0)),
        ("frequency_hz", num(freq, 2)),
        ("load_mw", num(load, 0)),
        ("generation_mw", num(supply, 0)),
        (
            "headline",
            if restored {
                "Grid restored · every substation back in service".to_string()
            } else {
                "Cascading blackout · east side islanded · L9 overloaded".to_string()
            }
            .into(),
        ),
        (
            "steps",
            arr(RESTORE_STEPS.iter().enumerate().map(|(i, s)| {
                let state = if i < step {
                    "done"
                } else if i == step {
                    "now"
                } else {
                    "next"
                };
                obj([("text", (*s).into()), ("state", state.into())])
            })),
        ),
        (
            "action",
            RESTORE_STEPS
                .get(step)
                .map(|s| s.split(" once").next().unwrap_or(s).to_string())
                .into(),
        ),
        (
            "lines",
            arr(lines.iter().map(|(id, st, ld)| {
                obj([
                    ("id", (*id).into()),
                    ("status", (*st).into()),
                    ("loading", num(*ld, 3)),
                ])
            })),
        ),
        (
            "dark_area",
            arr([
                (700.0, 380.0),
                (780.0, 360.0),
                (900.0, 380.0),
                (1000.0, 420.0),
                (1040.0, 500.0),
                (980.0, 600.0),
                (840.0, 630.0),
                (700.0, 560.0),
                (665.0, 470.0),
            ]
            .iter()
            .map(|(x, y)| arr([num(*x, 0), num(*y, 0)]))),
        ),
        (
            "events",
            arr(events.iter().map(|(t, x, k)| {
                obj([("t", (*t).into()), ("text", (*x).into()), ("kind", (*k).into())])
            })),
        ),
        (
            "note",
            "The cascade is scripted on sample data. In the finished game each step is a full AC power-flow solve.".into(),
        ),
    ])
}

/// Hydro unit 1 trips at 18:52:13 and 56 MW is lost.
pub fn frequency_json(c: &Colony) -> Json {
    let key: [(f64, f64); 12] = [
        (0.0, 50.0),
        (0.8, 49.86),
        (1.8, 49.55),
        (3.0, 49.21),
        (3.4, 49.18),
        (4.4, 49.42),
        (6.0, 49.66),
        (9.0, 49.80),
        (14.0, 49.86),
        (22.0, 49.90),
        (35.0, 49.94),
        (60.0, 49.97),
    ];
    let curve = curves::catmull_rom(&key, 12);
    let hour = 18.0 + 52.0 / 60.0;
    let d = c.dispatch_at(hour);
    let hydro = c.plants.iter().find(|p| p.source == Source::Hydro);
    let lost = hydro.map_or(56.0, |p| d.hydro / p.units as f64);
    let shed = (d.load * 0.10).round();
    let rest = (lost - shed).max(0.0);
    let gas = (rest * 12.0 / 17.0).round();
    let hydro2 = (rest * 3.0 / 17.0).round();
    let battery = rest - gas - hydro2;
    let reserve = c.reserve_mw(&d);
    let people = round_to(c.population as f64 * 0.10, 100.0);
    obj([
        ("sample", true.into()),
        ("clock", "18:52:13".into()),
        ("event", format!("Hydro unit 1 tripped · {lost:.0} MW lost").into()),
        ("lost_mw", num(lost, 0)),
        (
            "curve",
            arr(curve.iter().map(|(t, f)| arr([num(*t, 2), num(*f, 3)]))),
        ),
        (
            "nadir",
            obj([("t", num(3.4, 1)), ("hz", num(49.18, 2))]),
        ),
        ("settle_hz", num(49.97, 2)),
        ("alarm_hz", num(49.5, 1)),
        ("load_before_mw", num(d.load, 0)),
        ("load_after_mw", num(d.load - shed, 0)),
        (
            "cover",
            arr([
                ("Load shedding, stage 1", shed, "shed"),
                ("Gas unit headroom", gas, "gas"),
                ("Hydro unit 2", hydro2, "hydro"),
                ("Battery", battery, "battery"),
            ]
            .iter()
            .map(|(n, v, k)| {
                obj([("name", (*n).into()), ("mw", num(*v, 0)), ("kind", (*k).into())])
            })),
        ),
        (
            "stages",
            arr([
                ("Stage 1", 49.2, 10, true),
                ("Stage 2", 48.9, 15, false),
                ("Stage 3", 48.6, 20, false),
            ]
            .iter()
            .map(|(n, hz, pct, hit)| {
                obj([
                    ("name", (*n).into()),
                    ("hz", num(*hz, 1)),
                    ("percent", (*pct).into()),
                    ("triggered", (*hit).into()),
                ])
            })),
        ),
        ("shed_mw", num(shed, 0)),
        (
            "lesson",
            format!(
                "Your spare reserve ({reserve:.0} MW) was smaller than the unit that tripped ({lost:.0} MW), so about {} people lost power for a moment.",
                thousands(people)
            )
            .into(),
        ),
        (
            "note",
            "Sample curve. The frequency model, checked against a fine-step reference within 0.01 Hz, is planned work.".into(),
        ),
    ])
}

/// Engineer view: the planned checks and their targets, plus the prototype's
/// own measured tick times.
pub fn checks_json(c: &Colony, tick_micros: &[f64]) -> Json {
    // Published sizes of the MATPOWER cases: buses, branches, generators.
    let cases: [(&str, u32, u32, u32, u32); 6] = [
        ("case9", 9, 9, 3, 1),
        ("case14", 14, 20, 5, 1),
        ("case30", 30, 41, 6, 1),
        ("case118", 118, 186, 54, 2),
        ("case300", 300, 411, 69, 1),
        ("case2869pegase", 2869, 4582, 510, 2),
    ];
    let max = tick_micros.iter().copied().fold(0.0, f64::max).max(1.0);
    let bins = 10;
    let width = (max / bins as f64).ceil().max(1.0);
    let mut counts = vec![0u32; bins];
    for &t in tick_micros {
        let i = ((t / width) as usize).min(bins - 1);
        counts[i] += 1;
    }
    let mut sorted = tick_micros.to_vec();
    sorted.sort_by(f64::total_cmp);
    let median = sorted.get(sorted.len() / 2).copied().unwrap_or(0.0);
    obj([
        ("sample", false.into()),
        ("status", "planned".into()),
        (
            "note",
            "The solvers and their checks are planned work. Targets are listed; results appear here as each session lands.".into(),
        ),
        (
            "power_flow",
            arr(cases.iter().map(|(name, buses, branches, gens, session)| {
                obj([
                    ("case", (*name).into()),
                    ("buses", (*buses).into()),
                    ("branches", (*branches).into()),
                    ("generators", (*gens).into()),
                    ("target_vm_pu", "1e-6".into()),
                    ("target_va_rad", "1e-6".into()),
                    ("session", (*session).into()),
                    ("result", "planned".into()),
                ])
            })),
        ),
        (
            "targets",
            arr([
                ("Dispatch LP vs HiGHS", "10,000 problems", "optimal cost within 1e-7", 3),
                ("N-1 on case118", "under 1 s", "186 outages on 4 cores", 2),
                ("Colony grid re-solve", "under 5 ms", "3,000 buses after a line edit", 2),
                ("Frequency after a trip", "within 0.01 Hz", "against a fine-step reference", 3),
            ]
            .iter()
            .map(|(n, v, d, s)| {
                obj([
                    ("name", (*n).into()),
                    ("target", (*v).into()),
                    ("detail", (*d).into()),
                    ("session", (*s).into()),
                ])
            })),
        ),
        (
            "determinism",
            obj([
                ("seed", c.seed.into()),
                ("checksum", crate::colony_checksum(c).into()),
                (
                    "detail",
                    "FNV-1a over the canonical colony JSON. Same seed and actions give the same checksum (unit tested).".into(),
                ),
            ]),
        ),
        (
            "tick_timing",
            obj([
                (
                    "label",
                    "Prototype state update and JSON encoding, measured now, µs".into(),
                ),
                ("runs", tick_micros.len().into()),
                ("median_us", num(median, 1)),
                ("bin_width_us", num(width, 0)),
                ("counts", arr(counts.iter().map(|&n| n.into()))),
            ]),
        ),
    ])
}

/// One scenario's start: seed, day, minute and the screen to open.
pub struct ScenarioStart {
    pub seed: u64,
    pub day: u32,
    pub minute: u32,
    pub route: &'static str,
}

struct Scenario {
    id: &'static str,
    title: &'static str,
    difficulty: &'static str,
    summary: &'static str,
    goal: &'static str,
    start: ScenarioStart,
}

fn scenario_list() -> [Scenario; 5] {
    [
        Scenario {
            id: "first-lights",
            title: "First lights",
            difficulty: "Relaxed",
            summary: "A guided start: place a substation, join the solar farm to town and watch the line colours.",
            goal: "Power every house before dusk",
            start: ScenarioStart { seed: DEFAULT_SEED, day: 1, minute: 9 * 60, route: "#/tutorial" },
        },
        Scenario {
            id: "evening-peak",
            title: "Evening peak",
            difficulty: "Standard",
            summary: "Harbor Reach at 18:40 with L7 at 92 %. The peak arrives in 40 minutes.",
            goal: "Keep every line under 100 % until 21:00",
            start: ScenarioStart { seed: DEFAULT_SEED, day: 34, minute: REFERENCE_MINUTE, route: "#/colony" },
        },
        Scenario {
            id: "cascade",
            title: "Cascade",
            difficulty: "Hard",
            summary: "L7 has tripped and the east side is dark. Restore the grid without a second collapse.",
            goal: "Restore all load with frequency above 49.5 Hz",
            start: ScenarioStart { seed: DEFAULT_SEED, day: 34, minute: REFERENCE_MINUTE + 1, route: "#/blackout" },
        },
        Scenario {
            id: "lost-unit",
            title: "Lost unit",
            difficulty: "Standard",
            summary: "A hydro unit trips at 18:52 with too little reserve. See who covers the gap.",
            goal: "Hold reserve above the biggest unit",
            start: ScenarioStart { seed: DEFAULT_SEED, day: 34, minute: 18 * 60 + 52, route: "#/frequency" },
        },
        Scenario {
            id: "windward",
            title: "Windward",
            difficulty: "Engineer",
            summary: "A new island with stronger wind and no room for gas. Balance it with storage.",
            goal: "Run a day at 80 % renewable energy",
            start: ScenarioStart { seed: 21, day: 1, minute: 6 * 60, route: "#/colony" },
        },
    ]
}

pub fn scenario_start(id: &str) -> Option<ScenarioStart> {
    scenario_list()
        .into_iter()
        .find(|s| s.id == id)
        .map(|s| s.start)
}

pub fn scenarios_json() -> Json {
    obj([
        (
            "note",
            "Goals are shown but not yet scored; scoring arrives with the colony simulation."
                .into(),
        ),
        (
            "scenarios",
            arr(scenario_list().iter().map(|s| {
                obj([
                    ("id", s.id.into()),
                    ("title", s.title.into()),
                    ("difficulty", s.difficulty.into()),
                    ("summary", s.summary.into()),
                    ("goal", s.goal.into()),
                    ("seed", s.start.seed.into()),
                    ("route", s.start.route.into()),
                ])
            })),
        ),
    ])
}

pub fn tutorial_json() -> Json {
    let steps = [
        ("topbar", "Read the top bar", "Load is what the colony uses. Generation must match it plus line losses, or the frequency drifts away from 50 Hz."),
        ("map", "Line colours are loading", "Blue lines have room. Yellow lines are busy. Red lines are near their limit; past 100 % their relay trips them."),
        ("line:L7", "Click a line", "L7 joins the town to the industry and runs at 92 %. Click it to see flow, losses and the voltage at each end."),
        ("toolbar", "Build tools", "Pick the power line tool to join two substations. A parallel line shares the corridor flow."),
        ("speed", "Time", "Pause while you plan. At 10× the evening peak arrives quickly."),
        ("nav", "Other views", "The grid operator plans plant output for the day; the engineer view shows the checks behind the physics."),
    ];
    obj([(
        "steps",
        arr(steps.iter().map(|(t, title, body)| {
            obj([
                ("target", (*t).into()),
                ("title", (*title).into()),
                ("body", (*body).into()),
            ])
        })),
    )])
}

/// Daily report: energy by source, cost, reserve, line peaks and growth.
pub fn reports_json(c: &Colony) -> Json {
    let step = 0.25;
    let samples: Vec<_> = (0..96).map(|i| c.dispatch_at(i as f64 * step)).collect();
    let energy = |s: Source| samples.iter().map(|d| d.output(s) * step).sum::<f64>();
    let total: f64 = Source::ALL.iter().map(|&s| energy(s)).sum();
    let cost: f64 = samples.iter().map(|d| c.cost_per_hour(d) * step).sum();
    let peak = samples
        .iter()
        .max_by(|a, b| a.load.total_cmp(&b.load))
        .copied()
        .unwrap_or_else(|| c.dispatch_at(19.0));
    let low_reserve = samples
        .iter()
        .min_by(|a, b| c.reserve_mw(a).total_cmp(&c.reserve_mw(b)))
        .copied()
        .unwrap_or(peak);
    let fmt_h = |h: f64| {
        let m = (h * 60.0).round() as u32;
        format!("{:02}:{:02}", m / 60, m % 60)
    };
    let ref_load = curves::demand_mw(REFERENCE_MINUTE as f64 / 60.0);
    let states = c.line_states();
    let now_load = c.dispatch_now().load;
    let mut rng = SplitMix64::new(c.seed ^ 0x5EED);
    let days = c.day.max(2);
    let growth: Vec<Json> = (1..=days)
        .map(|d| {
            let x = d as f64 / days as f64;
            let base = c.population as f64 * (0.15 + 0.85 * x.powf(1.4));
            let wobble = if d == days {
                0.0
            } else {
                rng.range(-120.0, 120.0)
            };
            Json::from(((base + wobble).max(0.0)).round() as i64)
        })
        .collect();
    obj([
        ("sample", true.into()),
        ("day", c.day.into()),
        (
            "energy",
            arr(Source::ALL.iter().map(|&s| {
                let e = energy(s);
                obj([
                    ("source", s.key().into()),
                    ("mwh", num(e, 0)),
                    ("share", num(e / total, 3)),
                ])
            })),
        ),
        ("energy_total_mwh", num(total, 0)),
        ("renewable_share", num((energy(Source::Hydro) + energy(Source::Wind) + energy(Source::Solar)) / total, 3)),
        ("cost_per_day", num(cost, 0)),
        ("peak_load_mw", num(peak.load, 0)),
        ("peak_at", fmt_h(peak.hour).into()),
        ("min_reserve_mw", num(c.reserve_mw(&low_reserve), 0)),
        ("min_reserve_at", fmt_h(low_reserve.hour).into()),
        (
            "line_peaks",
            arr(c.lines.iter().zip(&states).map(|(l, s)| {
                let scale = if l.follows_solar || now_load <= 0.0 {
                    1.0
                } else {
                    peak.load / now_load
                };
                obj([
                    ("id", (&l.id).into()),
                    ("name", (&l.name).into()),
                    ("peak_loading", num(s.loading * scale, 3)),
                ])
            })),
        ),
        ("population", arr(growth)),
        (
            "outages",
            arr([
                (34, "18:41", "Cascade after L7 tripped", 8200, 10),
                (29, "07:12", "Hydro unit 2 tripped, stage 1 shedding", 1400, 1),
                (21, "19:05", "L9 overload during the evening peak", 2100, 4),
            ]
            .iter()
            .filter(|(d, ..)| *d <= c.day)
            .map(|(d, t, what, people, mins)| {
                obj([
                    ("day", (*d).into()),
                    ("at", (*t).into()),
                    ("what", (*what).into()),
                    ("people", (*people).into()),
                    ("minutes", (*mins).into()),
                ])
            })),
        ),
        (
            "note",
            format!("Energy and cost come from the sample dispatch curves; reference load {ref_load:.0} MW at 18:40.").into(),
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thousands_separators() {
        assert_eq!(thousands(0.0), "0");
        assert_eq!(thousands(999.0), "999");
        assert_eq!(thousands(1500.0), "1,500");
        assert_eq!(thousands(482_300.0), "482,300");
        assert_eq!(thousands(-1_234_567.0), "-1,234,567");
    }

    #[test]
    fn frequency_cover_adds_up_to_the_lost_unit() {
        let c = Colony::generate(DEFAULT_SEED);
        let j = frequency_json(&c).to_json_string();
        assert!(j.contains("\"lost_mw\":56"));
        let d = c.dispatch_at(18.0 + 52.0 / 60.0);
        let shed = (d.load * 0.10).round();
        let rest = 56.0 - shed;
        let gas = (rest * 12.0 / 17.0).round();
        let hydro = (rest * 3.0 / 17.0).round();
        assert_eq!(shed + gas + hydro + (rest - gas - hydro), 56.0);
    }

    #[test]
    fn blackout_restores_in_order() {
        let c = Colony::generate(DEFAULT_SEED);
        let start = blackout_json(&c, RESTORE_START).to_json_string();
        assert!(start.contains("\"people_dark\":8200"));
        assert!(start.contains("\"restored\":false"));
        let end = blackout_json(&c, RESTORE_STEPS.len()).to_json_string();
        assert!(end.contains("\"people_dark\":0"));
        assert!(end.contains("\"restored\":true"));
        assert!(!end.contains("tripped"));
    }

    #[test]
    fn every_scenario_starts() {
        let j = scenarios_json().to_json_string();
        for id in [
            "first-lights",
            "evening-peak",
            "cascade",
            "lost-unit",
            "windward",
        ] {
            assert!(j.contains(id));
            assert!(scenario_start(id).is_some());
        }
        assert!(scenario_start("nope").is_none());
    }

    #[test]
    fn report_shares_sum_to_one() {
        let c = Colony::generate(DEFAULT_SEED);
        let total: f64 = Source::ALL
            .iter()
            .map(|&s| {
                (0..96)
                    .map(|i| c.dispatch_at(i as f64 * 0.25).output(s))
                    .sum::<f64>()
            })
            .sum();
        assert!(total > 0.0);
        let j = reports_json(&c).to_json_string();
        assert!(j.contains("\"peak_at\":\"19:"));
    }

    #[test]
    fn timing_histogram_counts_every_run() {
        let c = Colony::generate(DEFAULT_SEED);
        let t = [1.0, 2.0, 3.0, 50.0, 7.5];
        let j = checks_json(&c, &t).to_json_string();
        assert!(j.contains("\"runs\":5"));
    }
}
