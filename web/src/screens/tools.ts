// Placement panels for the colony toolbar: houses, factories, plants,
// substations and the bulldozer. The panel renders into the inspector, the
// map shows a ghost at the cursor, and every position is priced by the server
// (GET /api/build/quote) before it can be placed (POST /api/build).

import { api, ApiError, type BuildQuote, type Colony } from "../api.js";
import type { Ctx } from "../context.js";
import { fmt, h, icon, s } from "../dom.js";
import { loadColor, PALETTES } from "../settings.js";

export type ToolId = "house" | "factory" | "solar" | "wind" | "hydro" | "gas" | "battery" | "substation" | "bulldoze";

const OK = "#7EE2A0";
const BAD = "#FF5A4E";
const INK = "#0B1220";

type Option =
  | { kind: "seg"; name: string; label: string; choices: [string, string][]; value: string }
  | { kind: "range"; name: string; label: string; min: number; max: number; step: number; value: number; unit: string; each?: number };

interface ToolDef {
  title: string;
  blurb: string;
  icon: string;
  options: () => Option[];
  /** Builds the opt query value from the option values. */
  opt: (v: Record<string, string>) => string | undefined;
  /** Ghost footprint in world units. */
  size: [number, number];
}

const TOOLS: Record<ToolId, ToolDef> = {
  house: {
    title: "Houses",
    blurb: "Zone a block of homes. Homes draw most of their power in the evening peak.",
    icon: "M4 11l8-7 8 7v9H4z",
    options: () => [{ kind: "seg", name: "size", label: "Block size", value: "M", choices: [["S", "S · 12 homes"], ["M", "M · 24 homes"], ["L", "L · 48 homes"]] }],
    opt: (v) => v.size,
    size: [60, 40],
  },
  factory: {
    title: "Factory",
    blurb: "Industry draws a flat load all day and needs a strong line nearby.",
    icon: "M3 20V10l6 4V10l6 4V6h5v14z",
    options: () => [{ kind: "seg", name: "type", label: "Factory type", value: "mill", choices: [["workshop", "Workshop · 2 MW"], ["mill", "Mill · 6 MW"], ["smelter", "Smelter · 18 MW"]] }],
    opt: (v) => v.type,
    size: [30, 22],
  },
  solar: {
    title: "Solar farm",
    blurb: "Free power at midday and none after dark. Flat, sunny ground works best.",
    icon: "M3 15l3-9h12l3 9zM8 6l-1 9M16 6l1 9M4 10h16",
    options: () => [{ kind: "range", name: "mw", label: "Size", min: 5, max: 40, step: 5, value: 20, unit: "MW" }],
    opt: (v) => v.mw,
    size: [44, 30],
  },
  wind: {
    title: "Wind turbines",
    blurb: "Steadier and stronger on hills and near the coast, but it comes and goes.",
    icon: "M12 12v9M12 12V4M12 12l7 4M12 12l-7 4",
    options: () => [{ kind: "range", name: "turbines", label: "Turbines", min: 1, max: 12, step: 1, value: 6, unit: "× 4 MW", each: 4 }],
    opt: (v) => v.turbines,
    size: [40, 40],
  },
  hydro: {
    title: "Hydro dam",
    blurb: "Firm, cheap power that can respond in seconds. Only on marked river sites.",
    icon: "M12 3c4 6 6 9 6 12a6 6 0 0 1-12 0c0-3 2-6 6-12z",
    options: () => [],
    opt: () => undefined,
    size: [34, 14],
  },
  gas: {
    title: "Gas plant",
    blurb: "Runs whenever it is needed and holds spinning reserve, but burns fuel.",
    icon: "M4 20V11h8v9M12 20V7h4v13M16 20h4V13h-4",
    options: () => [],
    opt: () => undefined,
    size: [32, 24],
  },
  battery: {
    title: "Battery",
    blurb: "Stores midday energy for the evening and answers a trip in under a second.",
    icon: "M6 7h12v13H6zM10 4h4v3M9 12h6M12 9v6",
    options: () => [
      { kind: "range", name: "mw", label: "Power", min: 20, max: 60, step: 10, value: 40, unit: "MW" },
      { kind: "range", name: "mwh", label: "Energy", min: 40, max: 240, step: 20, value: 160, unit: "MWh" },
    ],
    opt: (v) => `${v.mw}:${v.mwh}`,
    size: [24, 16],
  },
  substation: {
    title: "Substation",
    blurb: "Joins lines and steps voltage down for nearby load. A second path relieves a busy line.",
    icon: "M4 6h16v12H4zM9 10l3 3 3-3",
    options: () => [
      { kind: "seg", name: "kv", label: "Voltage", value: "66", choices: [["33", "33 kV"], ["66", "66 kV"], ["132", "132 kV"]] },
      { kind: "seg", name: "tx", label: "Transformers", value: "2", choices: [["1", "1 × 60 MVA"], ["2", "2 × 60 MVA"]] },
    ],
    opt: (v) => `${v.kv}:${v.tx}`,
    size: [18, 18],
  },
  bulldoze: {
    title: "Bulldoze",
    blurb: "Click any building, line or empty substation. You get half its cost back.",
    icon: "M3 17h14l3-5H8zM8 12V7h6",
    options: () => [],
    opt: () => undefined,
    size: [22, 22],
  },
};

const RIVER_SITES = [1, 3, 5];
const SITE_RADIUS = 30;
const SERVICE_RADIUS = 60;

function signed(n: number): string {
  return `${n >= 0 ? "+" : "−"}${fmt(Math.abs(n))}`;
}

function effectValue(v: number, unit: string): string {
  return unit === "Hz" ? `${v.toFixed(2)} Hz` : unit === "%" ? `${Math.round(v)} %` : `${fmt(v)} ${unit}`;
}

export function openTool(ctx: Ctx, tool: ToolId, host: HTMLElement): () => void {
  const def = TOOLS[tool];
  const map = ctx.map;
  const palette = () => PALETTES[ctx.settings().palette];
  const values: Record<string, string> = {};
  const options = def.options();
  for (const o of options) values[o.name] = String(o.value);

  let open = true;
  /** The clicked site, in world units; hover quotes are used until then. */
  let site: { x: number; y: number } | null = null;
  let quote: BuildQuote | null = null;
  let quoteAt: { x: number; y: number } | null = null;
  let seq = 0;
  let busy = false;
  let confirming = false;
  let lastHover = "";

  const colony = (): Colony | null => map.getColony();
  const opt = () => def.opt(values);

  async function fetchQuote(at: { x: number; y: number }, fixed: boolean): Promise<void> {
    const n = ++seq;
    try {
      const q = await api.buildQuote(tool, clamp01(at.x / 1280), clamp01(at.y / 720), opt());
      if (!open || n !== seq) return;
      quote = q;
      quoteAt = at;
      if (fixed) confirming = false;
      render();
    } catch (e) {
      if (!open || n !== seq) return;
      quote = null;
      render(e instanceof ApiError ? e.message : "The quote could not be loaded.");
    }
  }

  // Hover: price the spot under the cursor a few times a second, until a
  // site is clicked.
  const timer = window.setInterval(() => {
    if (site || busy) return;
    const p = map.pointerWorld();
    if (!p) return;
    const key = `${Math.round(p.x / 4)},${Math.round(p.y / 4)}|${opt() ?? ""}`;
    if (key === lastHover) return;
    lastHover = key;
    void fetchQuote(p, false);
  }, 200);

  map.onClickWorld = (x, y) => {
    if (busy) return;
    site = { x, y };
    void fetchQuote(site, true);
  };

  map.overlay = (g, time) => {
    const c = colony();
    if (c) drawToolOverlay(g, tool, c);
    const at = site ?? map.pointerWorld();
    if (!at) return;
    const known = quote && quoteAt && Math.hypot(quoteAt.x - at.x, quoteAt.y - at.y) < 8 ? quote : null;
    const valid = known ? known.valid : true;
    const color = valid ? OK : BAD;
    if (tool === "substation") ring(g, at.x, at.y, SERVICE_RADIUS, color, [6, 5]);
    if (tool === "bulldoze" && known?.target && c) drawTarget(g, c, known.target, time);
    drawGhost(g, def, tool, at.x, at.y, color, site !== null);
    if (known && !known.valid && known.reason) chip(g, at.x + def.size[0] / 2 + 8, at.y - def.size[1] / 2 - 6, known.reason);
  };

  function setValue(name: string, v: string): void {
    values[name] = v;
    lastHover = "";
    if (site) void fetchQuote(site, true);
    else render();
  }

  async function place(): Promise<void> {
    if (!site || !quote?.valid || busy) return;
    busy = true;
    render();
    try {
      const r = await api.build(tool, clamp01(site.x / 1280), clamp01(site.y / 720), opt());
      if (!open) return;
      host.dispatchEvent(new CustomEvent("tool-built", { detail: r.colony }));
    } catch (e) {
      if (!open) return;
      busy = false;
      confirming = false;
      render(e instanceof ApiError ? e.message : "The build failed.");
    }
  }

  function render(error?: string): void {
    if (!open) return;
    const q = quote;
    const parts: (HTMLElement | null)[] = [];

    parts.push(
      h("div", { class: "tool-head" },
        h("span", { class: "tool-icon" }, icon(def.icon)),
        h("div", null, h("h1", null, def.title), h("p", { class: "note" }, def.blurb)),
      ),
    );

    for (const o of options) parts.push(optionControl(o, values[o.name] ?? String(o.value), setValue));

    if (!q) {
      parts.push(h("p", { class: "tool-status" }, error ?? (tool === "bulldoze" ? "Click what you want to remove." : "Move over the map to check a site, then click to choose it.")));
    } else {
      if (!q.valid && q.reason) {
        parts.push(h("p", { class: "tool-reason", role: "alert" }, icon("M12 3l10 18H2zM12 10v5M12 18v.5"), q.reason));
      } else if (!site) {
        parts.push(h("p", { class: "tool-status" }, "Click to choose this site."));
      }
      if (error) parts.push(h("p", { class: "tool-reason", role: "alert" }, error));

      parts.push(h("dl", { class: "tool-figs" }, ...q.figures.flatMap((f) => [h("dt", null, f.k), h("dd", null, f.v)])));

      if (q.curve) parts.push(curve(q.curve));

      if (q.effect.length) {
        const pal = palette();
        parts.push(
          h("div", { class: "tool-effect" },
            h("div", { class: "tool-effect-head" }, h("h2", null, "Grid effect"), h("span", { class: "tag" }, "Preview · sample")),
            h("table", { class: "t" },
              h("thead", null, h("tr", null,
                h("th", { scope: "col", style: "width:52%" }, "Item"),
                h("th", { scope: "col", style: "width:24%" }, "Now"),
                h("th", { scope: "col", style: "width:24%" }, "After"),
              )),
              h("tbody", null, ...q.effect.map((e) =>
                h("tr", null,
                  h("th", { scope: "row" }, e.loading ? swatch(loadColor(e.after / 100, pal)) : null, e.label),
                  h("td", { class: "num" }, effectValue(e.before, e.unit)),
                  h("td", { class: `num ${e.loading && e.after > 100 ? "over" : ""}` }, effectValue(e.after, e.unit)),
                ),
              )),
            ),
          ),
        );
      }

      if (q.warning) {
        parts.push(h("p", { class: tool === "bulldoze" && q.warning.includes("trip") ? "tool-danger" : "advice tool-warn" }, q.warning));
      }

      parts.push(
        h("dl", { class: "tool-cost" },
          h("dt", null, tool === "bulldoze" ? "Refund" : "Cost"),
          h("dd", null, tool === "bulldoze" ? signed(q.refund) : fmt(q.cost)),
          h("dt", null, "Credits after"),
          h("dd", null, fmt(q.credits_after)),
        ),
      );
    }

    const ready = site !== null && q?.valid === true && !busy;
    let actions: HTMLElement;
    if (tool === "bulldoze" && confirming && ready) {
      actions = h("div", { class: "tool-confirm", role: "group", "aria-label": "Confirm demolition" },
        h("p", null, `Demolish ${q?.target ?? "this"}? This can't be undone.`),
        h("div", { class: "btn-row" },
          h("button", { class: "btn danger", type: "button", onclick: () => void place() }, "Confirm demolish"),
          h("button", { class: "btn", type: "button", onclick: () => { confirming = false; render(); } }, "Keep it"),
        ),
      );
    } else {
      const primary = h("button", {
        class: `btn ${tool === "bulldoze" ? "danger" : "primary"}`,
        type: "button",
        disabled: !ready,
        onclick: () => {
          if (tool === "bulldoze") { confirming = true; render(); } else void place();
        },
      }, busy ? "Building…" : tool === "bulldoze" ? "Demolish" : "Place");
      actions = h("div", { class: "btn-row" },
        primary,
        h("button", { class: "btn", type: "button", onclick: () => host.dispatchEvent(new CustomEvent("tool-close")) }, "Cancel"),
      );
    }
    parts.push(actions);
    parts.push(h("p", { class: "note tool-hint" }, "Esc to cancel", q ? ` · ${q.note}` : ""));

    host.replaceChildren(...parts.filter((p): p is HTMLElement => p !== null));
  }

  render();

  return () => {
    open = false;
    window.clearInterval(timer);
    map.onClickWorld = null;
    map.overlay = null;
  };
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function swatch(color: string): HTMLElement {
  return h("span", { class: "tool-swatch", style: `background:${color}`, "aria-hidden": "true" });
}

function optionControl(o: Option, value: string, set: (name: string, v: string) => void): HTMLElement {
  if (o.kind === "seg") {
    return h("fieldset", { class: "field tool-field" },
      h("legend", null, o.label),
      h("div", { class: "seg" }, ...o.choices.map(([v, label]) =>
        h("label", null,
          h("input", { type: "radio", name: `tool-${o.name}`, value: v, checked: v === value, onchange: () => set(o.name, v) }),
          label,
        ),
      )),
    );
  }
  const id = `tool-${o.name}`;
  const n = Number(value);
  const shown = o.each ? `${n} ${o.unit} = ${n * o.each} MW` : `${n} ${o.unit}`;
  const out = h("output", { for: id, class: "tool-out" }, shown);
  return h("div", { class: "field tool-field" },
    h("label", { for: id }, o.label),
    h("div", { class: "tool-range" },
      h("input", {
        id, type: "range", min: o.min, max: o.max, step: o.step, value,
        oninput: (e: Event) => {
          const v = (e.target as HTMLInputElement).value;
          out.textContent = o.each ? `${v} ${o.unit} = ${Number(v) * o.each} MW` : `${v} ${o.unit}`;
        },
        onchange: (e: Event) => set(o.name, (e.target as HTMLInputElement).value),
      }),
      out,
    ),
  );
}

/** Output over a day, with the hours marked; one series, so no legend. */
function curve(values: number[]): HTMLElement {
  const W = 268, H = 64, max = Math.max(1, ...values);
  const x = (i: number) => 4 + (i / 23) * (W - 8);
  const y = (v: number) => H - 14 - (v / max) * (H - 24);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const peak = Math.round(max);
  return h("figure", { class: "tool-curve" },
    h("figcaption", null, "Output over a day"),
    s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Solar output over a day, peaking at ${peak} MW at noon and zero at night` },
      s("line", { x1: 4, x2: W - 4, y1: H - 14, y2: H - 14, class: "axis" }),
      s("path", { d, class: "series" }),
      ...[0, 6, 12, 18, 23].map((hr) => s("text", { x: x(hr), y: H - 2, "text-anchor": "middle" }, hr === 23 ? "24" : String(hr).padStart(2, "0"))),
      s("text", { x: x(12), y: y(max) - 4, "text-anchor": "middle", class: "peak" }, `${peak} MW`),
    ),
  );
}

// --- Map drawing (world units) ----------------------------------------------

function ring(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, dash: number[] = []): void {
  g.save();
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.setLineDash(dash);
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

function chip(g: CanvasRenderingContext2D, x: number, y: number, text: string): void {
  g.save();
  g.font = "600 12px sans-serif";
  const w = g.measureText(text).width + 16;
  g.fillStyle = "#5A1E1E";
  g.strokeStyle = BAD;
  g.lineWidth = 1;
  g.beginPath();
  g.roundRect(x, y - 11, w, 22, 6);
  g.fill();
  g.stroke();
  g.fillStyle = "#FFD9D5";
  g.textBaseline = "middle";
  g.fillText(text, x + 8, y);
  g.restore();
}

function drawGhost(g: CanvasRenderingContext2D, def: ToolDef, tool: ToolId, x: number, y: number, color: string, fixed: boolean): void {
  const [w, hgt] = def.size;
  g.save();
  g.strokeStyle = color;
  g.fillStyle = color + (fixed ? "40" : "26");
  g.lineWidth = fixed ? 2.5 : 2;
  if (!fixed) g.setLineDash([5, 4]);
  if (tool === "wind") {
    for (const [dx, dy] of [[-12, -8], [10, -10], [0, 10]] as const) {
      g.beginPath();
      g.arc(x + dx, y + dy, 6, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  } else if (tool === "bulldoze") {
    g.setLineDash([]);
    g.beginPath();
    g.moveTo(x - 9, y - 9); g.lineTo(x + 9, y + 9);
    g.moveTo(x + 9, y - 9); g.lineTo(x - 9, y + 9);
    g.stroke();
  } else {
    g.beginPath();
    g.roundRect(x - w / 2, y - hgt / 2, w, hgt, tool === "substation" ? 3 : 4);
    g.fill();
    g.stroke();
  }
  g.restore();
}

function drawToolOverlay(g: CanvasRenderingContext2D, tool: ToolId, c: Colony): void {
  g.save();
  if (tool === "solar") {
    // Sunlight: brightest towards the open western plain.
    const [ox, oy] = c.solar_origin;
    const grad = g.createRadialGradient(ox, oy, 10, ox, oy, 520);
    grad.addColorStop(0, "rgba(255,212,92,0.30)");
    grad.addColorStop(1, "rgba(255,212,92,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, c.world.w, c.world.h);
  } else if (tool === "wind") {
    // Wind speed rises towards the coast: rings from the island centre.
    for (let k = 1; k <= 4; k++) {
      g.strokeStyle = `rgba(154,209,212,${0.12 + k * 0.08})`;
      g.lineWidth = 1.5;
      g.setLineDash([3, 6]);
      g.beginPath();
      g.ellipse(655, 365, 520 * k / 4.4, 285 * k / 4.4, 0, 0, Math.PI * 2);
      g.stroke();
    }
    for (const hill of c.hills) {
      g.fillStyle = "rgba(154,209,212,0.16)";
      g.beginPath();
      g.ellipse(hill.x, hill.y, hill.rx, hill.ry, 0, 0, Math.PI * 2);
      g.fill();
    }
  } else if (tool === "hydro") {
    for (const i of RIVER_SITES) {
      const p = c.river[i];
      if (!p) continue;
      const used = c.substations.some((s) => Math.hypot(s.x - p[0], s.y - p[1]) < SITE_RADIUS);
      ring(g, p[0], p[1], SITE_RADIUS - 6, used ? "#6B7686" : OK, used ? [] : [6, 4]);
      g.font = "600 11px sans-serif";
      g.fillStyle = INK;
      g.strokeStyle = "rgba(243,246,250,0.9)";
      g.lineWidth = 3;
      const label = used ? "In use" : "Free site";
      g.strokeText(label, p[0] + SITE_RADIUS, p[1] + 4);
      g.fillText(label, p[0] + SITE_RADIUS, p[1] + 4);
    }
  }
  g.restore();
}

function drawTarget(g: CanvasRenderingContext2D, c: Colony, target: string, time: number): void {
  const [kind, id] = target.split(" ");
  const pulse = 0.55 + 0.25 * Math.sin(time / 250);
  g.save();
  g.strokeStyle = `rgba(255,90,78,${pulse})`;
  g.lineCap = "round";
  if (kind === "line") {
    const l = c.lines.find((x) => x.id === id);
    const a = l && c.substations.find((s) => s.id === l.from);
    const b = l && c.substations.find((s) => s.id === l.to);
    if (a && b) {
      g.lineWidth = 12;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
  } else if (kind === "substation") {
    const s = c.substations.find((x) => x.id === id);
    if (s) ring(g, s.x, s.y, 16, BAD);
  } else if (kind === "plant") {
    const p = c.plants.find((x) => x.id === id);
    if (p) ring(g, p.label_x, p.label_y, 22, BAD);
  } else if (kind === "building") {
    const b = c.buildings[Number(id)];
    if (b) {
      g.lineWidth = 2.5;
      g.strokeRect(b.x - 10, b.y - 10, 20, 20);
    }
  }
  g.restore();
}
