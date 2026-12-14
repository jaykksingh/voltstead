// Engineer view: the checks each solver must pass, with their current status.

import { api, type Checks, type Colony } from "../api.js";
import { histogram } from "../charts.js";
import type { Ctx, Screen } from "../context.js";
import { fmt, h, toast } from "../dom.js";
import { errorPanel, loadingMessage, nav, topbar, topbarFromColony } from "../hud.js";

export const engineerScreen: Screen = async (ctx: Ctx) => {
  const wait = loadingMessage("Loading the checks…");
  ctx.layer.append(wait);
  let checks: Checks;
  let colony: Colony;
  try {
    [checks, colony] = await Promise.all([api.checks(), api.colony()]);
  } catch (e) {
    if (ctx.alive()) wait.replaceWith(errorPanel((e as Error).message));
    return;
  }
  if (!ctx.alive()) return;
  wait.remove();
  ctx.map.configure({ dim: 0.55, interactive: false });

  const bar = topbar(topbarFromColony(colony, "Engineer view · checks against reference tools"));
  const section = h("main", { class: "panel section s2-section", "aria-label": "Engineer view" });
  ctx.layer.append(bar, section, nav("engineer"));

  let busy = false;
  const rerun = async () => {
    if (busy) return;
    busy = true;
    try {
      const next = await api.checks();
      if (!ctx.alive()) return;
      checks = next;
      render();
      toast(next.status === "planned" ? "Checks refreshed. The solvers are not built yet, so every check is still planned." : "Checks refreshed.");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      busy = false;
    }
  };

  const exportReport = () => {
    const blob = new Blob([JSON.stringify(checks, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: "voltstead-checks.json" });
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  function render(): void {
    const c = checks;
    const planned = c.status === "planned";
    const t = c.tick_timing;

    const targets = h("div", { class: "kpis s2-targets", style: `--n: ${c.targets.length + 1}` },
      c.targets.map((x) =>
        h("div", { class: "kpi" },
          h("div", { class: "k" }, x.name),
          h("div", { class: "v" }, x.target),
          h("div", { class: "d" }, `${x.detail} · session ${x.session}`))),
      h("div", { class: "kpi" },
        h("div", { class: "k" }, "Determinism"),
        h("div", { class: "v good" }, "Checked"),
        h("div", { class: "d mono" }, `seed ${c.determinism.seed} · ${c.determinism.checksum}`)));

    const table = h("div", { class: "table-wrap" },
      h("table", { class: "t" },
        h("caption", { class: "s2-sr" }, "AC power flow against pandapower on the MATPOWER test cases"),
        h("thead", null, h("tr", null,
          h("th", { scope: "col", style: "width: 20%" }, "Case"),
          h("th", { scope: "col", style: "width: 10%", class: "num" }, "Buses"),
          h("th", { scope: "col", style: "width: 11%", class: "num" }, "Branches"),
          h("th", { scope: "col", style: "width: 11%", class: "num" }, "Generators"),
          h("th", { scope: "col", style: "width: 16%", class: "num" }, "Voltage target, pu"),
          h("th", { scope: "col", style: "width: 16%", class: "num" }, "Angle target, rad"),
          h("th", { scope: "col", style: "width: 16%" }, "Result"))),
        h("tbody", null,
          c.power_flow.map((r) =>
            h("tr", null,
              h("td", { class: "mono" }, r.case),
              h("td", { class: "num" }, fmt(r.buses)),
              h("td", { class: "num" }, fmt(r.branches)),
              h("td", { class: "num" }, fmt(r.generators)),
              h("td", { class: "num" }, r.target_vm_pu),
              h("td", { class: "num" }, r.target_va_rad),
              h("td", null, h("span", { class: `state ${r.result === "planned" ? "planned" : "real"}` },
                r.result === "planned" ? `Planned · session ${r.session}` : r.result)))))));

    section.replaceChildren(
      h("div", { class: "col s2-grow" },
        h("div", { class: "title-row" },
          h("h1", null, "Checks against reference tools"),
          h("span", { class: `state ${planned ? "planned" : "real"}` }, planned ? "Solvers planned" : "Live results")),
        h("p", { class: "note" }, c.note),
        h("div", { class: "eyebrow" }, "Targets, each with the session that builds it"),
        targets,
        h("h2", null, "AC power flow against pandapower"),
        h("div", { class: "eyebrow" }, "MATPOWER test cases · target 1e-6 per unit and 1e-6 rad"),
        table,
        h("p", { class: "note" }, c.determinism.detail),
      ),
      h("div", { class: "col s2-side-col s2-narrow" },
        h("h2", null, "Prototype tick time"),
        h("p", { class: "note" }, t.label),
        histogram(t.counts, t.bin_width_us, "µs",
          `Histogram of ${t.runs} runs of the prototype state update. Median ${t.median_us.toFixed(1)} microseconds.`),
        h("div", { class: "kv" },
          h("span", null, "Runs"), h("span", null, fmt(t.runs)),
          h("span", null, "Median"), h("span", null, `${t.median_us.toFixed(1)} µs`),
          h("span", null, "Bin width"), h("span", null, `${fmt(t.bin_width_us)} µs`)),
        h("p", { class: "note" }, "Measured now on this machine. The grid re-solve target (under 5 ms on 3,000 buses) is checked once the solver lands."),
        h("div", { class: "btn-row" },
          h("button", { class: "btn primary", onclick: () => void rerun() }, "Run all checks"),
          h("button", { class: "btn", onclick: exportReport }, "Export report")),
      ),
    );
  }

  render();
};
