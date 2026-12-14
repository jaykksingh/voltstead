// Blackout: the cascade that islanded the east side, and the restore steps.

import { api, type Blackout, type Colony } from "../api.js";
import type { Ctx, Screen } from "../context.js";
import { fmt, h, icon, toast } from "../dom.js";
import { errorPanel, legend, loadingMessage, nav, topbar } from "../hud.js";
import type { LineOverride } from "../map.js";

const WARN_ICON = "M12 3l10 18H2zM12 10v5M12 18v.5";
const OK_ICON = "M5 12l5 5 9-10";

function overrides(b: Blackout): Map<string, LineOverride> {
  return new Map(b.lines.map((l) => [l.id, { status: l.status, loading: l.loading }]));
}

export const blackoutScreen: Screen = async (ctx: Ctx) => {
  const wait = loadingMessage("Loading the blackout…");
  ctx.layer.append(wait);
  let data: Blackout;
  let colony: Colony;
  try {
    [data, colony] = await Promise.all([api.blackout(), api.colony()]);
  } catch (e) {
    if (ctx.alive()) wait.replaceWith(errorPanel((e as Error).message));
    return;
  }
  if (!ctx.alive()) return;
  wait.remove();
  ctx.map.setColony(colony);

  let bar: HTMLElement = h("div");
  const banner = h("div", { class: "panel alert s2-banner", role: "status" });
  const stepsPanel = h("section", { class: "panel s2-side s2-left", "aria-labelledby": "s2-restore-h" });
  const eventsPanel = h("section", { class: "panel s2-side s2-right", "aria-labelledby": "s2-events-h" });
  ctx.layer.append(bar, banner, stepsPanel, eventsPanel, legend(ctx.settings()), nav("blackout"));

  let busy = false;
  const act = async (reset: boolean) => {
    if (busy) return;
    busy = true;
    try {
      const next = await api.restore(reset);
      if (!ctx.alive()) return;
      render(next);
      if (next.restored) toast("Grid restored. Every district has power again.");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      busy = false;
    }
  };

  function render(b: Blackout): void {
    data = b;
    ctx.map.configure({ overrides: overrides(b), darkArea: b.restored ? null : b.dark_area, dim: 0, interactive: false });

    const nb = topbar({
      subtitle: `${colony.name} · Day ${colony.day} · ${b.clock}`,
      credits: colony.credits,
      demand: b.load_mw,
      supply: b.generation_mw,
      frequency: b.frequency_hz,
    });
    bar.replaceWith(nb);
    bar = nb;

    banner.classList.toggle("ok", b.restored);
    banner.replaceChildren(
      icon(b.restored ? OK_ICON : WARN_ICON),
      h("span", null, b.restored ? "Grid restored · all districts back on" : b.headline),
    );
    if (!b.restored && b.people_dark > 0) {
      banner.append(h("span", { class: "s2-dark mono" }, `${fmt(b.people_dark)} people dark`));
    }

    const stateLabel = { done: "Done", now: "Now", next: "Next" } as const;
    stepsPanel.replaceChildren(
      h("h2", { id: "s2-restore-h" }, "Restore the grid"),
      h("p", { class: "note" }, "Bring load back in steps so frequency stays above 49.5 Hz."),
      h("ol", { class: "steps" },
        b.steps.map((st, i) =>
          h("li", { "aria-current": st.state === "now" ? "step" : null },
            h("span", { class: "n mono" }, String(i + 1)),
            h("span", { class: "txt" }, st.text),
            h("span", { class: `state ${st.state}` }, stateLabel[st.state])))),
      b.action
        ? h("button", { class: "btn primary", onclick: () => void act(false) }, b.action)
        : h("button", { class: "btn", onclick: () => void act(true) }, "Replay the blackout"),
    );

    eventsPanel.replaceChildren(
      h("h2", { id: "s2-events-h" }, "What happened"),
      h("ol", { class: "events" },
        b.events.map((ev) =>
          h("li", null, h("span", { class: "t" }, ev.t), h("span", { class: ev.kind }, ev.text)))),
      h("p", { class: "note" }, b.note),
    );
  }

  render(data);
  return () => {
    ctx.map.configure({ overrides: null, darkArea: null });
  };
};
