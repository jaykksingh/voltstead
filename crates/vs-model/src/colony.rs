//! Colony and grid state, and the deterministic sample colony generator.
//!
//! The grid numbers here are sample values: line flows are scaled from a fixed
//! reference flow pattern by the current load. The AC power-flow solver that
//! will replace them is planned work (see docs/ROADMAP.md).

use crate::curves;
use crate::json::{arr, num, obj, Json};
use crate::rng::SplitMix64;

/// Seed of the default colony, Harbor Reach.
pub const DEFAULT_SEED: u64 = 7;
/// Map size in world units; the client scales it to the window.
pub const WORLD_W: f64 = 1280.0;
pub const WORLD_H: f64 = 720.0;
/// Island ellipse: everything built sits inside it.
const ISLAND_CX: f64 = 655.0;
const ISLAND_CY: f64 = 365.0;
const ISLAND_RX: f64 = 520.0;
const ISLAND_RY: f64 = 285.0;
/// Map units per kilometre.
pub const UNITS_PER_KM: f64 = 20.0;
/// Construction cost per kilometre for a 128 MW line.
pub const LINE_COST_PER_KM: f64 = 1300.0;
/// Reference time of the fixed flow pattern: day 34, 18:40.
pub const REFERENCE_MINUTE: u32 = 18 * 60 + 40;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    pub fn dist(self, o: Point) -> f64 {
        ((self.x - o.x).powi(2) + (self.y - o.y).powi(2)).sqrt()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Hydro,
    Wind,
    Solar,
    Battery,
    Gas,
}

impl Source {
    /// Listing and stacking order from the design spec.
    pub const ALL: [Source; 5] = [
        Source::Hydro,
        Source::Solar,
        Source::Wind,
        Source::Gas,
        Source::Battery,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Source::Hydro => "hydro",
            Source::Wind => "wind",
            Source::Solar => "solar",
            Source::Battery => "battery",
            Source::Gas => "gas",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Substation {
    pub id: String,
    pub name: String,
    pub pos: Point,
    /// Share of the colony load drawn at this substation.
    pub load_share: f64,
    /// Sample voltage at the reference time, per unit.
    pub voltage_pu: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Plant {
    pub id: String,
    pub name: String,
    pub source: Source,
    pub substation: String,
    pub capacity_mw: f64,
    pub units: u32,
    pub cost_per_mwh: f64,
    pub label_at: Point,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineStatus {
    InService,
    Tripped,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub id: String,
    pub name: String,
    pub from: String,
    pub to: String,
    pub capacity_mw: f64,
    /// Flow at the reference time, in MW, from `from` to `to`.
    pub reference_flow_mw: f64,
    /// Flow follows solar output instead of the colony load.
    pub follows_solar: bool,
    pub status: LineStatus,
    /// Built by the player in this session.
    pub player_built: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuildingKind {
    House,
    Factory,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Building {
    pub kind: BuildingKind,
    pub pos: Point,
}

/// Weather and demand parameters drawn from the seed.
#[derive(Clone, Debug, PartialEq)]
pub struct Climate {
    pub wind_mean_mw: f64,
    pub wind_swing_mw: f64,
    pub wind_period_h: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Colony {
    pub seed: u64,
    pub name: String,
    pub day: u32,
    /// Minute of the day, 0..1440.
    pub minute: u32,
    pub credits: i64,
    pub population: u32,
    pub climate: Climate,
    pub island: Vec<Point>,
    pub hills: Vec<(Point, f64, f64)>,
    pub river: Vec<Point>,
    pub turbines: Vec<Point>,
    pub solar_origin: Point,
    pub substations: Vec<Substation>,
    pub plants: Vec<Plant>,
    pub lines: Vec<Line>,
    pub buildings: Vec<Building>,
    /// Load added (or removed, when negative) by the player's buildings, in
    /// MW, on top of the daily demand curve.
    pub extra_load_mw: f64,
}

/// Plant outputs at one moment, in MW.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Dispatch {
    pub hour: f64,
    pub load: f64,
    pub losses: f64,
    pub hydro: f64,
    pub wind: f64,
    pub solar: f64,
    pub battery: f64,
    pub gas: f64,
}

impl Dispatch {
    pub fn output(&self, s: Source) -> f64 {
        match s {
            Source::Hydro => self.hydro,
            Source::Wind => self.wind,
            Source::Solar => self.solar,
            Source::Battery => self.battery,
            Source::Gas => self.gas,
        }
    }

    pub fn generation(&self) -> f64 {
        self.hydro + self.wind + self.solar + self.battery + self.gas
    }
}

/// A line's state at the current time.
#[derive(Clone, Debug, PartialEq)]
pub struct LineState {
    pub flow_mw: f64,
    pub loading: f64,
    pub losses_mw: f64,
    pub length_km: f64,
}

const NAME_START: [&str; 8] = [
    "Harbor", "Cinder", "Gull", "Amber", "Kestrel", "Salt", "Morrow", "Brine",
];
const NAME_END: [&str; 8] = [
    "Reach", "Cove", "Point", "Hollow", "Landing", "Bay", "Haven", "Shore",
];

fn hours(minute: u32) -> f64 {
    minute as f64 / 60.0
}

impl Colony {
    /// Builds the sample colony for a seed. The grid layout is the same for
    /// every seed; the island outline, hills, river, buildings, wind and name
    /// come from the seed.
    pub fn generate(seed: u64) -> Colony {
        let mut rng = SplitMix64::new(seed);

        // Island outline: an ellipse pushed outward by up to 10 % with three
        // smooth harmonics, so every building inside the ellipse stays on land.
        let phases: Vec<f64> = (0..3)
            .map(|_| rng.range(0.0, std::f64::consts::TAU))
            .collect();
        let amps: Vec<f64> = (0..3).map(|_| rng.range(0.4, 1.0)).collect();
        let amp_sum: f64 = amps.iter().sum();
        let n = 72;
        let island = (0..n)
            .map(|i| {
                let t = i as f64 / n as f64 * std::f64::consts::TAU;
                let wave = amps[0] * (2.0 * t + phases[0]).sin()
                    + amps[1] * (3.0 * t + phases[1]).sin()
                    + amps[2] * (5.0 * t + phases[2]).sin();
                let f = 1.0 + 0.10 * (0.5 + wave / (2.0 * amp_sum));
                Point {
                    x: ISLAND_CX + ISLAND_RX * f * t.cos(),
                    y: ISLAND_CY + ISLAND_RY * f * t.sin(),
                }
            })
            .collect();

        let hills = vec![
            (
                Point {
                    x: 420.0 + rng.range(-20.0, 20.0),
                    y: 170.0 + rng.range(-8.0, 8.0),
                },
                rng.range(95.0, 120.0),
                rng.range(38.0, 50.0),
            ),
            (
                Point {
                    x: 770.0 + rng.range(-20.0, 20.0),
                    y: 150.0 + rng.range(-8.0, 8.0),
                },
                rng.range(75.0, 100.0),
                rng.range(32.0, 42.0),
            ),
        ];

        // River from the hills through the dam to the south coast.
        let river_base = [
            (640.0, 110.0),
            (632.0, 184.0),
            (625.0, 240.0),
            (648.0, 300.0),
            (680.0, 370.0),
            (668.0, 470.0),
            (700.0, 560.0),
            (712.0, 645.0),
        ];
        let river = river_base
            .iter()
            .enumerate()
            .map(|(i, &(x, y))| {
                // Keep the dam (second point) where the hydro plant is.
                let j = if i == 1 { 0.0 } else { rng.range(-10.0, 10.0) };
                Point { x: x + j, y }
            })
            .collect();

        let turbine_count = 4 + rng.below(3) as usize;
        let turbine_slots = [
            (950.0, 230.0),
            (1000.0, 260.0),
            (1050.0, 235.0),
            (990.0, 300.0),
            (1045.0, 296.0),
            (940.0, 285.0),
        ];
        let turbines = turbine_slots[..turbine_count]
            .iter()
            .map(|&(x, y)| Point {
                x: x + rng.range(-5.0, 5.0),
                y: y + rng.range(-5.0, 5.0),
            })
            .collect();

        let population = if seed == DEFAULT_SEED {
            14_600
        } else {
            12_000 + 100 * rng.below(40) as u32
        };
        let houses = (population / 320) as usize;
        let mut buildings = Vec::with_capacity(houses + 4);
        for i in 0..houses {
            buildings.push(Building {
                kind: BuildingKind::House,
                pos: Point {
                    x: 440.0 + (i % 9) as f64 * 26.0 + rng.range(-4.0, 4.0),
                    y: 360.0 + (i / 9) as f64 * 24.0 + rng.range(-3.0, 3.0),
                },
            });
        }
        for &(x, y) in &[
            (780.0, 450.0),
            (830.0, 470.0),
            (790.0, 500.0),
            (850.0, 515.0),
        ] {
            buildings.push(Building {
                kind: BuildingKind::Factory,
                pos: Point { x, y },
            });
        }

        let climate = if seed == DEFAULT_SEED {
            Climate {
                // Chosen so that spare reserve at 18:40 is 27 MW.
                wind_mean_mw: 72.0,
                wind_swing_mw: 16.0,
                wind_period_h: 3.2,
            }
        } else {
            Climate {
                wind_mean_mw: rng.range(55.0, 72.0),
                wind_swing_mw: rng.range(10.0, 18.0),
                wind_period_h: rng.range(2.6, 4.0),
            }
        };

        let name = if seed == DEFAULT_SEED {
            "Harbor Reach".to_string()
        } else {
            format!(
                "{} {}",
                NAME_START[rng.below(8) as usize],
                NAME_END[rng.below(8) as usize]
            )
        };

        let sub = |id: &str, name: &str, x: f64, y: f64, share: f64, v: f64| Substation {
            id: id.into(),
            name: name.into(),
            pos: Point { x, y },
            load_share: share,
            voltage_pu: v,
        };
        let substations = vec![
            sub("S1", "Hydro", 650.0, 200.0, 0.02, 1.02),
            sub("S2", "Solar", 330.0, 300.0, 0.03, 1.00),
            sub("S3", "Wind", 990.0, 330.0, 0.02, 1.01),
            sub("S4", "Town", 560.0, 330.0, 0.48, 0.97),
            sub("S5", "Industry", 820.0, 430.0, 0.40, 0.95),
            sub("S6", "Gas", 900.0, 540.0, 0.01, 1.02),
            sub("S7", "Battery", 430.0, 500.0, 0.04, 0.99),
        ];

        let plant = |id: &str,
                     name: &str,
                     source: Source,
                     s: &str,
                     cap: f64,
                     units: u32,
                     cost: f64,
                     lx: f64,
                     ly: f64| Plant {
            id: id.into(),
            name: name.into(),
            source,
            substation: s.into(),
            capacity_mw: cap,
            units,
            cost_per_mwh: cost,
            label_at: Point { x: lx, y: ly },
        };
        let plants = vec![
            plant(
                "P1",
                "Solar farm",
                Source::Solar,
                "S2",
                60.0,
                1,
                0.0,
                300.0,
                232.0,
            ),
            plant("P2", "Wind", Source::Wind, "S3", 90.0, 1, 0.0, 930.0, 214.0),
            plant(
                "P3",
                "Hydro",
                Source::Hydro,
                "S1",
                120.0,
                2,
                4.0,
                672.0,
                176.0,
            ),
            plant(
                "P4",
                "Battery",
                Source::Battery,
                "S7",
                40.0,
                1,
                9.0,
                372.0,
                556.0,
            ),
            plant("P5", "Gas", Source::Gas, "S6", 200.0, 2, 62.0, 890.0, 612.0),
        ];

        let line =
            |id: &str, name: &str, a: &str, b: &str, cap: f64, flow: f64, solar: bool| Line {
                id: id.into(),
                name: name.into(),
                from: a.into(),
                to: b.into(),
                capacity_mw: cap,
                reference_flow_mw: flow,
                follows_solar: solar,
                status: LineStatus::InService,
                player_built: false,
            };
        let lines = vec![
            line("L1", "Hydro to Town", "S1", "S4", 160.0, 74.0, false),
            line("L2", "Solar to Town", "S2", "S4", 80.0, 0.75, true),
            line("L3", "Hydro to Wind", "S1", "S3", 100.0, 38.0, false),
            line("L4", "Gas to Battery", "S6", "S7", 100.0, 46.0, false),
            line("L5", "Wind to Industry", "S3", "S5", 100.0, 72.0, false),
            line("L6", "Industry to Gas", "S5", "S6", 200.0, 104.0, false),
            line("L7", "Town to Industry", "S4", "S5", 128.0, 118.0, false),
            line("L8", "Solar to Battery", "S2", "S7", 80.0, 0.25, true),
            line("L9", "Town to Battery", "S4", "S7", 100.0, 40.0, false),
        ];

        Colony {
            seed,
            name,
            day: 34,
            minute: REFERENCE_MINUTE,
            credits: 482_300,
            population,
            climate,
            island,
            hills,
            river,
            turbines,
            solar_origin: Point { x: 250.0, y: 240.0 },
            substations,
            plants,
            lines,
            buildings,
            extra_load_mw: 0.0,
        }
    }

    pub fn hour(&self) -> f64 {
        hours(self.minute)
    }

    pub fn clock(&self) -> String {
        format!("{:02}:{:02}", self.minute / 60, self.minute % 60)
    }

    pub fn substation(&self, id: &str) -> Option<&Substation> {
        self.substations.iter().find(|s| s.id == id)
    }

    pub fn line(&self, id: &str) -> Option<&Line> {
        self.lines.iter().find(|l| l.id == id)
    }

    /// Advances the clock by `minutes`, rolling over into the next day.
    pub fn advance(&mut self, minutes: u32) {
        let total = self.minute as u64 + minutes as u64;
        self.day += (total / 1440) as u32;
        self.minute = (total % 1440) as u32;
    }

    /// Plant outputs at a given hour of the day: renewables first, the
    /// battery in the evening peak, and gas covering the rest plus losses.
    pub fn dispatch_at(&self, hour: f64) -> Dispatch {
        let load = (curves::demand_mw(hour) + self.extra_load_mw).max(0.0);
        let losses = load * 0.015;
        let hydro = 112.0;
        let c = &self.climate;
        let wind = (c.wind_mean_mw + c.wind_swing_mw * (hour / c.wind_period_h).sin()).max(0.0);
        let solar = curves::solar_mw(hour);
        let battery = curves::battery_mw(hour);
        let gas = (load + losses - hydro - wind - solar - battery).clamp(0.0, 200.0);
        Dispatch {
            hour,
            load,
            losses,
            hydro,
            wind,
            solar,
            battery,
            gas,
        }
    }

    pub fn dispatch_now(&self) -> Dispatch {
        self.dispatch_at(self.hour())
    }

    /// Spare capacity that could respond within seconds, in MW.
    pub fn reserve_mw(&self, d: &Dispatch) -> f64 {
        self.plants
            .iter()
            .filter(|p| matches!(p.source, Source::Hydro | Source::Gas | Source::Battery))
            .map(|p| p.capacity_mw - d.output(p.source))
            .sum()
    }

    pub fn cost_per_hour(&self, d: &Dispatch) -> f64 {
        self.plants
            .iter()
            .map(|p| p.cost_per_mwh * d.output(p.source))
            .sum()
    }

    pub fn line_length_km(&self, l: &Line) -> f64 {
        match (self.substation(&l.from), self.substation(&l.to)) {
            (Some(a), Some(b)) => a.pos.dist(b.pos) / UNITS_PER_KM,
            _ => 0.0,
        }
    }

    /// Sample line states at the current time. Flows scale from the reference
    /// pattern by load (or by solar output); lines in the same corridor share
    /// the corridor flow in proportion to their capacity.
    pub fn line_states(&self) -> Vec<LineState> {
        let d = self.dispatch_now();
        // Player-built load reaches the lines through their reference flows,
        // so only the daily curve scales the pattern.
        let load_ratio =
            curves::demand_mw(self.hour()) / curves::demand_mw(hours(REFERENCE_MINUTE));
        let pair = |l: &Line| {
            if l.from < l.to {
                (l.from.clone(), l.to.clone())
            } else {
                (l.to.clone(), l.from.clone())
            }
        };
        self.lines
            .iter()
            .map(|l| {
                let length_km = self.line_length_km(l);
                if l.status == LineStatus::Tripped {
                    return LineState {
                        flow_mw: 0.0,
                        loading: 0.0,
                        losses_mw: 0.0,
                        length_km,
                    };
                }
                let key = pair(l);
                let corridor: Vec<&Line> = self
                    .lines
                    .iter()
                    .filter(|o| o.status == LineStatus::InService && pair(o) == key)
                    .collect();
                let corridor_flow: f64 = corridor
                    .iter()
                    .map(|o| {
                        if o.follows_solar {
                            o.reference_flow_mw * d.solar
                        } else {
                            o.reference_flow_mw * load_ratio
                        }
                    })
                    .sum();
                let corridor_cap: f64 = corridor.iter().map(|o| o.capacity_mw).sum();
                let flow = corridor_flow * l.capacity_mw / corridor_cap;
                LineState {
                    flow_mw: flow,
                    loading: flow / l.capacity_mw,
                    losses_mw: 6.19e-7 * length_km * UNITS_PER_KM * flow * flow,
                    length_km,
                }
            })
            .collect()
    }

    /// Cost of a new line between two substations.
    pub fn line_quote(&self, from: &str, to: &str, capacity_mw: f64) -> Result<Quote, String> {
        let a = self
            .substation(from)
            .ok_or_else(|| format!("unknown substation {from}"))?;
        let b = self
            .substation(to)
            .ok_or_else(|| format!("unknown substation {to}"))?;
        if a.id == b.id {
            return Err("a line needs two different substations".into());
        }
        // 33 kV, 66 kV and 132 kV lines.
        if !(capacity_mw == 64.0 || capacity_mw == 128.0 || capacity_mw == 256.0) {
            return Err("capacity must be 64, 128 or 256 MW".into());
        }
        let km = a.pos.dist(b.pos) / UNITS_PER_KM;
        let cost = (km * LINE_COST_PER_KM * capacity_mw / 128.0).round() as i64;
        let parallel = self
            .lines
            .iter()
            .any(|l| (l.from == a.id && l.to == b.id) || (l.from == b.id && l.to == a.id));
        Ok(Quote {
            from: a.id.clone(),
            to: b.id.clone(),
            name: format!("{} to {}", a.name, b.name),
            length_km: km,
            capacity_mw,
            cost,
            parallel,
            affordable: cost <= self.credits,
        })
    }

    /// Builds a line if the colony can afford it.
    pub fn build_line(&mut self, from: &str, to: &str, capacity_mw: f64) -> Result<String, String> {
        let q = self.line_quote(from, to, capacity_mw)?;
        if !q.affordable {
            return Err(format!("not enough credits: the line costs {}", q.cost));
        }
        let next = self
            .lines
            .iter()
            .filter_map(|l| l.id.strip_prefix('L')?.parse::<u32>().ok())
            .max()
            .unwrap_or(0)
            + 1;
        let id = format!("L{next}");
        self.credits -= q.cost;
        self.lines.push(Line {
            id: id.clone(),
            name: q.name,
            from: q.from,
            to: q.to,
            capacity_mw,
            reference_flow_mw: 0.0,
            follows_solar: false,
            status: LineStatus::InService,
            player_built: true,
        });
        Ok(id)
    }

    /// Raises a line's limit by half, for 800 credits per kilometre.
    pub fn upgrade_line(&mut self, id: &str) -> Result<i64, String> {
        let idx = self
            .lines
            .iter()
            .position(|l| l.id == id)
            .ok_or_else(|| format!("unknown line {id}"))?;
        let km = self.line_length_km(&self.lines[idx]);
        let cost = (km * 800.0).round() as i64;
        if cost > self.credits {
            return Err(format!("not enough credits: the upgrade costs {cost}"));
        }
        self.credits -= cost;
        self.lines[idx].capacity_mw = (self.lines[idx].capacity_mw * 1.5).round();
        Ok(cost)
    }

    /// The full map and grid state for the client.
    pub fn to_json(&self) -> Json {
        let d = self.dispatch_now();
        let states = self.line_states();
        let pt = |p: &Point| arr([num(p.x, 1), num(p.y, 1)]);
        let dark = states.iter().filter(|s| s.loading > 0.85).count();
        obj([
            ("sample", true.into()),
            ("seed", self.seed.into()),
            ("name", (&self.name).into()),
            ("day", self.day.into()),
            ("minute", self.minute.into()),
            ("clock", self.clock().into()),
            ("credits", self.credits.into()),
            ("population", self.population.into()),
            ("extra_load_mw", num(self.extra_load_mw, 2)),
            (
                "totals",
                obj([
                    ("load_mw", num(d.load, 1)),
                    ("generation_mw", num(d.generation(), 1)),
                    ("losses_mw", num(d.losses, 1)),
                    ("frequency_hz", num(50.0, 2)),
                    ("reserve_mw", num(self.reserve_mw(&d), 1)),
                    ("cost_per_hour", num(self.cost_per_hour(&d), 0)),
                    ("lines_over_85", dark.into()),
                ]),
            ),
            (
                "world",
                obj([("w", num(WORLD_W, 0)), ("h", num(WORLD_H, 0))]),
            ),
            ("island", arr(self.island.iter().map(pt))),
            (
                "hills",
                arr(self.hills.iter().map(|(c, rx, ry)| {
                    obj([
                        ("x", num(c.x, 1)),
                        ("y", num(c.y, 1)),
                        ("rx", num(*rx, 1)),
                        ("ry", num(*ry, 1)),
                    ])
                })),
            ),
            ("river", arr(self.river.iter().map(pt))),
            ("turbines", arr(self.turbines.iter().map(pt))),
            ("solar_origin", pt(&self.solar_origin)),
            (
                "buildings",
                arr(self.buildings.iter().map(|b| {
                    obj([
                        (
                            "kind",
                            match b.kind {
                                BuildingKind::House => "house",
                                BuildingKind::Factory => "factory",
                            }
                            .into(),
                        ),
                        ("x", num(b.pos.x, 1)),
                        ("y", num(b.pos.y, 1)),
                    ])
                })),
            ),
            (
                "substations",
                arr(self.substations.iter().map(|s| {
                    let lines: Vec<Json> = self
                        .lines
                        .iter()
                        .filter(|l| l.from == s.id || l.to == s.id)
                        .map(|l| Json::from(&l.id))
                        .collect();
                    let plants: Vec<Json> = self
                        .plants
                        .iter()
                        .filter(|p| p.substation == s.id)
                        .map(|p| Json::from(&p.id))
                        .collect();
                    obj([
                        ("id", (&s.id).into()),
                        ("name", (&s.name).into()),
                        ("x", num(s.pos.x, 1)),
                        ("y", num(s.pos.y, 1)),
                        ("load_mw", num(d.load * s.load_share, 1)),
                        ("voltage_pu", num(s.voltage_pu, 2)),
                        ("lines", Json::Arr(lines)),
                        ("plants", Json::Arr(plants)),
                    ])
                })),
            ),
            (
                "plants",
                arr(self.plants.iter().map(|p| {
                    obj([
                        ("id", (&p.id).into()),
                        ("name", (&p.name).into()),
                        ("source", p.source.key().into()),
                        ("substation", (&p.substation).into()),
                        ("capacity_mw", num(p.capacity_mw, 0)),
                        ("units", p.units.into()),
                        ("output_mw", num(d.output(p.source), 1)),
                        ("cost_per_mwh", num(p.cost_per_mwh, 0)),
                        ("label_x", num(p.label_at.x, 0)),
                        ("label_y", num(p.label_at.y, 0)),
                    ])
                })),
            ),
            (
                "lines",
                arr(self.lines.iter().zip(&states).map(|(l, s)| {
                    obj([
                        ("id", (&l.id).into()),
                        ("name", (&l.name).into()),
                        ("from", (&l.from).into()),
                        ("to", (&l.to).into()),
                        ("capacity_mw", num(l.capacity_mw, 0)),
                        ("flow_mw", num(s.flow_mw, 1)),
                        ("loading", num(s.loading, 3)),
                        ("losses_mw", num(s.losses_mw, 2)),
                        ("length_km", num(s.length_km, 1)),
                        (
                            "status",
                            match l.status {
                                LineStatus::InService => "in_service",
                                LineStatus::Tripped => "tripped",
                            }
                            .into(),
                        ),
                        ("player_built", l.player_built.into()),
                        (
                            "upgrade_cost",
                            ((s.length_km * 800.0).round() as i64).into(),
                        ),
                    ])
                })),
            ),
        ])
    }
}

/// The price and shape of a planned line.
#[derive(Clone, Debug, PartialEq)]
pub struct Quote {
    pub from: String,
    pub to: String,
    pub name: String,
    pub length_km: f64,
    pub capacity_mw: f64,
    pub cost: i64,
    pub parallel: bool,
    pub affordable: bool,
}

impl Quote {
    pub fn to_json(&self) -> Json {
        obj([
            ("from", (&self.from).into()),
            ("to", (&self.to).into()),
            ("name", (&self.name).into()),
            ("length_km", num(self.length_km, 1)),
            ("capacity_mw", num(self.capacity_mw, 0)),
            ("cost", self.cost.into()),
            ("parallel", self.parallel.into()),
            ("affordable", self.affordable.into()),
            (
                "flow_note",
                if self.parallel {
                    "Shares the corridor flow with the existing line in proportion to capacity."
                } else {
                    "Flow on a new corridor is shown as zero until the power-flow solver lands."
                }
                .into(),
            ),
        ])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reference_story_numbers() {
        let c = Colony::generate(DEFAULT_SEED);
        assert_eq!(c.name, "Harbor Reach");
        assert_eq!(c.clock(), "18:40");
        let d = c.dispatch_now();
        assert_eq!(d.load.round(), 392.0);
        assert_eq!(d.generation().round(), 398.0);
        assert_eq!(c.reserve_mw(&d).round(), 27.0);
        assert_eq!(c.credits, 482_300);
        let l7 = c.line_states()[6].clone();
        assert_eq!((l7.loading * 100.0).round(), 92.0);
        assert_eq!(l7.flow_mw.round(), 118.0);
    }

    #[test]
    fn buildings_are_on_the_island_ellipse() {
        for seed in [1, 7, 99, 12345] {
            let c = Colony::generate(seed);
            for b in &c.buildings {
                let e = ((b.pos.x - ISLAND_CX) / ISLAND_RX).powi(2)
                    + ((b.pos.y - ISLAND_CY) / ISLAND_RY).powi(2);
                assert!(e < 1.0, "seed {seed} building off the island");
            }
        }
    }

    #[test]
    fn parallel_line_halves_the_corridor() {
        let mut c = Colony::generate(DEFAULT_SEED);
        let id = c.build_line("S4", "S5", 128.0).unwrap();
        assert_eq!(id, "L10");
        let s = c.line_states();
        assert!((s[6].flow_mw - s[9].flow_mw).abs() < 1e-9);
        assert_eq!((s[6].loading * 100.0).round(), 46.0);
        assert_eq!(c.credits, 482_300 - 18_107);
    }

    #[test]
    fn quotes_reject_bad_input() {
        let c = Colony::generate(DEFAULT_SEED);
        assert!(c.line_quote("S4", "S4", 128.0).is_err());
        assert!(c.line_quote("S4", "S99", 128.0).is_err());
        assert!(c.line_quote("S4", "S5", 100.0).is_err());
        let small = c.line_quote("S4", "S5", 64.0).unwrap();
        let big = c.line_quote("S4", "S5", 256.0).unwrap();
        assert!((small.cost * 4 - big.cost).abs() <= 2);
    }

    #[test]
    fn clock_rolls_over() {
        let mut c = Colony::generate(DEFAULT_SEED);
        c.advance(6 * 60);
        assert_eq!((c.day, c.clock().as_str()), (35, "00:40"));
    }
}
