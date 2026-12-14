// Scenarios and challenges: cards with a difficulty filter; Play starts one.

import { api, type Scenario } from "../api.js";
import type { Screen } from "../context.js";
import { h, toast } from "../dom.js";
import { errorPanel } from "../hud.js";
import { busy, hexSeed, menuHeader } from "./s3shared.js";

const ORDER = ["Relaxed", "Standard", "Hard", "Engineer"];

export const scenariosScreen: Screen = async (ctx) => {
  ctx.map.configure({ dim: 0.55 });
  ctx.layer.append(menuHeader("Scenarios and challenges", "#/title", "Main menu"));
  const page = h("main", { class: "panel page", "aria-labelledby": "sc-title" });
  ctx.layer.append(page);

  let data;
  try {
    data = await api.scenarios();
  } catch (e) {
    page.append(errorPanel((e as Error).message));
    return undefined;
  }
  if (!ctx.alive()) return undefined;
  const all = data.scenarios;
  const levels = ORDER.filter((d) => all.some((s) => s.difficulty === d))
    .concat([...new Set(all.map((s) => s.difficulty))].filter((d) => !ORDER.includes(d)));

  let filter = ctx.params.get("difficulty") ?? "All";
  if (filter !== "All" && !levels.includes(filter)) filter = "All";

  const count = h("p", { class: "note", "aria-live": "polite" });
  const grid = h("div", { class: "cards", role: "list" });
  const seg = h("div", { class: "seg" }, ["All", ...levels].map((d) => {
    const input = h("input", { type: "radio", name: "sc-filter", value: d, checked: d === filter });
    input.addEventListener("change", () => { filter = d; render(); });
    return h("label", null, input, d);
  }));

  page.append(
    h("div", { class: "page-head" },
      h("h1", { id: "sc-title" }, "Pick a challenge"),
      h("span", { class: "muted" }, "Each one starts from a fixed seed, so every player gets the same island.")),
    h("fieldset", { class: "field s3-filter" }, h("legend", null, "Difficulty"), seg),
    count,
    grid,
    h("p", { class: "note" }, data.note),
  );

  function card(s: Scenario): HTMLElement {
    const play = h("button", { class: "btn primary", type: "button", "aria-label": `Play ${s.title}` }, "Play");
    play.addEventListener("click", async () => {
      try {
        const r = await busy(play, "Starting…", () => api.startScenario(s.id));
        if (!ctx.alive()) return;
        ctx.map.setColony(r.colony);
        ctx.go(r.route);
      } catch (e) {
        toast((e as Error).message, "error");
      }
    });
    return h("article", { class: "card", role: "listitem", "aria-labelledby": `sc-${s.id}` },
      h("span", { class: `diff ${s.difficulty}` }, s.difficulty),
      h("h2", { id: `sc-${s.id}` }, s.title),
      h("p", { class: "s3-summary" }, s.summary),
      h("div", { class: "goal" }, h("strong", null, "Goal: "), s.goal),
      h("div", { class: "s3-meta" },
        h("span", { class: "muted" }, "Seed"), h("span", { class: "mono" }, hexSeed(s.seed)),
        h("span", { class: "muted" }, "Best result"), h("span", { class: "muted" }, "not played yet")),
      play,
    );
  }

  function render() {
    const shown = all.filter((s) => filter === "All" || s.difficulty === filter);
    count.textContent = `${shown.length} of ${all.length} scenarios shown`;
    grid.replaceChildren(...shown.map(card));
  }
  render();
  return undefined;
};
