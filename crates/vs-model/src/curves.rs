//! Daily shapes used by the sample model: demand, solar and battery.

use std::f64::consts::PI;

/// Colony load in MW at an hour of the day: a morning bump, an evening peak
/// and a gentle daytime rise.
pub fn demand_mw(h: f64) -> f64 {
    250.0
        + 50.0 * (-((h - 8.0) / 2.2).powi(2)).exp()
        + 125.0 * (-((h - 19.0) / 2.6).powi(2)).exp()
        + 30.0 * (h / 24.0 * PI).sin()
}

/// Solar farm output in MW: a half sine from 06:00 to 18:00, 60 MW peak.
pub fn solar_mw(h: f64) -> f64 {
    if (6.0..=18.0).contains(&h) {
        (60.0 * (PI * (h - 6.0) / 12.0).sin()).max(0.0)
    } else {
        0.0
    }
}

/// Battery discharge in MW over the evening peak, 16:30 to 21:30.
pub fn battery_mw(h: f64) -> f64 {
    if (16.5..=21.5).contains(&h) {
        (40.0 * (PI * (h - 16.5) / 5.0).sin()).max(0.0)
    } else {
        0.0
    }
}

/// Uniform Catmull-Rom spline through the points, `n` samples per
/// segment, used for the frequency curve.
pub fn catmull_rom(points: &[(f64, f64)], n: usize) -> Vec<(f64, f64)> {
    if points.len() < 2 || n == 0 {
        return points.to_vec();
    }
    let mut p = Vec::with_capacity(points.len() + 2);
    p.push(points[0]);
    p.extend_from_slice(points);
    p.push(points[points.len() - 1]);
    let mut out = Vec::new();
    for i in 1..p.len() - 2 {
        let (p0, p1, p2, p3) = (p[i - 1], p[i], p[i + 1], p[i + 2]);
        for k in 0..n {
            let u = k as f64 / n as f64;
            let c = |a: f64, b: f64, c: f64, d: f64| {
                0.5 * ((2.0 * b)
                    + (-a + c) * u
                    + (2.0 * a - 5.0 * b + 4.0 * c - d) * u * u
                    + (-a + 3.0 * b - 3.0 * c + d) * u * u * u)
            };
            out.push((c(p0.0, p1.0, p2.0, p3.0), c(p0.1, p1.1, p2.1, p3.1)));
        }
    }
    out.push(points[points.len() - 1]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evening_peak_is_the_daily_maximum() {
        let peak = (0..=240)
            .map(|i| i as f64 / 10.0)
            .max_by(|a, b| demand_mw(*a).total_cmp(&demand_mw(*b)))
            .unwrap();
        assert!((18.5..=19.5).contains(&peak), "peak at {peak}");
    }

    #[test]
    fn spline_passes_through_points() {
        let pts = [(0.0, 50.0), (1.0, 49.5), (3.0, 49.2), (6.0, 49.8)];
        let s = catmull_rom(&pts, 4);
        assert_eq!(s.len(), 13);
        assert_eq!(s[0], pts[0]);
        assert_eq!(s[4], pts[1]);
        assert_eq!(s[12], pts[3]);
    }
}
