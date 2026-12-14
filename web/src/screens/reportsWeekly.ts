// Weekly reports: credits, peak demand, generation mix, gas fuel cost and
// outage minutes per load area. One axis per chart; legends wherever a chart
// has more than one series; every mark has a tooltip.

import type { Colony, Weekly } from "../api.js";
import { fmt, h, s } from "../dom.js";
import { SOURCE_COLORS, SOURCE_NAMES } from "../settings.js";

const W = 360, H = 170, L = 42, R = 6, B = 148, T = 12;
const INCOME = "#C28F24", SPENDING = "#5E8FE0", PEAK = "#FFD45C";

/** A tick step from 1, 1.5, 2, 2.5, 5 and 10 times a power of ten. */
function niceStep(range: number, ticks: number): number {
  const raw = Math.max(range, 1e-9) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const pick = [1, 1.5, 2, 2.5, 5, 10].find((x) => f <= x) ?? 10;
  return pick * mag;
}

interface Axis { min: number; max: number; step: number; y: (v: number) => number }

function axis(min: number, max: number, ticks: number): Axis {
  const step = niceStep(max - min, ticks);
  const lo = Math.floor(min / step) * step;
  const hi = Math.max(lo + step, Math.ceil(max / step) * step);
  return { min: lo, max: hi, step, y: (v) => B - ((v - lo) / (hi - lo)) * (B - T) };
}

function frame(label: string, ax: Axis, weeks: string[], fmtTick: (v: number) => string = (v) => fmt(v)): { svg: SVGSVGElement; x: (i: number) => number; cw: number } {
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label });
  for (let v = ax.min; v <= ax.max + 1e-9; v += ax.step) {
    svg.append(
      s("path", { d: `M${L} ${ax.y(v).toFixed(1)}H${W - R}`, stroke: "#243247" }),
      s("text", { x: L - 6, y: ax.y(v) + 3.5, "text-anchor": "end" }, fmtTick(v)),
    );
  }
  const cw = (W - L - R) / Math.max(1, weeks.length);
  const x = (i: number) => L + cw * i + cw / 2;
  weeks.forEach((wk, i) => svg.append(s("text", { x: x(i), y: B + 15, "text-anchor": "middle" }, wk)));
  return { svg, x, cw };
}

function legend(items: [string, string][]): HTMLElement {
  return h("div", { class: "legend-inline" }, items.map(([label, color]) =>
    h("span", null, h("span", { class: "swatch", style: `background: ${color}` }), label)));
}

function panel(title: string, sub: string, body: Node, extra: Node | null = null, cls = ""): HTMLElement {
  return h("section", { class: `card s3-wbox ${cls}`, "aria-label": title },
    h("div", { class: "s3-whead" }, h("h2", null, title), extra),
    h("p", { class: "note" }, sub),
    body);
}

function creditsChart(w: Weekly, weeks: string[]): HTMLElement {
  const ax = axis(0, Math.max(...w.credits_in_k, ...w.credits_out_k), 3);
  const { svg, x, cw } = frame(
    `Credits in and out per week, in thousands. Income ${w.credits_in_k.join(", ")}; spending ${w.credits_out_k.join(", ")}.`,
    ax, weeks);
  const bw = Math.min(16, cw / 2 - 4);
  weeks.forEach((wk, i) => {
    [[w.credits_in_k[i], INCOME, "Income"], [w.credits_out_k[i], SPENDING, "Spending"]].forEach(([v, color, name], j) => {
      const val = v as number;
      const top = ax.y(val);
      svg.append(s("rect", { x: x(i) - bw - 1 + j * (bw + 2), y: top, width: bw, height: B - top, rx: 2, fill: color as string },
        s("title", null, `${wk} ${name}: ${fmt(val)}k credits`)));
    });
  });
  return h("div", { class: "col s3-wcol" }, svg, legend([["Income", INCOME], ["Spending", SPENDING]]));
}

function peakChart(w: Weekly, weeks: string[]): HTMLElement {
  const ax = axis(Math.min(...w.peak_mw), Math.max(...w.peak_mw), 4);
  const { svg, x } = frame(
    `Highest demand each week, from ${fmt(w.peak_mw[0])} to ${fmt(w.peak_mw[w.peak_mw.length - 1])} MW.`, ax, weeks);
  svg.append(s("polyline", {
    points: w.peak_mw.map((v, i) => `${x(i).toFixed(1)},${ax.y(v).toFixed(1)}`).join(" "),
    fill: "none", stroke: PEAK, "stroke-width": 2, "stroke-linejoin": "round",
  }));
  w.peak_mw.forEach((v, i) => svg.append(
    s("circle", { cx: x(i), cy: ax.y(v), r: 4, fill: PEAK, stroke: "#111A2B", "stroke-width": 2 },
      s("title", null, `${weeks[i]}: ${fmt(v)} MW`))));
  const n = w.peak_mw.length - 1;
  svg.append(s("text", { class: "label", x: x(n) - 8, y: ax.y(w.peak_mw[n]) - 8, "text-anchor": "end", style: "fill: #EEF3FA" }, `${fmt(w.peak_mw[n])} MW`));
  return h("div", { class: "col s3-wcol" }, svg);
}

function mixChart(w: Weekly, weeks: string[]): HTMLElement {
  const totals = weeks.map((_, i) => w.mix_gwh.reduce((sum, m) => sum + (m.gwh[i] ?? 0), 0));
  const ax = axis(0, Math.max(...totals), 4);
  const { svg, x, cw } = frame(
    `Energy by source per week in GWh. ${w.mix_gwh.map((m) => `${SOURCE_NAMES[m.source]} ${m.gwh[0]} to ${m.gwh[m.gwh.length - 1]}`).join("; ")}.`,
    ax, weeks);
  const bw = Math.min(26, cw - 10);
  weeks.forEach((wk, i) => {
    let base = 0;
    for (const m of w.mix_gwh) {
      const v = m.gwh[i] ?? 0;
      if (v <= 0) continue;
      const y0 = ax.y(base), y1 = ax.y(base + v);
      // A 2 px surface gap between stacked segments.
      svg.append(s("rect", { x: x(i) - bw / 2, y: y1 + 1, width: bw, height: Math.max(1, y0 - y1 - 2), rx: 1, fill: SOURCE_COLORS[m.source] },
        s("title", null, `${wk} ${SOURCE_NAMES[m.source]}: ${v.toFixed(1)} GWh`)));
      base += v;
    }
  });
  return h("div", { class: "col s3-wcol" }, svg, legend(w.mix_gwh.map((m) => [SOURCE_NAMES[m.source] ?? m.source, SOURCE_COLORS[m.source]])));
}

function fuelChart(w: Weekly, weeks: string[]): HTMLElement {
  const ax = axis(0, Math.max(...w.fuel_cost_k), 3);
  const { svg, x, cw } = frame(`Gas fuel cost per week in thousand credits, from ${w.fuel_cost_k[0]} to ${w.fuel_cost_k[w.fuel_cost_k.length - 1]}.`, ax, weeks);
  const bw = Math.min(26, cw - 10);
  w.fuel_cost_k.forEach((v, i) => {
    const top = ax.y(v);
    svg.append(s("rect", { x: x(i) - bw / 2, y: top, width: bw, height: B - top, rx: 2, fill: SOURCE_COLORS.gas },
      s("title", null, `${weeks[i]}: ${fmt(v)}k credits`)));
  });
  const n = w.fuel_cost_k.length - 1;
  svg.append(s("text", { class: "label", x: x(n), y: ax.y(w.fuel_cost_k[n]) - 6, "text-anchor": "middle", style: "fill: #EEF3FA" }, `${fmt(w.fuel_cost_k[n])}k`));
  return h("div", { class: "col s3-wcol" }, svg);
}

function signed(v: number): string {
  if (Math.abs(v) < 0.05) return "0";
  return `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`;
}

function outagePanel(w: Weekly): HTMLElement {
  const o = w.outages;
  const table = h("table", { class: "t" },
    h("caption", { class: "s3-sr" }, `Outage minutes by load area, ${o.week}`),
    h("thead", null, h("tr", null,
      h("th", { scope: "col", style: "width: 20%" }, "Area"),
      h("th", { scope: "col", class: "num", style: "width: 18%" }, "Outage minutes"),
      h("th", { scope: "col", class: "num", style: "width: 12%" }, "Events"),
      h("th", { scope: "col", class: "num", style: "width: 16%" }, "Longest, min"),
      h("th", { scope: "col", class: "num", style: "width: 18%" }, "People affected"),
      h("th", { scope: "col", class: "num", style: "width: 16%" }, "vs last week"))),
    h("tbody", null, o.areas.map((a) => h("tr", null,
      h("th", { scope: "row", class: "s3-rowhead" }, a.area),
      h("td", { class: "num" }, a.minutes.toFixed(1)),
      h("td", { class: "num" }, String(a.events)),
      h("td", { class: "num" }, fmt(a.longest_min)),
      h("td", { class: "num" }, fmt(a.people)),
      h("td", { class: `num ${a.vs_last_week > 0.05 ? "warn" : a.vs_last_week < -0.05 ? "good" : ""}` }, signed(a.vs_last_week))))));

  const max = Math.max(1, ...o.areas.map((a) => a.minutes));
  const chart = h("div", { class: "bars", role: "list" }, o.areas.map((a) =>
    h("div", { class: "bar", role: "listitem", title: `${a.area}: ${a.minutes.toFixed(1)} minutes per person` },
      h("span", null, a.area),
      h("span", { class: "track" }, h("span", { class: "fill", style: `width: ${(a.minutes / max) * 100}%; background: #4CC9F0` })),
      h("span", { class: "val" }, a.minutes.toFixed(1)))));

  const body = h("div", { class: "col s3-wcol" });
  const show = (mode: "chart" | "table") => {
    body.replaceChildren(mode === "table" ? h("div", { class: "table-wrap" }, table) : chart,
      h("p", { class: "note" }, "Town and Industry are the colony's load areas. Minutes are averaged over everyone living in the area."));
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  };
  const buttons = (["chart", "table"] as const).map((mode) =>
    h("button", { type: "button", class: "s3-toggle", "data-mode": mode, onclick: () => show(mode) }, mode === "chart" ? "Chart" : "Table"));
  const seg = h("div", { class: "s3-toggles", role: "group", "aria-label": "Outage view" }, buttons);
  show("table");
  return panel("Outage minutes by area", `${o.week} (days ${o.first_day}–${o.last_day}) · average minutes without power per person`, body, seg, "s3-span2");
}

/** The weekly report grid, laid out as the design board. */
export function weeklyView(w: Weekly, colony: Colony): HTMLElement {
  const weeks = w.weeks.map((wk) => wk.label);
  const span = `days ${w.weeks[0]?.first_day ?? 1}–${w.weeks[w.weeks.length - 1]?.last_day ?? colony.day}`;
  return h("div", { class: "s3-weekly" },
    panel("Credits in and out", `Thousand credits per week, ${span}`, creditsChart(w, weeks)),
    panel("Peak demand", "Highest demand each week, MW", peakChart(w, weeks)),
    panel("Generation mix", "Energy by source, GWh per week", mixChart(w, weeks)),
    outagePanel(w),
    panel("Gas fuel cost", "Thousand credits per week", fuelChart(w, weeks)),
    h("p", { class: "note s3-wnote" }, w.note),
  );
}
