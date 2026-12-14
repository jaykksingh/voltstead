// Frequency: the first minute after a plant trips, and who covered the loss.

import { api, type Colony, type Frequency } from "../api.js";
import { lineChart } from "../charts.js";
import type { Ctx, Screen } from "../context.js";
import { fmt, h, toast } from "../dom.js";
import { errorPanel, loadingMessage, nav, topbar } from "../hud.js";
import { SOURCE_COLORS } from "../settings.js";

export const frequencyScreen: Screen = async (ctx: Ctx) => {
  const wait = loadingMessage("Loading the frequency event…");
  ctx.layer.append(wait);
  let f: Frequency;
  let colony: Colony;
  try {
    [f, colony] = await Promise.all([api.frequency(), api.colony()]);
  } catch (e) {
    if (ctx.alive()) wait.replaceWith(errorPanel((e as Error).message));
    return;
  }
  if (!ctx.alive()) return;
  wait.remove();
  ctx.map.configure({ dim: 0.55, interactive: false });

  const bar = topbar({
    subtitle: `${colony.name} · Day ${colony.day} · ${f.clock.slice(0, 5)}`,
    credits: colony.credits,
    demand: f.load_after_mw,
    supply: f.load_after_mw,
    frequency: f.settle_hz,
  });

  const stage1 = f.stages.find((s) => s.triggered);
  const xMax = Math.ceil(Math.max(...f.curve.map((p) => p[0])) / 10) * 10;
  const chart = lineChart(
    f.curve, 48.95, 50.1, xMax,
    [
      { value: f.alarm_hz, color: "#FFD9A0", label: `Alarm ${f.alarm_hz.toFixed(1)} Hz` },
      ...(stage1 ? [{ value: stage1.hz, color: "#FF8A80", label: `Load shedding ${stage1.hz.toFixed(1)} Hz`, below: true }] : []),
    ],
    { x: f.nadir.t, y: f.nadir.hz, label: `Lowest ${f.nadir.hz.toFixed(2)} Hz at ${f.nadir.t.toFixed(1)} s` },
    `Grid frequency in hertz over the first ${xMax} seconds after the trip. Lowest point ${f.nadir.hz.toFixed(2)} Hz at ${f.nadir.t.toFixed(1)} seconds, settling at ${f.settle_hz.toFixed(2)} Hz.`,
  );

  const coverTotal = f.cover.reduce((a, c) => a + c.mw, 0);
  const maxCover = Math.max(1, ...f.cover.map((c) => c.mw));

  const left = h("div", { class: "col s2-grow" },
    h("div", { class: "title-row" },
      h("h1", null, f.event),
      h("span", { class: "badge" }, "Sample event")),
    h("div", { class: "eyebrow" }, `Grid frequency in the first minute after ${f.clock}, Hz`),
    chart,
    h("div", { class: "kpis", style: "--n: 4" },
      kpi("Lowest point", `${f.nadir.hz.toFixed(2)} Hz`, `at ${f.nadir.t.toFixed(1)} s`),
      kpi("Settles at", `${f.settle_hz.toFixed(2)} Hz`, "after 60 s"),
      kpi("Load before", `${fmt(f.load_before_mw)} MW`, "at the trip"),
      kpi("Load after", `${fmt(f.load_after_mw)} MW`, `${fmt(f.shed_mw)} MW shed`)),
    h("p", { class: "note" }, f.note),
  );

  const right = h("div", { class: "col s2-side-col" },
    h("h2", null, `Who covered the ${fmt(f.lost_mw)} MW`),
    h("div", { class: "bars", role: "list" },
      f.cover.map((c) =>
        h("div", { class: "bar", role: "listitem" },
          h("span", null, c.name),
          h("span", { class: "track", "aria-hidden": "true" },
            h("span", { class: "fill", style: `width: ${(c.mw / maxCover) * 100}%; background: ${SOURCE_COLORS[c.kind] ?? "#AAB7C8"}` })),
          h("span", { class: "val" }, `${fmt(c.mw)} MW`)))),
    h("p", { class: "note" }, `Total ${fmt(coverTotal)} MW.`),
    h("h2", null, "Under-frequency load shedding"),
    h("div", { class: "table-wrap" },
      h("table", { class: "t" },
        h("caption", { class: "s2-sr" }, "Load-shedding stages, their trigger frequency, share of load and status"),
        h("thead", null, h("tr", null,
          h("th", { scope: "col", style: "width: 26%" }, "Shedding"),
          h("th", { scope: "col", style: "width: 20%" }, "At"),
          h("th", { scope: "col", style: "width: 16%", class: "num" }, "Load"),
          h("th", { scope: "col", style: "width: 38%" }, "Status"))),
        h("tbody", null,
          f.stages.map((st) =>
            h("tr", null,
              h("td", null, st.name),
              h("td", { class: "mono" }, `${st.hz.toFixed(1)} Hz`),
              h("td", { class: "num" }, `${st.percent} %`),
              h("td", { class: st.triggered ? "bad" : "muted" },
                st.triggered ? `Triggered · ${fmt(f.shed_mw)} MW` : "Not reached")))))),
    h("p", { class: "advice" }, f.lesson),
    h("div", { class: "btn-row" },
      h("button", {
        class: "btn primary",
        onclick: () => toast("Reserve targets arrive with the dispatch solver (session 3)."),
      }, `Reserve at least ${fmt(f.lost_mw)} MW`),
      h("a", { class: "btn", href: "#/dispatch" }, "Open grid operator")),
  );

  ctx.layer.append(bar, h("main", { class: "panel section s2-section", "aria-label": "Frequency after a plant trip" }, left, right), nav("frequency"));
};

function kpi(k: string, v: string, d: string): HTMLElement {
  return h("div", { class: "kpi" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v), h("div", { class: "d" }, d));
}
