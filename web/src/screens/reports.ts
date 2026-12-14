// Colony reports: energy by source, population growth, peak line loading and
// outages. Each chart has one axis; values are labelled so colour is never
// the only cue.

import { api, type Colony, type Reports } from "../api.js";
import type { Screen } from "../context.js";
import { fmt, h, pct, s } from "../dom.js";
import { errorPanel } from "../hud.js";
import { loadColor, PALETTES, SOURCE_COLORS, SOURCE_NAMES, type Settings } from "../settings.js";
import { menuHeader } from "./s3shared.js";
import { weeklyView } from "./reportsWeekly.js";

function niceStep(range: number, ticks: number): number {
  const raw = range / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
}

/** Population per day as a line with a y axis in people and an x axis in days. */
function populationChart(values: number[]): SVGSVGElement {
  const w = 420, hgt = 220, left = 56, right = 16, top = 14, bottom = 28;
  const step = niceStep(Math.max(...values), 4);
  const yMax = Math.ceil(Math.max(...values) / step) * step;
  const X = (i: number) => left + (i / Math.max(1, values.length - 1)) * (w - left - right);
  const Y = (v: number) => hgt - bottom - (v / yMax) * (hgt - top - bottom);
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${w} ${hgt}`, role: "img", "aria-label": `Population by day, from ${fmt(values[0])} on day 1 to ${fmt(values[values.length - 1])} on day ${values.length}` });
  for (let v = 0; v <= yMax; v += step) {
    svg.append(
      s("path", { d: `M${left} ${Y(v)}H${w - right}`, stroke: "#243247" }),
      s("text", { x: left - 8, y: Y(v) + 4, "text-anchor": "end" }, fmt(v)),
    );
  }
  for (let d = 1; d <= values.length; d++) {
    const last = d === values.length;
    if (d === 1 || last || (d % 7 === 0 && values.length - d >= 7)) {
      svg.append(s("text", { x: X(d - 1), y: hgt - 8, "text-anchor": last ? "end" : d === 1 ? "start" : "middle" }, `Day ${d}`));
    }
  }
  svg.append(s("polyline", {
    points: values.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" "),
    fill: "none", stroke: "#7EE2A0", "stroke-width": 2, "stroke-linejoin": "round",
  }));
  values.forEach((v, i) => {
    // Wide invisible targets give each day a hover tooltip.
    const bw = (w - left - right) / values.length;
    svg.append(s("rect", { x: X(i) - bw / 2, y: top, width: bw, height: hgt - top - bottom, fill: "transparent" },
      s("title", null, `Day ${i + 1}: ${fmt(v)} people`)));
  });
  const last = values.length - 1;
  svg.append(
    s("circle", { cx: X(last), cy: Y(values[last]), r: 4, fill: "#7EE2A0", stroke: "#0B1220", "stroke-width": 2 }),
    s("text", { class: "label", x: X(last) - 8, y: Y(values[last]) - 10, "text-anchor": "end", style: "fill: #EEF3FA" }, fmt(values[last])),
  );
  return svg;
}

function energyBars(r: Reports): HTMLElement {
  const max = Math.max(...r.energy.map((e) => e.mwh), 1);
  return h("div", { class: "col" }, h("div", { class: "bars", role: "list" }, r.energy.map((e) =>
    h("div", { class: "bar", role: "listitem", title: `${SOURCE_NAMES[e.source]}: ${fmt(e.mwh)} MWh, ${pct(e.share)}` },
      h("span", null, h("span", { class: "swatch", style: `background: ${SOURCE_COLORS[e.source]}; margin-right: 8px` }), SOURCE_NAMES[e.source] ?? e.source),
      h("span", { class: "track" }, h("span", { class: "fill", style: `width: ${(e.mwh / max) * 100}%; background: ${SOURCE_COLORS[e.source]}` })),
      h("span", { class: "val" }, `${fmt(e.mwh)}`)))),
    h("div", { class: "eyebrow" }, "Share of the day's energy"),
    h("div", { class: "s3-share", role: "img", "aria-label": r.energy.map((e) => `${SOURCE_NAMES[e.source]} ${pct(e.share)}`).join(", ") },
      r.energy.filter((e) => e.share > 0).map((e) =>
        h("span", { style: `flex: ${e.share}; background: ${SOURCE_COLORS[e.source]}`, title: `${SOURCE_NAMES[e.source]}: ${pct(e.share)}` }))),
    h("div", { class: "legend-inline" }, r.energy.map((e) =>
      h("span", null, h("span", { class: "swatch", style: `background: ${SOURCE_COLORS[e.source]}` }), `${SOURCE_NAMES[e.source]} ${pct(e.share)}`))),
    h("p", { class: "note" }, `${pct(r.renewable_share)} of the day's energy came from hydro, wind, solar and battery.`));
}

function lineBars(r: Reports, settings: Settings): HTMLElement {
  const pal = PALETTES[settings.palette];
  const rows = [...r.line_peaks].sort((a, b) => b.peak_loading - a.peak_loading);
  return h("div", { class: "col" },
    h("div", { class: "bars s3-linebars", role: "list" }, rows.map((l) =>
      h("div", { class: "bar", role: "listitem", title: `${l.id} ${l.name}: peak ${pct(l.peak_loading)}` },
        h("span", null, h("span", { class: "mono" }, l.id), ` ${l.name}`),
        h("span", { class: "track" }, h("span", { class: "fill", style: `width: ${Math.min(100, l.peak_loading * 100)}%; background: ${loadColor(l.peak_loading, pal)}` })),
        h("span", { class: `val ${l.peak_loading > 0.85 ? "bad" : ""}` }, pct(l.peak_loading))))),
    h("div", { class: "legend-inline" },
      h("span", null, h("span", { class: "swatch", style: `background: ${pal.low}` }), "under 60 %"),
      h("span", null, h("span", { class: "swatch", style: `background: ${pal.mid}` }), "60–85 %"),
      h("span", null, h("span", { class: "swatch", style: `background: ${pal.high}` }), "over 85 %")),
  );
}

function outageTable(r: Reports): HTMLElement {
  const rows = [...r.outages].sort((a, b) => b.day - a.day);
  const minutes = rows.reduce((n, o) => n + o.minutes, 0);
  const people = rows.reduce((n, o) => n + o.people, 0);
  return h("div", { class: "table-wrap" },
    h("table", { class: "t" },
      h("caption", { class: "s3-sr" }, "Outages, days 1 to " + r.day),
      h("thead", null, h("tr", null,
        h("th", { scope: "col", style: "width: 10%" }, "Day"),
        h("th", { scope: "col", style: "width: 11%" }, "Time"),
        h("th", { scope: "col", style: "width: 45%" }, "What happened"),
        h("th", { scope: "col", class: "num", style: "width: 18%" }, "People"),
        h("th", { scope: "col", class: "num", style: "width: 16%" }, "Minutes"))),
      h("tbody", null,
        rows.length === 0
          ? h("tr", null, h("td", { colspan: 5, class: "muted" }, "No outages so far."))
          : rows.map((o) => h("tr", null,
            h("td", { class: "mono" }, String(o.day)),
            h("td", { class: "mono" }, o.at),
            h("td", null, o.what),
            h("td", { class: "num" }, fmt(o.people)),
            h("td", { class: "num" }, String(o.minutes))))),
      rows.length
        ? h("tfoot", null, h("tr", null,
          h("th", { scope: "row", colspan: 3 }, `${rows.length} outages`),
          h("td", { class: "num" }, fmt(people)),
          h("td", { class: "num" }, String(minutes))))
        : null,
    ));
}

export const reportsScreen: Screen = async (ctx) => {
  ctx.map.configure({ dim: 0.55 });
  let colony: Colony, r: Reports;
  try {
    [colony, r] = await Promise.all([api.colony(), api.reports()]);
  } catch (e) {
    ctx.layer.append(errorPanel((e as Error).message));
    return undefined;
  }
  if (!ctx.alive()) return undefined;

  const w = r.weekly;
  const first = w.weeks[0]?.first_day ?? 1;
  const last = w.weeks[w.weeks.length - 1]?.last_day ?? r.day;
  const views: [string, string][] = [["weekly", `Days ${first}–${last} by week`], ["today", `Today, day ${r.day}`]];
  let view = ctx.params.get("view") === "today" ? "today" : "weekly";

  const select = h("select", { id: "rp-period", class: "s3-select s3-period" },
    views.map(([id, label]) => h("option", { value: id, selected: id === view }, label)));
  const period = h("span", { class: "s3-periodbox" }, h("label", { for: "rp-period", class: "muted" }, "Period"), select);
  ctx.layer.append(menuHeader(`Colony reports · ${colony.name}`, "#/colony", "Colony", period));

  const page = h("main", { class: "panel page s3-rpage", "aria-label": "Colony reports" });
  ctx.layer.append(page);

  const render = () => {
    page.replaceChildren(view === "weekly" ? weeklyView(w, colony) : todayView(r, colony, ctx.settings()));
  };
  select.addEventListener("change", () => { view = select.value; render(); });
  render();
  return undefined;
};

function todayView(r: Reports, colony: Colony, settings: Settings): HTMLElement {
  const box = (title: string, sub: string, body: Node, wide = false) =>
    h("section", { class: `card s3-box ${wide ? "s3-full" : ""}`, "aria-label": title }, h("h2", null, title), h("p", { class: "note" }, sub), body);
  return h("div", { class: "s3-reports" },
    h("div", { class: "kpis s3-full", style: "--n: 5" },
      kpi("Energy today", `${fmt(r.energy_total_mwh)} MWh`, `${pct(r.renewable_share)} renewable`),
      kpi("Running cost", fmt(r.cost_per_day), "credits per day"),
      kpi("Peak demand", `${fmt(r.peak_load_mw)} MW`, `at ${r.peak_at}`),
      kpi("Lowest reserve", `${fmt(r.min_reserve_mw)} MW`, `at ${r.min_reserve_at}`, r.min_reserve_mw < 30 ? "warn" : ""),
      kpi("Population", fmt(r.population[r.population.length - 1] ?? colony.population), `up from ${fmt(r.population[0] ?? 0)} on day 1`)),
    box("Energy by source", `MWh generated on day ${r.day}`, energyBars(r)),
    box("Population", `People living in ${colony.name}, days 1–${r.population.length}`, populationChart(r.population)),
    box("Peak line loading", `Highest loading of each line on day ${r.day}`, lineBars(r, settings)),
    box("Outages", `Every loss of supply, days 1–${r.day}`, outageTable(r), true),
    h("p", { class: "note s3-full" }, r.note),
  );
}

function kpi(k: string, v: string, d: string, tone = ""): HTMLElement {
  return h("div", { class: "kpi" }, h("div", { class: "k" }, k), h("div", { class: `v ${tone}` }, v), h("div", { class: "d" }, d));
}
