//! Weekly colony history for the reports screen: credits, peak demand,
//! generation mix, gas fuel cost and outage minutes per load area.
//!
//! The prototype has no recorded history yet, so the weeks follow a fixed
//! growth profile. Each series is scaled by how this colony compares with the
//! default one (its wind climate, plant costs and population), so another
//! seed gives different but plausible values while the default seed keeps the
//! profile exactly. The last week's peak is always today's peak.

use crate::colony::{Colony, Source, DEFAULT_SEED};
use crate::json::{arr, num, obj, Json};

/// Growth profile for the default colony, weeks 1 to 5 (days 1 to 34).
const CREDITS_IN_K: [f64; 5] = [210.0, 265.0, 318.0, 362.0, 404.0];
const CREDITS_OUT_K: [f64; 5] = [240.0, 251.0, 296.0, 341.0, 377.0];
const PEAK_MW: [f64; 5] = [212.0, 268.0, 315.0, 356.0, 392.0];
const FUEL_K: [f64; 5] = [42.0, 61.0, 86.0, 108.0, 131.0];
/// GWh per week by source, in the spec's chart order.
const MIX_GWH: [(Source, [f64; 5]); 5] = [
    (Source::Hydro, [12.0, 14.0, 16.0, 17.0, 18.0]),
    (Source::Solar, [2.0, 2.0, 2.0, 2.0, 2.0]),
    (Source::Wind, [6.0, 7.0, 8.0, 9.0, 9.0]),
    (Source::Gas, [6.0, 9.0, 13.0, 17.0, 21.0]),
    (Source::Battery, [1.0, 1.0, 1.0, 1.0, 1.0]),
];

/// Load areas: the substations that carry the colony's homes and works.
const AREAS: [(&str, &str); 2] = [("S4", "Town"), ("S5", "Industry")];

/// Loss-of-supply events by area: day, area, people affected, minutes.
/// They are the reports screen's outages split by the area that went dark.
const OUTAGES: [(u32, &str, f64, f64); 4] = [
    (21, "Town", 2_100.0, 4.0),
    (29, "Town", 1_400.0, 1.0),
    (34, "Town", 2_400.0, 10.0),
    (34, "Industry", 5_800.0, 10.0),
];

/// One day sampled every 15 minutes, as the daily report does.
const STEP_H: f64 = 0.25;

struct Day {
    peak_mw: f64,
    cost: f64,
    energy: [f64; 5],
}

fn sample_day(c: &Colony) -> Day {
    let mut day = Day {
        peak_mw: 0.0,
        cost: 0.0,
        energy: [0.0; 5],
    };
    for i in 0..96 {
        let d = c.dispatch_at(f64::from(i) * STEP_H);
        day.peak_mw = day.peak_mw.max(d.load);
        day.cost += c.cost_per_hour(&d) * STEP_H;
        for (k, (s, _)) in MIX_GWH.iter().enumerate() {
            day.energy[k] += d.output(*s) * STEP_H;
        }
    }
    day
}

fn ratio(a: f64, b: f64) -> f64 {
    if b.abs() < 1e-9 {
        1.0
    } else {
        a / b
    }
}

/// Weeks covered by `day`: (label, first day, last day).
fn weeks(day: u32) -> Vec<(String, u32, u32)> {
    let n = day.max(1).div_ceil(7);
    (0..n)
        .map(|w| {
            (
                format!("W{}", w + 1),
                w * 7 + 1,
                ((w + 1) * 7).min(day.max(1)),
            )
        })
        .collect()
}

/// Reads the five-week profile at week `i` of `n`, stretched to fit.
fn profile(p: &[f64; 5], i: usize, n: usize) -> f64 {
    if n <= 1 {
        return p[4];
    }
    let t = i as f64 / (n - 1) as f64 * 4.0;
    let lo = t.floor() as usize;
    let hi = (lo + 1).min(4);
    p[lo] + (p[hi] - p[lo]) * (t - lo as f64)
}

/// Area outage minutes for one week: (average minutes per person, events,
/// longest event in minutes, people affected).
fn area_week(
    area: &str,
    first: u32,
    last: u32,
    people_scale: f64,
    residents: f64,
) -> (f64, u32, f64, f64) {
    let mut person_minutes = 0.0;
    let mut events = 0;
    let mut longest: f64 = 0.0;
    let mut people = 0.0;
    for &(d, a, p, m) in &OUTAGES {
        if a == area && d >= first && d <= last {
            let p = (p * people_scale).round();
            person_minutes += p * m;
            events += 1;
            longest = longest.max(m);
            people += p;
        }
    }
    (
        ratio(person_minutes, residents.max(1.0)),
        events,
        longest,
        people,
    )
}

/// The weekly history for the reports screen.
pub fn weekly_json(c: &Colony) -> Json {
    let reference = Colony::generate(DEFAULT_SEED);
    let today = sample_day(c);
    let base = sample_day(&reference);
    let wk = weeks(c.day);
    let n = wk.len();

    let people_scale = ratio(f64::from(c.population), f64::from(reference.population));
    let income_scale = people_scale;
    let spend_scale = ratio(today.cost, base.cost);
    let gas_k = MIX_GWH
        .iter()
        .position(|(s, _)| *s == Source::Gas)
        .unwrap_or(3);
    let fuel_scale = ratio(today.energy[gas_k], base.energy[gas_k]);

    let series = |p: &[f64; 5], scale: f64, decimals: u8| {
        arr((0..n).map(|i| num(profile(p, i, n) * scale, decimals)))
    };
    // Earlier weeks follow the profile; the last week is today's peak.
    let peaks = arr((0..n).map(|i| {
        let v = if i + 1 == n {
            today.peak_mw
        } else {
            profile(&PEAK_MW, i, n) / PEAK_MW[4] * today.peak_mw
        };
        num(v, 0)
    }));
    let mix = arr(MIX_GWH.iter().enumerate().map(|(k, (s, p))| {
        let scale = ratio(today.energy[k], base.energy[k]);
        obj([("source", s.key().into()), ("gwh", series(p, scale, 1))])
    }));

    let share_total: f64 = AREAS
        .iter()
        .filter_map(|(id, _)| c.substation(id).map(|s| s.load_share))
        .sum();
    let (_, w_first, w_last) = wk[n - 1].clone();
    let prev = n.checked_sub(2).map(|i| wk[i].clone());
    let areas = arr(AREAS.iter().map(|(id, name)| {
        let share = c.substation(id).map_or(0.0, |s| s.load_share);
        let residents = f64::from(c.population) * ratio(share, share_total);
        let (avg, events, longest, people) =
            area_week(name, w_first, w_last, people_scale, residents);
        let before = prev.as_ref().map_or(0.0, |(_, f, l)| {
            area_week(name, *f, *l, people_scale, residents).0
        });
        obj([
            ("area", (*name).into()),
            ("minutes", num(avg, 1)),
            ("events", events.into()),
            ("longest_min", num(longest, 0)),
            ("people", num(people, 0)),
            ("vs_last_week", num(avg - before, 1)),
        ])
    }));

    obj([
        ("sample", true.into()),
        (
            "weeks",
            arr(wk.iter().map(|(label, first, last)| {
                obj([
                    ("label", label.as_str().into()),
                    ("first_day", (*first).into()),
                    ("last_day", (*last).into()),
                ])
            })),
        ),
        ("credits_in_k", series(&CREDITS_IN_K, income_scale, 0)),
        ("credits_out_k", series(&CREDITS_OUT_K, spend_scale, 0)),
        ("peak_mw", peaks),
        ("mix_gwh", mix),
        ("fuel_cost_k", series(&FUEL_K, fuel_scale, 0)),
        (
            "outages",
            obj([
                ("week", wk[n - 1].0.as_str().into()),
                ("first_day", w_first.into()),
                ("last_day", w_last.into()),
                ("areas", areas),
            ]),
        ),
        (
            "note",
            "Weekly history follows a sample growth profile scaled to this colony; recorded history arrives with the colony simulation."
                .into(),
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field<'a>(j: &'a Json, key: &str) -> &'a Json {
        match j {
            Json::Obj(fields) => &fields.iter().find(|(k, _)| k == key).expect(key).1,
            _ => panic!("not an object"),
        }
    }

    fn number(j: &Json) -> f64 {
        match j {
            Json::Num(x, _) => *x,
            Json::Int(x) => *x as f64,
            other => panic!("not a number: {other:?}"),
        }
    }

    fn nums(j: &Json) -> Vec<f64> {
        match j {
            Json::Arr(items) => items.iter().map(number).collect(),
            _ => panic!("not an array"),
        }
    }

    #[test]
    fn last_week_peak_is_todays_peak() {
        let c = Colony::generate(DEFAULT_SEED);
        let peaks = nums(field(&weekly_json(&c), "peak_mw"));
        assert_eq!(peaks.len(), 5);
        assert_eq!(peaks[4], sample_day(&c).peak_mw);
        assert!(peaks.windows(2).all(|w| w[0] < w[1]));
    }

    #[test]
    fn default_seed_keeps_the_profile() {
        let w = weekly_json(&Colony::generate(DEFAULT_SEED));
        assert_eq!(nums(field(&w, "credits_in_k")), CREDITS_IN_K.to_vec());
        assert_eq!(nums(field(&w, "credits_out_k")), CREDITS_OUT_K.to_vec());
        assert_eq!(nums(field(&w, "fuel_cost_k")), FUEL_K.to_vec());
        let totals: Vec<f64> = (0..5)
            .map(|i| MIX_GWH.iter().map(|(_, p)| p[i]).sum())
            .collect();
        assert_eq!(totals, vec![27.0, 33.0, 40.0, 46.0, 51.0]);
    }

    #[test]
    fn mix_matches_the_sum_of_sources() {
        let w = weekly_json(&Colony::generate(DEFAULT_SEED));
        let Json::Arr(mix) = field(&w, "mix_gwh") else {
            panic!()
        };
        assert_eq!(mix.len(), 5);
        let sum: f64 = mix.iter().map(|m| nums(field(m, "gwh"))[4]).sum();
        assert!((sum - 51.0).abs() < 1e-9);
    }

    #[test]
    fn deterministic_and_seed_dependent() {
        let a = weekly_json(&Colony::generate(DEFAULT_SEED)).to_json_string();
        let b = weekly_json(&Colony::generate(DEFAULT_SEED)).to_json_string();
        assert_eq!(a, b);
        let other = weekly_json(&Colony::generate(21)).to_json_string();
        assert_ne!(a, other);
    }

    #[test]
    fn outages_sum_by_area() {
        let c = Colony::generate(DEFAULT_SEED);
        let w = weekly_json(&c);
        let o = field(&w, "outages");
        let Json::Arr(areas) = field(o, "areas") else {
            panic!()
        };
        let people: f64 = areas.iter().map(|a| number(field(a, "people"))).sum();
        // Week 5 holds the day 29 shedding and the day 34 cascade.
        assert_eq!(people, 1_400.0 + 2_400.0 + 5_800.0);
        for a in areas {
            let m = number(field(a, "minutes"));
            let d = number(field(a, "vs_last_week"));
            assert!(m >= 0.0 && d <= m + 1e-9);
        }
    }

    #[test]
    fn a_new_colony_has_one_week() {
        let mut c = Colony::generate(DEFAULT_SEED);
        c.day = 3;
        let w = weekly_json(&c);
        assert_eq!(nums(field(&w, "peak_mw")).len(), 1);
        assert_eq!(nums(field(&w, "credits_in_k")), vec![404.0]);
    }
}
