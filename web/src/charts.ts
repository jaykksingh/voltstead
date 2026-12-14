// SVG charts drawn from data: stacked area, line, histogram, sparkline.

import { s } from "./dom.js";

export interface Area { name: string; color: string; values: number[] }

interface Frame { w: number; h: number; left: number; right: number; top: number; bottom: number }

function scales(f: Frame, x0: number, x1: number, y0: number, y1: number) {
  const X = (x: number) => f.left + ((x - x0) / (x1 - x0)) * (f.w - f.left - f.right);
  const Y = (y: number) => f.h - f.bottom - ((y - y0) / (y1 - y0)) * (f.h - f.top - f.bottom);
  return { X, Y };
}

/** Stacked areas over shared x values, with a dashed demand line and a "now" marker. */
export function stackedArea(
  xs: number[], areas: Area[], demand: number[], now: number, nowLabel: string, label: string,
): SVGSVGElement {
  const f: Frame = { w: 780, h: 360, left: 60, right: 20, top: 20, bottom: 30 };
  const yMax = 450;
  const { X, Y } = scales(f, 0, 24, 0, yMax);
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${f.w} ${f.h}`, role: "img", "aria-label": label });
  for (const v of [0, 150, 300, 450]) {
    svg.append(
      s("path", { d: `M${f.left} ${Y(v)}H${f.w - f.right}`, stroke: "#243247" }),
      s("text", { x: f.left - 8, y: Y(v) + 4, "text-anchor": "end" }, String(v)),
    );
  }
  for (const hr of [0, 6, 12, 18, 24]) {
    svg.append(s("text", { x: X(hr), y: f.h - 10, "text-anchor": "middle" }, `${String(hr).padStart(2, "0")}:00`));
  }
  let base = xs.map(() => 0);
  for (const a of areas) {
    const top = base.map((b, i) => b + (a.values[i] ?? 0));
    const pts = xs.map((x, i) => `${X(x).toFixed(1)},${Y(top[i]).toFixed(1)}`)
      .concat(xs.map((x, i) => `${X(x).toFixed(1)},${Y(base[i]).toFixed(1)}`).reverse());
    svg.append(s("polygon", { points: pts.join(" "), fill: a.color, stroke: "#0B1220", "stroke-width": 1 }, s("title", null, a.name)));
    base = top;
  }
  svg.append(s("polyline", {
    points: xs.map((x, i) => `${X(x).toFixed(1)},${Y(demand[i]).toFixed(1)}`).join(" "),
    fill: "none", stroke: "#FFFFFF", "stroke-width": 2, "stroke-dasharray": "6 4",
  }));
  const nx = X(now);
  svg.append(
    s("path", { d: `M${nx} ${f.top + 10}V${f.h - f.bottom}`, stroke: "#FFD45C", "stroke-width": 1.5 }),
    s("text", { class: "label", x: nx + (now > 20 ? -6 : 6), y: f.top + 24, fill: "#FFD45C", "text-anchor": now > 20 ? "end" : "start", style: "fill: #FFD45C" }, nowLabel),
  );
  return svg;
}

export interface Threshold { value: number; color: string; label: string; below?: boolean }

/** Frequency over time with dashed thresholds and a marked lowest point. */
export function lineChart(
  pts: [number, number][], yMin: number, yMax: number, xMax: number,
  thresholds: Threshold[], mark: { x: number; y: number; label: string }, label: string,
): SVGSVGElement {
  const f: Frame = { w: 960, h: 350, left: 70, right: 30, top: 30, bottom: 30 };
  const { X, Y } = scales(f, 0, xMax, yMin, yMax);
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${f.w} ${f.h}`, role: "img", "aria-label": label });
  for (let v = yMax - 0.1; v >= yMin; v -= 0.2) {
    const vv = Math.round(v * 10) / 10;
    svg.append(
      s("path", { d: `M${f.left} ${Y(vv)}H${f.w - f.right}`, stroke: "#243247" }),
      s("text", { x: f.left - 8, y: Y(vv) + 4, "text-anchor": "end" }, vv.toFixed(1)),
    );
  }
  for (let t = 0; t <= xMax; t += 10) {
    svg.append(s("text", { x: X(t), y: f.h - 8, "text-anchor": "middle" }, `${t} s`));
  }
  for (const th of thresholds) {
    svg.append(
      s("path", { d: `M${f.left} ${Y(th.value)}H${f.w - f.right}`, stroke: th.color, "stroke-dasharray": "6 4" }),
      s("text", { class: "label", x: f.w - f.right - 4, y: Y(th.value) + (th.below ? 16 : -6), "text-anchor": "end", style: `fill: ${th.color}` }, th.label),
    );
  }
  svg.append(s("polyline", {
    points: pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(" "),
    fill: "none", stroke: "#4CC9F0", "stroke-width": 2.5, "stroke-linejoin": "round",
  }));
  svg.append(
    s("circle", { cx: X(mark.x), cy: Y(mark.y), r: 5, fill: "#FF5A4E", stroke: "#0B1220", "stroke-width": 2 }),
    s("text", { class: "label", x: X(mark.x) + 10, y: Y(mark.y) + 4, style: "fill: #EEF3FA; font-weight: 600" }, mark.label),
  );
  return svg;
}

/** Histogram of counts per bin, with bin-edge labels. */
export function histogram(counts: number[], binWidth: number, unit: string, label: string): SVGSVGElement {
  const w = 340, hgt = 170, left = 30, bottom = 30, top = 14;
  const bw = (w - left - 10) / counts.length;
  const max = Math.max(1, ...counts);
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${w} ${hgt}`, role: "img", "aria-label": label });
  svg.append(s("path", { d: `M${left} ${hgt - bottom}H${w - 6}`, stroke: "#243247" }));
  counts.forEach((c, i) => {
    const bh = (c / max) * (hgt - bottom - top);
    svg.append(s("rect", { x: left + i * bw + 2, y: hgt - bottom - bh, width: bw - 4, height: bh, rx: 2, fill: "#4CC9F0" }, s("title", null, `${c} runs`)));
  });
  for (let i = 0; i <= counts.length; i += 2) {
    svg.append(s("text", { x: left + i * bw, y: hgt - bottom + 14, "text-anchor": "middle" }, String(i * binWidth)));
  }
  svg.append(s("text", { x: w - 6, y: hgt - 4, "text-anchor": "end" }, unit));
  return svg;
}

/** A small line with first and last values labelled. */
export function sparkline(values: number[], label: string): SVGSVGElement {
  const w = 420, hgt = 120, pad = 10;
  const min = Math.min(...values), max = Math.max(...values);
  const X = (i: number) => pad + (i / Math.max(1, values.length - 1)) * (w - 2 * pad);
  const Y = (v: number) => hgt - 24 - ((v - min) / Math.max(1, max - min)) * (hgt - 44);
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${w} ${hgt}`, role: "img", "aria-label": label });
  svg.append(s("polyline", { points: values.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" "), fill: "none", stroke: "#7EE2A0", "stroke-width": 2.5 }));
  svg.append(
    s("text", { x: pad, y: hgt - 6 }, "Day 1"),
    s("text", { x: w - pad, y: hgt - 6, "text-anchor": "end" }, `Day ${values.length}`),
    s("circle", { cx: X(values.length - 1), cy: Y(values[values.length - 1]), r: 4, fill: "#7EE2A0" }),
  );
  return svg;
}
