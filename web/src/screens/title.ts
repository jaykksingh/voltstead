// Title screen and main menu over a dimmed view of the current colony.

import { api, type Colony } from "../api.js";
import type { Screen } from "../context.js";
import { fmt, h, icon } from "../dom.js";

const ICONS = {
  play: "M8 5v14l11-7z",
  plus: "M12 5v14M5 12h14",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  folder: "M3 7h6l2 2h10v10H3z",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1",
  book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5",
};

export const titleScreen: Screen = async (ctx) => {
  ctx.map.configure({ dim: 0.55, interactive: false });

  let colony: Colony | null = ctx.map.getColony();
  if (!colony) {
    try {
      colony = await api.colony();
    } catch {
      colony = null;
    }
    if (!ctx.alive()) return;
    if (colony) ctx.map.setColony(colony);
  }

  const item = (label: string, d: string, hash: string, hint?: string, primary = false) =>
    h(
      "a",
      { class: `btn${primary ? " primary" : ""}`, href: hash },
      icon(d),
      label,
      hint ? h("span", { class: "hint" }, hint) : null,
    );

  const menu = h(
    "nav",
    { class: "menu", "aria-label": "Main menu" },
    colony ? item("Continue", ICONS.play, "#/colony", `${colony.name} · Day ${colony.day}`, true) : null,
    item("New colony", ICONS.plus, "#/new", undefined, !colony),
    item("Tutorial", ICONS.book, "#/tutorial"),
    item("Scenarios", ICONS.flag, "#/scenarios"),
    item("Load game", ICONS.folder, "#/saves"),
    item("Settings", ICONS.gear, "#/settings"),
  );

  const card = h(
    "section",
    { class: "panel title-card s1-title", "aria-labelledby": "s1-wordmark" },
    h("h1", { class: "wordmark", id: "s1-wordmark" }, "Voltstead"),
    h(
      "p",
      { class: "tagline" },
      "Build an island colony and keep its lights on. Lines, plants and relays behave like a real power grid.",
    ),
    menu,
    h("p", { class: "footer-note" }, "Version 0.1 · runs offline · deterministic simulation core · grid values are sample data"),
  );

  ctx.layer.append(h("div", { class: "scrim", "aria-hidden": "true" }), card);
  if (colony) ctx.layer.append(lastSession(colony));

  // Focus the first menu entry so the menu works from the keyboard at once.
  (menu.querySelector("a") as HTMLElement | null)?.focus();
  return undefined;
};

function lastSession(c: Colony): HTMLElement {
  const capacity = c.plants.reduce((sum, p) => sum + p.capacity_mw, 0);
  const tripped = c.lines.filter((l) => l.status === "tripped").length;
  return h(
    "aside",
    { class: "panel facts", "aria-label": "Last session" },
    h("div", { class: "eyebrow" }, "Last session"),
    h("h2", { class: "s1-facts-title" }, `${c.name} · Day ${c.day}`),
    h(
      "div",
      { class: "kv" },
      h("span", null, "People"), h("span", null, fmt(c.population)),
      h("span", null, "Plants"), h("span", null, `${c.plants.length} · ${fmt(capacity)} MW`),
      h("span", null, "Lines"), h("span", null, tripped > 0 ? `${c.lines.length} · ${tripped} tripped` : String(c.lines.length)),
      h("span", null, "Spare reserve"), h("span", null, `${fmt(c.totals.reserve_mw)} MW`),
      h("span", null, "Clock"), h("span", null, c.clock),
    ),
    h("p", { class: "note" }, `Seed ${c.seed}. The same seed always rebuilds the same island.`),
  );
}
