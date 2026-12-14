// Build line: pick two substations, compare voltage levels, preview the
// corridor flow and build.

import { api, type Colony, type Line, type Quote } from "../api.js";
import type { Screen } from "../context.js";
import { fmt, h, pct, toast } from "../dom.js";
import { errorPanel, legend, nav, topbar, topbarFromColony } from "../hud.js";
import { loadColor, PALETTES } from "../settings.js";
import { busy } from "./s3shared.js";

/** The capacities the server accepts, with the voltage level each stands for. */
type Rating = 64 | 128 | 256;
const LEVELS: { kv: number; mw: Rating }[] = [
  { kv: 33, mw: 64 },
  { kv: 66, mw: 128 },
  { kv: 132, mw: 256 },
];

interface PreviewRow { line: Line | null; label: string; now: number | null; after: number | null }

/** Lines touched by the new line, with their loading now and after the build. */
function previewRows(c: Colony, from: string, to: string, newCap: number, newId: string): PreviewRow[] {
  const live = c.lines.filter((l) => l.status === "in_service");
  const corridor = live.filter((l) => (l.from === from && l.to === to) || (l.from === to && l.to === from));
  const corridorFlow = corridor.reduce((sum, l) => sum + Math.abs(l.flow_mw), 0);
  const corridorCap = corridor.reduce((sum, l) => sum + l.capacity_mw, 0);
  // Lines in one corridor share its flow in proportion to capacity, so each
  // ends at the same loading: corridor flow over corridor capacity.
  const shared = corridor.length ? corridorFlow / (corridorCap + newCap) : null;
  const touching = live
    .filter((l) => l.from === from || l.to === from || l.from === to || l.to === to)
    .sort((a, b) => b.loading - a.loading);
  const rows: PreviewRow[] = touching.map((l) => ({
    line: l,
    label: l.name,
    now: l.loading,
    after: corridor.includes(l) ? shared : null,
  }));
  rows.splice(corridor.length ? 1 : 0, 0, { line: null, label: `${newId} · new line`, now: null, after: shared });
  return rows.slice(0, 5);
}

function nextLineId(c: Colony): string {
  const n = c.lines.map((l) => Number(l.id.replace(/^L/, ""))).filter((x) => Number.isFinite(x));
  return `L${Math.max(0, ...n) + 1}`;
}

export const buildLineScreen: Screen = async (ctx) => {
  let colony: Colony;
  try {
    colony = await api.colony();
  } catch (e) {
    ctx.layer.append(errorPanel((e as Error).message));
    return undefined;
  }
  if (!ctx.alive()) return undefined;
  const map = ctx.map;
  map.setColony(colony);

  const subs = colony.substations;
  const known = (id: string | null) => (id && subs.some((s) => s.id === id) ? id : null);
  let from = known(ctx.params.get("from"));
  let to = known(ctx.params.get("to"));
  if (to === from) to = null;
  let cap: Rating = LEVELS.find((lv) => String(lv.mw) === ctx.params.get("capacity"))?.mw ?? 128;
  let quotes: Partial<Record<Rating, Quote>> = {};
  let request = 0;
  const subName = (id: string | null) => subs.find((s) => s.id === id)?.name ?? "";

  // Hint strip at the top centre.
  const hint = h("div", { class: "panel s3-hint", role: "status", "aria-live": "polite" });

  // Inspector panel.
  const fromSel = h("select", { id: "bl-from", class: "s3-select" });
  const toSel = h("select", { id: "bl-to", class: "s3-select" });
  for (const [sel, placeholder] of [[fromSel, "Pick a substation"], [toSel, "Pick a substation"]] as const) {
    sel.append(h("option", { value: "" }, placeholder), ...subs.map((s) => h("option", { value: s.id }, `${s.id} · ${s.name}`)));
  }
  fromSel.addEventListener("change", () => { from = fromSel.value || null; if (to === from) to = null; update(); });
  toSel.addEventListener("change", () => { to = toSel.value || null; if (to === from) to = null; update(); });

  const title = h("h1");
  const levelBox = h("div", { class: "s3-levels" });
  const levels = h("fieldset", { class: "field s3-levelset" }, h("legend", null, "Voltage level"), levelBox);
  const facts = h("div", { class: "kv s3-facts4" });
  const previewBody = h("tbody");
  const previewNote = h("p", { class: "note" });
  const preview = h(
    "div",
    { class: "s3-preview" },
    h("div", { class: "eyebrow" }, "Power-flow preview"),
    h("table", { class: "t s3-tight" },
      h("caption", { class: "s3-sr" }, "Line loading now and after the build"),
      h("thead", null, h("tr", null,
        h("th", { scope: "col", style: "width: 56%" }, "Line"),
        h("th", { scope: "col", class: "num", style: "width: 22%" }, "Now"),
        h("th", { scope: "col", class: "num", style: "width: 22%" }, "After"))),
      previewBody),
    previewNote,
  );
  const buildBtn = h("button", { class: "btn primary", type: "button" }, "Build");
  const cancel = h("a", { class: "btn", href: "#/colony" }, "Cancel");
  const panel = h(
    "aside",
    { class: "panel inspector s3-build", "aria-label": "New line" },
    h("div", { class: "s3-body" },
      h("div", { class: "eyebrow" }, "New line"),
      title,
      h("div", { class: "s3-pair" },
        h("div", { class: "field" }, h("label", { for: "bl-from" }, "From"), fromSel),
        h("div", { class: "field" }, h("label", { for: "bl-to" }, "To"), toSel)),
      levels,
      facts,
      preview),
    h("div", { class: "btn-row s3-foot" }, cancel, buildBtn),
  );

  ctx.layer.append(topbar(topbarFromColony(colony)), hint, panel, legend(ctx.settings()), nav("colony"));

  function renderHint() {
    const steps = !from
      ? ["Placing line", "Click the substation where the line starts"]
      : !to
        ? ["Placing line", `From ${subName(from)} substation · click a substation to finish`]
        : ["Line placed", `${subName(from)} to ${subName(to)} · check the preview, then build`];
    hint.replaceChildren(h("strong", null, steps[0]), h("span", null, steps[1]), h("span", { class: "muted" }, "Esc cancels"));
  }

  function renderLevels() {
    levelBox.replaceChildren(...LEVELS.map((lv) => {
      const q = quotes[lv.mw];
      const input = h("input", { type: "radio", name: "bl-level", value: String(lv.mw), checked: lv.mw === cap });
      input.addEventListener("change", () => { cap = lv.mw; renderQuote(); });
      return h("label", null, input,
        h("span", { class: "s3-lv" }, `${lv.kv} kV`),
        h("span", { class: "muted" }, `${lv.mw} MW`),
        h("span", { class: "mono s3-cost" }, q ? fmt(q.cost) : "–"));
    }));
  }

  function renderQuote() {
    const q = quotes[cap];
    const pal = PALETTES[ctx.settings().palette];
    renderLevels();
    title.textContent = from && to ? `${subName(from)} to ${subName(to)}` : "Pick two substations";
    if (!q || !from || !to) {
      facts.replaceChildren(h("span", null, "Credits"), h("span", null, fmt(colony.credits)));
      previewBody.replaceChildren(h("tr", null, h("td", { colspan: 3, class: "muted" }, "Pick both ends to see the preview.")));
      previewNote.textContent = "";
      buildBtn.disabled = true;
      buildBtn.textContent = "Build";
      return;
    }
    facts.replaceChildren(
      h("span", null, "Length"), h("span", null, `${q.length_km.toFixed(1)} km`),
      h("span", null, "Capacity"), h("span", null, `${fmt(q.capacity_mw)} MW`),
      h("span", null, "Cost"), h("span", { class: q.affordable ? "" : "bad" }, fmt(q.cost)),
      h("span", null, "Credits after"), h("span", null, fmt(colony.credits - q.cost)),
    );
    const cell = (v: number | null) =>
      v === null
        ? h("td", { class: "num muted" }, "—")
        : h("td", { class: "num" }, h("span", { class: "s3-dot", style: `background: ${loadColor(v, pal)}` }), pct(v));
    previewBody.replaceChildren(...previewRows(colony, from, to, q.capacity_mw, nextLineId(colony)).map((r) =>
      h("tr", null,
        h("td", null, r.line ? h("span", null, h("span", { class: "mono" }, r.line.id), ` ${r.label}`) : h("span", { class: "warn" }, r.label)),
        cell(r.now),
        cell(r.after))));
    previewNote.textContent = q.parallel
      ? `${q.flow_note} Other lines keep their loading until the power-flow solver lands.`
      : q.flow_note;
    buildBtn.disabled = !q.affordable;
    buildBtn.textContent = q.affordable ? `Build · ${fmt(q.cost)}` : "Not enough credits";
  }

  async function update() {
    fromSel.value = from ?? "";
    toSel.value = to ?? "";
    map.configure({ buildFrom: from, buildTo: to });
    renderHint();
    quotes = {};
    renderQuote();
    if (!from || !to) return;
    const mine = ++request;
    try {
      const got = await Promise.all(LEVELS.map((lv) => api.quote(from as string, to as string, lv.mw)));
      if (mine !== request || !ctx.alive()) return;
      quotes = {};
      LEVELS.forEach((lv, i) => { quotes[lv.mw] = got[i]; });
      renderQuote();
    } catch (e) {
      if (mine === request) toast((e as Error).message, "error");
    }
  }

  buildBtn.addEventListener("click", async () => {
    if (!from || !to) return;
    try {
      const r = await busy(buildBtn, "Building…", () => api.buildLine(from as string, to as string, cap));
      if (!ctx.alive()) return;
      map.setColony(r.colony);
      toast(`${r.built} built: ${subName(from)} to ${subName(to)}.`);
      ctx.go(`#/colony?select=${r.built}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  });

  map.configure({ interactive: true, buildMode: true, dim: 0 });
  map.onPick = (p) => {
    if (p?.kind !== "sub") return;
    if (!from || (from && to)) {
      if (from && to && p.id !== from) to = p.id;
      else { from = p.id; to = null; }
    } else if (p.id !== from) {
      to = p.id;
    }
    void update();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    if (to) to = null;
    else if (from) from = null;
    else { ctx.go("#/colony"); return; }
    void update();
  };
  window.addEventListener("keydown", onKey);
  void update();

  return () => {
    window.removeEventListener("keydown", onKey);
    request++;
  };
};
