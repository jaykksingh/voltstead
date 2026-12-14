// Shared pieces of the game HUD: top bar, screen nav, legend, panels.

import type { Colony } from "./api.js";
import { fmt, h } from "./dom.js";
import { loadWidth, PALETTES, power, type Settings } from "./settings.js";

export interface TopbarValues {
  subtitle: string;
  credits?: number;
  demand: number;
  supply: number;
  frequency: number;
  freqTone?: "good" | "warn" | "bad";
}

export function topbarFromColony(c: Colony, subtitle?: string): TopbarValues {
  return {
    subtitle: subtitle ?? `${c.name} · Day ${c.day} · ${c.clock}`,
    credits: c.credits,
    demand: c.totals.load_mw,
    supply: c.totals.generation_mw,
    frequency: c.totals.frequency_hz,
  };
}

export function topbar(v: TopbarValues, settings?: Settings): HTMLElement {
  const pw = (mw: number) => (settings ? power(mw, settings) : `${fmt(mw)} MW`);
  const tone = v.freqTone ?? (Math.abs(v.frequency - 50) < 0.05 ? "good" : Math.abs(v.frequency - 50) < 0.3 ? "warn" : "bad");
  const stat = (k: string, val: string, cls = "") =>
    h("span", { class: "stat" }, h("span", { class: "k" }, `${k} `), h("span", { class: `v ${cls}`, "data-stat": k.toLowerCase() }, val));
  return h(
    "header",
    { class: "panel topbar", "data-target": "topbar" },
    h("a", { class: "brand", href: "#/" }, "Voltstead"),
    h("span", { class: "muted", "data-stat": "subtitle" }, v.subtitle),
    h("span", { class: "spacer" }),
    v.credits !== undefined ? stat("Credits", fmt(v.credits)) : null,
    stat("Demand", pw(v.demand)),
    stat("Supply", pw(v.supply)),
    stat("Frequency", `${v.frequency.toFixed(2)} Hz`, tone),
    h("span", { class: "badge", title: "The grid numbers are sample values until the solvers land" }, "Sample data"),
    h("a", { class: "menu-link", href: "#/reports" }, "Reports"),
    h("a", { class: "menu-link", href: "#/" }, "Menu"),
  );
}

// The five in-game screens. Build line and the tutorial are states of the
// colony view and pass "colony" as the current screen.
const SCREENS: [string, string][] = [
  ["colony", "Colony"],
  ["blackout", "Blackout"],
  ["dispatch", "Grid operator"],
  ["frequency", "Frequency"],
  ["engineer", "Engineer"],
];

export function nav(current: string): HTMLElement {
  return h(
    "nav",
    { class: "panel nav", "aria-label": "Screens", "data-target": "nav" },
    SCREENS.map(([id, label]) =>
      h("a", { href: `#/${id}`, "aria-current": id === current ? "page" : null }, label),
    ),
  );
}

export function legend(settings: Settings): HTMLElement {
  const p = PALETTES[settings.palette];
  const row = (color: string, width: number, text: string, dashed = false) =>
    h("span", { class: "row" }, lineSwatch(color, width, dashed), text);
  return h(
    "div",
    { class: "panel legend", "data-target": "legend" },
    h("span", { style: "font-weight: 600" }, "Line loading"),
    row(p.low, loadWidth(0.3), "under 60 %"),
    row(p.mid, loadWidth(0.7), "60–85 %"),
    row(p.high, loadWidth(0.9), "over 85 %"),
    row(p.tripped, 4, "tripped", true),
  );
}

export function lineSwatch(color: string, width: number, dashed = false): HTMLCanvasElement {
  const c = h("canvas", { width: 52, height: 16, style: "width: 26px; height: 8px", "aria-hidden": "true" });
  const g = c.getContext("2d");
  if (g) {
    g.strokeStyle = color;
    g.lineWidth = width * 2 * 0.8;
    if (dashed) g.setLineDash([8, 6]);
    else if (color === PALETTES.colorblind.high) g.setLineDash([14, 4]);
    g.beginPath();
    g.moveTo(2, 8);
    g.lineTo(50, 8);
    g.stroke();
  }
  return c;
}

export function loadingMessage(text = "Loading…"): HTMLElement {
  return h("div", { class: "panel loading" }, text);
}

export function errorPanel(message: string): HTMLElement {
  return h(
    "div",
    { class: "panel loading", role: "alert" },
    h("div", { class: "bad", style: "font-weight: 600; margin-bottom: 6px" }, "Could not load this screen"),
    h("div", null, message),
  );
}
