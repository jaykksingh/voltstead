// Grid operator: today's generation by source, the merit order and line limits.

import { api, type Colony, type Dispatch, type SourceKey } from "../api.js";
import { stackedArea, type Area } from "../charts.js";
import type { Ctx, Screen } from "../context.js";
import { fmt, h, pct, toast } from "../dom.js";
import { errorPanel, loadingMessage, nav, topbar, topbarFromColony } from "../hud.js";
import { loadColor, PALETTES, SOURCE_COLORS, SOURCE_NAMES } from "../settings.js";

/** Stacking order from the design spec: steady sources at the bottom. */
const ORDER: SourceKey[] = ["hydro", "solar", "wind", "gas", "battery"];

export const dispatchScreen: Screen = async (ctx: Ctx) => {
  const wait = loadingMessage("Loading the dispatch…");
  ctx.layer.append(wait);
  let d: Dispatch;
  let colony: Colony;
  try {
    [d, colony] = await Promise.all([api.dispatch(), api.colony()]);
  } catch (e) {
    if (ctx.alive()) wait.replaceWith(errorPanel((e as Error).message));
    return;
  }
  if (!ctx.alive()) return;
  wait.remove();
  ctx.map.configure({ dim: 0.55, interactive: false });

  const bar = topbar(topbarFromColony(colony, `${colony.name} · Day ${colony.day} · ${d.clock}`));

  const areas: Area[] = ORDER.flatMap((key) => {
    const src = d.sources.find((x) => x.source === key);
    return src ? [{ name: SOURCE_NAMES[key] ?? key, color: SOURCE_COLORS[key] ?? "#AAB7C8", values: src.mw }] : [];
  });
  const chart = stackedArea(d.hours, areas, d.demand, d.now_hour, `Now ${d.clock}`,
    "Generation by source over today in megawatts, stacked hydro, solar, wind, gas and battery, with demand as a dashed line.");

  const chartLegend = h("div", { class: "legend-inline", "aria-label": "Chart legend" },
    areas.map((a) => h("span", null, h("i", { class: "swatch", style: `background: ${a.color}` }), a.name)),
    h("span", null, h("i", { class: "s2-dash", "aria-hidden": "true" }), "Demand"));

  const reserveLow = d.kpis.reserve_mw < d.kpis.reserve_rule_mw;
  const pal = PALETTES[ctx.settings().palette];
  const lines = [...colony.lines]
    .filter((l) => l.status === "in_service")
    .sort((a, b) => b.loading - a.loading)
    .slice(0, 3);

  const left = h("div", { class: "col s2-grow" },
    h("div", { class: "title-row" },
      h("h1", null, "Grid operator · cheapest dispatch"),
      h("span", { class: "badge" }, "Sample curves")),
    h("div", { class: "eyebrow" }, "Generation by source over today, MW, with demand"),
    chartLegend,
    chart,
    h("p", { class: "note" }, d.method),
  );

  const right = h("div", { class: "col s2-side-col" },
    h("div", { class: "kpis", style: "--n: 3" },
      kpi("Cost per hour", fmt(d.kpis.cost_per_hour), "credits"),
      kpi("Spare reserve", `${fmt(d.kpis.reserve_mw)} MW`, `rule ${fmt(d.kpis.reserve_rule_mw)} MW`, reserveLow ? "warn" : "good"),
      kpi("Lines at limit", String(d.kpis.lines_at_limit), "over 85 %", d.kpis.lines_at_limit > 0 ? "bad" : "")),
    h("h2", null, "Plants, cheapest first · cost per MWh, output in MW"),
    h("div", { class: "table-wrap" },
      h("table", { class: "t" },
        h("caption", { class: "s2-sr" }, "Plants in merit order with cost, maximum and current output"),
        h("thead", null, h("tr", null,
          h("th", { scope: "col", style: "width: 30%" }, "Plant"),
          h("th", { scope: "col", style: "width: 14%", class: "num", title: "Cost per MWh" }, "Cost"),
          h("th", { scope: "col", style: "width: 12%", class: "num", title: "Maximum output, MW" }, "Max"),
          h("th", { scope: "col", style: "width: 12%", class: "num", title: "Output now, MW" }, "Now"),
          h("th", { scope: "col", style: "width: 32%" }, "Note"))),
        h("tbody", null,
          [...d.plants].sort((a, b) => a.cost_per_mwh - b.cost_per_mwh).map((p) =>
            h("tr", null,
              h("td", null, h("span", { class: "s2-plant" },
                h("i", { class: "swatch", style: `background: ${SOURCE_COLORS[p.source] ?? "#AAB7C8"}`, "aria-hidden": "true" }), p.name)),
              h("td", { class: "num" }, fmt(p.cost_per_mwh)),
              h("td", { class: "num" }, fmt(p.max_mw)),
              h("td", { class: "num" }, fmt(p.now_mw)),
              h("td", { class: "muted" }, p.note)))))),
    h("h2", null, "Line limits, busiest first"),
    h("div", { class: "bars", role: "list" },
      lines.map((l) =>
        h("div", { class: "bar", role: "listitem" },
          h("span", null, `${l.id} · ${l.name}`),
          h("span", { class: "track", "aria-hidden": "true" },
            h("span", { class: "fill", style: `width: ${Math.min(100, l.loading * 100)}%; background: ${loadColor(l.loading, pal)}` })),
          h("span", { class: `val ${l.loading > 0.85 ? "bad" : ""}` }, pct(l.loading))))),
    h("p", { class: reserveLow ? "advice" : "note" }, d.advice),
    h("div", { class: "btn-row" },
      h("button", {
        class: "btn primary",
        onclick: () => toast(`Reserve rules arrive with the dispatch solver (session 3). Rule now: ${fmt(d.kpis.reserve_rule_mw)} MW.`),
      }, `Hold ${fmt(d.kpis.reserve_rule_mw)} MW reserve`),
      h("button", {
        class: "btn",
        onclick: () => toast("Day-ahead planning arrives with the dispatch solver (session 3)."),
      }, "Run tomorrow's plan")),
  );

  ctx.layer.append(bar, h("main", { class: "panel section s2-section s2-dispatch", "aria-label": "Grid operator" }, left, right), nav("dispatch"));
};

function kpi(k: string, v: string, d: string, tone = ""): HTMLElement {
  return h("div", { class: "kpi" }, h("div", { class: "k" }, k), h("div", { class: `v ${tone}` }, v), h("div", { class: "d" }, d));
}
