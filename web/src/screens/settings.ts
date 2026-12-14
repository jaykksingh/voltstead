// Settings and accessibility. Changes are drafted on this screen and only
// stored when the player presses Apply.

import type { Screen } from "../context.js";
import { h, toast } from "../dom.js";
import { DEFAULTS, PALETTES, loadWidth, type LoadPalette, type PaletteName, type Renderer, type Settings } from "../settings.js";

const GROUND = "#0B1220";

/** A line sample as the map draws it, including the centre dash on heavy lines. */
function lineSample(color: string, width: number, opts: { tripped?: boolean; marked?: boolean } = {}): HTMLCanvasElement {
  const c = h("canvas", { width: 112, height: 28, class: "s1-line", "aria-hidden": "true" });
  const g = c.getContext("2d");
  if (!g) return c;
  g.lineCap = "round";
  g.strokeStyle = color;
  g.lineWidth = width * 2;
  if (opts.tripped) g.setLineDash([16, 12]);
  g.beginPath();
  g.moveTo(8, 14);
  g.lineTo(104, 14);
  g.stroke();
  if (opts.marked) {
    g.setLineDash([10, 8]);
    g.strokeStyle = GROUND;
    g.lineWidth = Math.max(2, width * 0.6);
    g.beginPath();
    g.moveTo(14, 14);
    g.lineTo(98, 14);
    g.stroke();
  }
  return c;
}

function paletteSamples(p: LoadPalette): HTMLElement {
  const row = (color: string, loading: number, text: string, opts: { tripped?: boolean; marked?: boolean } = {}) =>
    h("div", { class: "s1-sample" }, lineSample(color, opts.tripped ? 3 : loadWidth(loading), opts), h("span", null, text));
  return h(
    "div",
    { class: "s1-samples" },
    row(p.low, 0.3, "under 60 %"),
    row(p.mid, 0.7, "60–85 %"),
    row(p.high, 0.92, "over 85 %", { marked: p.marked }),
    row(p.tripped, 0, "tripped", { tripped: true }),
  );
}

let uid = 0;

function switchControl(label: string, hint: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const id = `s1-sw-${++uid}`;
  const btn = h("button", {
    type: "button", role: "switch", class: "s1-switch", id,
    "aria-checked": String(checked), "aria-describedby": `${id}-hint`,
    onclick: () => {
      const v = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(v));
      onChange(v);
    },
  }, h("span", { class: "s1-knob", "aria-hidden": "true" }));
  return h(
    "div",
    { class: "s1-toggle" },
    h("div", { class: "col s1-toggle-text" }, h("label", { for: id }, label), h("span", { class: "note", id: `${id}-hint` }, hint)),
    btn,
  );
}

function radioGroup<T extends string | number>(
  legend: string, name: string, options: { value: T; label: string; hint?: string }[], value: T, onChange: (v: T) => void,
): HTMLElement {
  return h(
    "fieldset",
    { class: "field" },
    h("legend", null, legend),
    h(
      "div",
      { class: "seg" },
      options.map((o) =>
        h(
          "label",
          null,
          h("input", {
            type: "radio", name, value: String(o.value), checked: o.value === value,
            onchange: () => onChange(o.value),
          }),
          o.hint ? h("span", { class: "col s1-opt" }, h("span", null, o.label), h("span", { class: "note" }, o.hint)) : o.label,
        ),
      ),
    ),
  );
}

function selectControl<T extends string>(
  label: string, options: { value: T; label: string }[], value: T, onChange: (v: T) => void,
): HTMLElement {
  const id = `s1-sel-${++uid}`;
  const sel = h(
    "select",
    { id, class: "s1-select", onchange: () => onChange(sel.value as T) },
    options.map((o) => h("option", { value: o.value, selected: o.value === value }, o.label)),
  );
  return h("div", { class: "field" }, h("label", { for: id }, label), sel);
}

export const settingsScreen: Screen = async (ctx) => {
  ctx.map.configure({ dim: 0.55, interactive: false });

  const saved = ctx.settings();
  let draft: Settings = { ...saved };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    draft = { ...draft, [k]: v };
    refreshDirty();
  };

  const build = () => {
    const sizeSample = h(
      "p",
      { class: "s1-size-sample", style: `font-size: ${(14 * draft.textSize) / 100}px` },
      "L7 Town–Industry is at 92 %. Add a parallel line before the evening peak.",
    );
    const previews = h(
      "div",
      { class: "s1-palettes" },
      (["standard", "colorblind"] as PaletteName[]).map((name) =>
        h(
          "div",
          { class: `s1-palette${draft.palette === name ? " on" : ""}`, "data-palette": name },
          h("div", { class: "eyebrow" }, name === "standard" ? "Standard" : "Colour-blind safe"),
          paletteSamples(PALETTES[name]),
        ),
      ),
    );
    const markPalette = () =>
      previews.querySelectorAll<HTMLElement>(".s1-palette").forEach((el) => el.classList.toggle("on", el.dataset["palette"] === draft.palette));

    const graphics = h(
      "section",
      { class: "card", "aria-labelledby": "s1-g" },
      h("h2", { id: "s1-g" }, "Graphics"),
      radioGroup<Renderer>("Map renderer", "s1-renderer", [
        { value: "auto", label: "Automatic", hint: "Uses the fastest renderer the browser offers" },
        { value: "canvas2d", label: "Canvas 2D only", hint: "Works on any browser and graphics driver" },
      ], draft.renderer, (v) => set("renderer", v)),
      radioGroup<Settings["mapDetail"]>("Map detail", "s1-detail", [
        { value: "full", label: "Full", hint: "Houses, factories, turbines and hills" },
        { value: "simple", label: "Simple", hint: "Coast, lines and substations only" },
      ], draft.mapDetail, (v) => set("mapDetail", v)),
      switchControl("Label every line", "Shows the loading of each line on the map, not only busy ones", draft.allLineLabels,
        (v) => set("allLineLabels", v)),
      h("p", { class: "note" }, "The map is drawn with Canvas 2D today. A WebGL renderer for very large grids is planned."),
    );

    const simulation = h(
      "section",
      { class: "card", "aria-labelledby": "s1-s" },
      h("h2", { id: "s1-s" }, "Simulation"),
      radioGroup<1 | 3 | 10>("Default speed", "s1-speed", [
        { value: 1, label: "1×" }, { value: 3, label: "3×" }, { value: 10, label: "10×" },
      ], draft.defaultSpeed, (v) => set("defaultSpeed", v)),
      h("p", { class: "note" }, "Space starts and pauses the clock on the colony view at this speed."),
      switchControl("Pause when a line trips", "Stops the clock when a relay takes a line out of service. Takes effect once lines trip live; the sample model does not trip lines yet", draft.pauseOnTrip,
        (v) => set("pauseOnTrip", v)),
      radioGroup<Settings["units"]>("Power units", "s1-units", [
        { value: "MW", label: "MW and MWh" },
        { value: "kW", label: "kW and kWh" },
      ], draft.units, (v) => set("units", v)),
      selectControl<Settings["autosave"]>("Autosave", [
        { value: "off", label: "Off" },
        { value: "5", label: "Every 5 game minutes" },
        { value: "10", label: "Every 10 game minutes" },
        { value: "30", label: "Every 30 game minutes" },
      ], draft.autosave, (v) => set("autosave", v)),
    );

    const access = h(
      "section",
      { class: "card", "aria-labelledby": "s1-a" },
      h("h2", { id: "s1-a" }, "Accessibility"),
      radioGroup<PaletteName>("Line colours", "s1-palette", [
        { value: "standard", label: "Standard", hint: "Blue, amber, red" },
        { value: "colorblind", label: "Colour-blind safe", hint: "Blue, yellow, vermilion" },
      ], draft.palette, (v) => {
        set("palette", v);
        markPalette();
      }),
      previews,
      h(
        "p",
        { class: "note" },
        "Both palettes also show load by line width, and overloaded lines get a dash pattern in the colour-blind safe palette, so colour is never the only cue.",
      ),
      radioGroup<Settings["textSize"]>("Text size", "s1-text", [
        { value: 100, label: "100 %" }, { value: 112, label: "112 %" }, { value: 125, label: "125 %" },
      ], draft.textSize, (v) => {
        set("textSize", v);
        sizeSample.style.fontSize = `${(14 * v) / 100}px`;
      }),
      sizeSample,
      h("p", { class: "note" }, "Text size scales the panels and menus. The map keeps its own scale."),
      switchControl("Reduce motion", "Turns off flow animation and moving highlights", draft.reduceMotion, (v) => set("reduceMotion", v)),
    );

    return h("div", { class: "settings-grid" }, graphics, simulation, access);
  };

  const applyBtn = h("button", { type: "button", class: "btn primary", onclick: () => apply() }, "Apply");
  const status = h("span", { class: "note", role: "status", "aria-live": "polite" });
  let grid = build();
  const page = h(
    "section",
    { class: "panel page s1-settings", "aria-labelledby": "s1-settings-title" },
    h("div", { class: "page-head" }, h("h1", { id: "s1-settings-title" }, "Settings and accessibility"), h("a", { href: "#/title" }, "Main menu")),
    grid,
    h(
      "div",
      { class: "s1-footer" },
      h("span", { class: "note" }, "Settings are stored on this computer only."),
      status,
      h("span", { class: "spacer" }),
      h("button", { type: "button", class: "btn", onclick: () => reset() }, "Reset to defaults"),
      h("button", { type: "button", class: "btn", onclick: () => history.length > 1 ? history.back() : ctx.go("#/title") }, "Cancel"),
      applyBtn,
    ),
  );
  ctx.layer.append(page);

  function same(a: Settings, b: Settings): boolean {
    return (Object.keys(a) as (keyof Settings)[]).every((k) => a[k] === b[k]);
  }
  function refreshDirty() {
    const dirty = !same(draft, ctx.settings());
    applyBtn.disabled = !dirty;
    status.textContent = dirty ? "Unsaved changes" : "";
  }
  function apply() {
    ctx.setSettings({ ...draft });
    refreshDirty();
    toast("Settings saved.");
  }
  function reset() {
    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    draft = { ...DEFAULTS, reduceMotion: prefersReduced };
    const fresh = build();
    grid.replaceWith(fresh);
    grid = fresh;
    refreshDirty();
  }
  refreshDirty();
  return undefined;
};
