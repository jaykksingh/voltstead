// New colony setup: name and island seed, with a live preview of the island.
import { api } from "../api.js";
import { fmt, h, toast } from "../dom.js";
import { MapView } from "../map.js";
const MAX_SEED = Number.MAX_SAFE_INTEGER;
const NAME_MAX = 40;
function randomSeed() {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return (buf[0] ?? 1) % 1000000;
}
function parseSeed(raw) {
    const t = raw.trim();
    if (!/^\d{1,16}$/.test(t))
        return null;
    const n = Number(t);
    return Number.isSafeInteger(n) && n <= MAX_SEED ? n : null;
}
/** Shoelace area of the island outline, in square world units. */
function polygonArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        if (!p || !q)
            continue;
        a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
}
export const newColonyScreen = async (ctx) => {
    ctx.map.configure({ dim: 0.55, interactive: false });
    const current = ctx.map.getColony();
    const fromParam = parseSeed(ctx.params.get("seed") ?? "");
    let seed = fromParam ?? current?.seed ?? randomSeed();
    const nameInput = h("input", {
        type: "text", id: "s1-name", name: "name", maxlength: NAME_MAX, autocomplete: "off",
        value: current?.name ?? "Harbor Reach", required: true,
    });
    const seedInput = h("input", {
        type: "text", id: "s1-seed", name: "seed", inputmode: "numeric", autocomplete: "off",
        value: String(seed), "aria-describedby": "s1-seed-help",
    });
    const seedHelp = h("div", { class: "note", id: "s1-seed-help" }, "Whole number. The same seed always gives the same island.");
    const randomBtn = h("button", { type: "button", class: "btn", onclick: () => setSeed(randomSeed()) }, "Random seed");
    // Options the colony simulation (session 4) will use. Shown so the layout
    // matches the design, but locked until the simulation reads them.
    const locked = (legend, options, chosen) => h("fieldset", { class: "field", disabled: true }, h("legend", null, legend), h("div", { class: "seg" }, options.map((o) => h("label", null, h("input", { type: "radio", name: `s1-${legend}`, checked: o === chosen, disabled: true }), o))));
    const startBtn = h("button", { type: "submit", class: "btn primary" }, "Start colony");
    const form = h("form", { class: "form", "aria-label": "New colony", novalidate: true }, h("div", { class: "field" }, h("label", { for: "s1-name" }, "Colony name"), nameInput), h("div", { class: "field" }, h("label", { for: "s1-seed" }, "Island seed"), h("div", { class: "s1-seed-row" }, seedInput, randomBtn), seedHelp), locked("Difficulty", ["Relaxed", "Standard", "Engineer"], "Standard"), locked("Starting credits", ["250,000", "500,000", "1,000,000"], "500,000"), locked("Plant types", ["Hydro", "Wind", "Solar", "Battery", "Gas"], ""), h("p", { class: "note" }, "Difficulty, credits and plant choices are fixed for now; they open up with the colony simulation. No nuclear plants. Gas plants come as 100 MW units."), h("div", { class: "btn-row" }, h("a", { class: "btn", href: "#/title" }, "Back"), startBtn));
    // Preview: a second map renderer on its own canvas.
    const previewCanvas = h("canvas", { role: "img", "aria-label": "Island preview" });
    const caption = h("div", { class: "s1-caption mono" }, "");
    const stats = h("div", { class: "kv s1-stats" });
    const status = h("div", { class: "note", role: "status", "aria-live": "polite" }, "");
    const preview = h("div", { class: "preview col" }, h("div", { class: "eyebrow" }, "Island preview"), previewCanvas, caption, stats, h("p", { class: "note" }, "Islands are generated, not drawn by hand. The same seed and settings always give the same island, so a colony can be shared as a seed."), status);
    const page = h("section", { class: "panel page s1-new", "aria-labelledby": "s1-new-title" }, h("div", { class: "page-head" }, h("h1", { id: "s1-new-title" }, "New colony"), h("a", { href: "#/title" }, "Main menu")), h("div", { class: "split" }, form, preview));
    ctx.layer.append(page);
    const previewMap = new MapView(previewCanvas, ctx.settings);
    previewMap.configure({ fit: "contain", interactive: false });
    let requestId = 0;
    let debounce = 0;
    const showPreview = (c) => {
        previewMap.setColony(c);
        previewMap.configure({ fit: "contain" });
        const capacity = c.plants.reduce((s, p) => s + p.capacity_mw, 0);
        const bySource = (src) => c.plants.filter((p) => p.source === src).length;
        caption.textContent = `Seed ${c.seed}`;
        stats.replaceChildren(h("span", null, "Land"), h("span", null, `${Math.round((polygonArea(c.island) / (c.world.w * c.world.h)) * 100)} % of the map`), h("span", null, "Substations"), h("span", null, String(c.substations.length)), h("span", null, "Hydro sites"), h("span", null, String(bySource("hydro"))), h("span", null, "Wind sites"), h("span", null, String(bySource("wind"))), h("span", null, "Plants"), h("span", null, `${c.plants.length} · ${fmt(capacity)} MW`), h("span", null, "People"), h("span", null, fmt(c.population)));
    };
    const loadPreview = async (s) => {
        const my = ++requestId;
        status.textContent = "Generating island…";
        try {
            const c = await api.preview(s);
            if (!ctx.alive() || my !== requestId)
                return;
            showPreview(c);
            status.textContent = "";
        }
        catch (e) {
            if (!ctx.alive() || my !== requestId)
                return;
            status.textContent = e.message;
        }
    };
    function setSeed(s) {
        seed = s;
        seedInput.value = String(s);
        seedInput.removeAttribute("aria-invalid");
        seedHelp.classList.remove("bad");
        seedHelp.textContent = "Whole number. The same seed always gives the same island.";
        void loadPreview(s);
    }
    seedInput.addEventListener("input", () => {
        window.clearTimeout(debounce);
        const s = parseSeed(seedInput.value);
        if (s === null) {
            seedInput.setAttribute("aria-invalid", "true");
            seedHelp.classList.add("bad");
            seedHelp.textContent = "Use digits only (up to 16).";
            return;
        }
        seedInput.removeAttribute("aria-invalid");
        seedHelp.classList.remove("bad");
        seedHelp.textContent = "Whole number. The same seed always gives the same island.";
        seed = s;
        debounce = window.setTimeout(() => void loadPreview(s), 250);
    });
    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const s = parseSeed(seedInput.value);
        const name = nameInput.value.trim();
        if (s === null) {
            seedInput.focus();
            return;
        }
        if (!name) {
            nameInput.setAttribute("aria-invalid", "true");
            nameInput.focus();
            toast("Give the colony a name.", "error");
            return;
        }
        startBtn.disabled = true;
        startBtn.textContent = "Starting…";
        try {
            const res = await api.newColony(s, name.slice(0, NAME_MAX));
            if (!ctx.alive())
                return;
            ctx.map.setColony(res.colony);
            ctx.go(res.route || "#/colony");
        }
        catch (err) {
            if (!ctx.alive())
                return;
            toast(err.message, "error");
            startBtn.disabled = false;
            startBtn.textContent = "Start colony";
        }
    });
    if (current && current.seed === seed && !fromParam)
        showPreview(current);
    else
        void loadPreview(seed);
    nameInput.focus();
    return () => {
        window.clearTimeout(debounce);
        requestId++;
        previewMap.destroy();
    };
};
