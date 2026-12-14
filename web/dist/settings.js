// Player settings, kept in localStorage.
const KEY = "voltstead.settings";
export const DEFAULTS = {
    palette: "standard",
    renderer: "auto",
    reduceMotion: false,
    allLineLabels: false,
    defaultSpeed: 1,
    mapDetail: "full",
    units: "MW",
    autosave: "10",
    textSize: 100,
    pauseOnTrip: true,
};
export function loadSettings() {
    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    try {
        const raw = window.localStorage.getItem(KEY);
        if (raw) {
            const v = JSON.parse(raw);
            return {
                palette: v.palette === "colorblind" ? "colorblind" : "standard",
                renderer: v.renderer === "canvas2d" ? "canvas2d" : "auto",
                reduceMotion: typeof v.reduceMotion === "boolean" ? v.reduceMotion : prefersReduced,
                allLineLabels: v.allLineLabels === true,
                defaultSpeed: v.defaultSpeed === 3 || v.defaultSpeed === 10 ? v.defaultSpeed : 1,
                mapDetail: v.mapDetail === "simple" ? "simple" : "full",
                units: v.units === "kW" ? "kW" : "MW",
                autosave: v.autosave === "off" || v.autosave === "5" || v.autosave === "30" ? v.autosave : "10",
                textSize: v.textSize === 112 || v.textSize === 125 ? v.textSize : 100,
                pauseOnTrip: typeof v.pauseOnTrip === "boolean" ? v.pauseOnTrip : true,
            };
        }
    }
    catch {
        // Unreadable settings fall back to the defaults.
    }
    return { ...DEFAULTS, reduceMotion: prefersReduced };
}
export function saveSettings(s) {
    try {
        window.localStorage.setItem(KEY, JSON.stringify(s));
    }
    catch {
        // Storage can be unavailable; settings then last for this visit only.
    }
}
export const PALETTES = {
    // Matches the design spec.
    standard: { low: "#4CC9F0", mid: "#FFC83D", high: "#FF5A4E", tripped: "#6B7686", marked: false },
    // Okabe-Ito colours; overloaded lines are also dashed 14/4 so colour is not the only cue.
    colorblind: { low: "#56B4E9", mid: "#F0E442", high: "#D55E00", tripped: "#6B7686", marked: true },
};
export const SOURCE_COLORS = {
    hydro: "#2E86AB", wind: "#9AD1D4", solar: "#FFD45C", battery: "#7EE2A0", gas: "#E08E45",
    shed: "#FF8A80",
};
export const SOURCE_NAMES = {
    hydro: "Hydro", wind: "Wind", solar: "Solar", battery: "Battery", gas: "Gas",
};
/** A power value in the player's unit, e.g. "392 MW" or "392,245 kW". */
export function power(mw, s, decimals = 0) {
    const v = s.units === "kW" ? mw * 1000 : mw;
    const d = s.units === "kW" ? 0 : decimals;
    return `${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })} ${s.units}`;
}
export function loadColor(loading, p) {
    return loading > 0.85 ? p.high : loading >= 0.6 ? p.mid : p.low;
}
/** Line width in map units: width alone must be enough to read the band. */
export function loadWidth(loading) {
    return loading > 0.85 ? 7 : loading >= 0.75 ? 6 : loading >= 0.6 ? 5 : 4;
}
/** Stacking and listing order for sources, from the design spec. */
export const SOURCE_ORDER = ["hydro", "solar", "wind", "gas", "battery"];
