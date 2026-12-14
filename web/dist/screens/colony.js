// Colony view: the live map with the full HUD. Also used by the tutorial.
import { api } from "../api.js";
import { fmt, h, icon, pct, toast } from "../dom.js";
import { errorPanel, legend, nav, topbar, topbarFromColony } from "../hud.js";
import { loadColor, PALETTES, SOURCE_COLORS } from "../settings.js";
import { openTool } from "./tools.js";
/** Toolbar: name, icon path, and the tool id ("line" opens the build-line screen). */
const TOOLS = [
    ["House", "M4 11l8-7 8 7v9H4z", "house"],
    ["Factory", "M3 20V10l6 4V10l6 4V6h5v14z", "factory"],
    ["Solar", "M3 15l3-9h12l3 9zM8 6l-1 9M16 6l1 9M4 10h16", "solar"],
    ["Wind", "M12 12v9M12 12V4M12 12l7 4M12 12l-7 4", "wind"],
    ["Hydro", "M12 3c4 6 6 9 6 12a6 6 0 0 1-12 0c0-3 2-6 6-12z", "hydro"],
    ["Gas plant", "M4 20V11h8v9M12 20V7h4v13M16 20h4V13h-4", "gas"],
    ["Battery", "M6 7h12v13H6zM10 4h4v3M9 12h6M12 9v6", "battery"],
    ["Power line", "M6 21V5l6-2 6 2v16M6 9h12M6 14h12", "line"],
    ["Substation", "M4 6h16v12H4zM9 10l3 3 3-3", "substation"],
    ["Bulldoze", "M3 17h14l3-5H8zM8 12V7h6", "bulldoze"],
];
export async function mountColonyHud(ctx, opts) {
    let colony = await api.colony();
    const map = ctx.map;
    map.setColony(colony);
    const initial = ctx.params.get("select");
    let selected = initial
        ? { kind: initial.startsWith("S") ? "sub" : "line", id: initial }
        : colony.lines.some((l) => l.id === "L7") ? { kind: "line", id: "L7" } : null;
    map.configure({ interactive: true, selected, dim: 0 });
    let bar = topbar(topbarFromColony(colony), ctx.settings());
    const inspector = h("aside", { class: "panel inspector", "aria-label": "Inspector", "aria-live": "polite", "data-target": "inspector" });
    let activeTool = null;
    let closeTool = null;
    const toolButtons = new Map();
    const endTool = () => {
        closeTool?.();
        closeTool = null;
        activeTool = null;
        toolButtons.forEach((b) => b.setAttribute("aria-pressed", "false"));
        map.onClickWorld = null;
        map.overlay = null;
        map.configure({ interactive: true, buildMode: false });
        renderInspector();
    };
    const startTool = (id) => {
        if (activeTool === id)
            return endTool();
        closeTool?.();
        activeTool = id;
        toolButtons.forEach((b, k) => b.setAttribute("aria-pressed", String(k === id)));
        inspector.replaceChildren();
        map.configure({ interactive: false });
        closeTool = openTool(ctx, id, inspector);
    };
    // The placement panel asks to close with "tool-close", and reports a
    // finished build with "tool-built" carrying the updated colony.
    inspector.addEventListener("tool-close", () => endTool());
    inspector.addEventListener("tool-built", (e) => {
        const c = e.detail;
        if (c)
            refresh(c);
        endTool();
    });
    const onEsc = (e) => {
        if (e.key === "Escape" && activeTool)
            endTool();
    };
    window.addEventListener("keydown", onEsc);
    const toolbar = h("div", { class: "panel toolbar", role: "toolbar", "aria-label": "Build tools", "data-target": "toolbar" }, TOOLS.map(([name, d, id]) => {
        const b = h("button", {
            class: "tool", "aria-label": name, title: name, "aria-pressed": "false",
            onclick: () => (id === "line" ? ctx.go("#/build") : startTool(id)),
        }, icon(d));
        toolButtons.set(id, b);
        return b;
    }));
    const clock = h("span", { class: "clock", "data-target": "clock" }, colony.clock);
    let speed = opts.speed;
    const speedButtons = [0, 1, 3, 10].map((n) => h("button", {
        "aria-pressed": String(n === speed),
        "aria-label": n === 0 ? "Pause" : `${n} times speed`,
        onclick: () => setSpeed(n),
    }, n === 0 ? icon("M6 4h4v16H6zM14 4h4v16h-4z") : `${n}×`));
    const speedBar = h("div", { class: "panel speed", "data-target": "speed" }, clock, speedButtons);
    ctx.layer.append(bar, toolbar, inspector, legend(ctx.settings()), speedBar, nav(opts.navId));
    const renderInspector = () => {
        if (activeTool)
            return;
        inspector.replaceChildren(...inspectorContent(ctx, colony, selected, select, refresh));
    };
    const select = (p) => {
        selected = p;
        map.configure({ selected: p });
        renderInspector();
    };
    const refresh = (c) => {
        colony = c;
        map.setColony(c);
        const nb = topbar(topbarFromColony(c), ctx.settings());
        bar.replaceWith(nb);
        bar = nb;
        clock.textContent = c.clock;
        renderInspector();
    };
    map.onPick = (p) => select(p);
    renderInspector();
    // Deep link: #/colony?tool=factory opens that tool's placement panel.
    const linked = ctx.params.get("tool");
    const known = TOOLS.find(([, , id]) => id === linked && id !== "line");
    if (known && known[2] !== "line")
        startTool(known[2]);
    let timer = 0;
    let busy = false;
    function setSpeed(n) {
        speed = n;
        speedButtons.forEach((b, i) => b.setAttribute("aria-pressed", String([0, 1, 3, 10][i] === n)));
        window.clearInterval(timer);
        if (n > 0) {
            timer = window.setInterval(async () => {
                if (busy || !ctx.alive())
                    return;
                busy = true;
                try {
                    const c = await api.tick(n);
                    refresh(c);
                    autosaveCheck(c);
                    const tripped = c.lines.filter((l) => l.status === "tripped").map((l) => l.id);
                    if (tripped.length && ctx.settings().pauseOnTrip) {
                        setSpeed(0);
                        toast(`Trip: ${tripped.join(", ")} out of service. Paused.`, "error");
                    }
                }
                catch (e) {
                    setSpeed(0);
                    toast(e.message, "error");
                }
                finally {
                    busy = false;
                }
            }, 1000);
        }
    }
    // Autosave into the "Autosave" slot every N game minutes while playing.
    const gameMinutes = (c) => c.day * 1440 + c.minute;
    let lastSave = gameMinutes(colony);
    const autosaveCheck = (c) => {
        const every = ctx.settings().autosave;
        if (every === "off" || gameMinutes(c) - lastSave < Number(every))
            return;
        lastSave = gameMinutes(c);
        void api.save("Autosave", true).catch(() => undefined);
    };
    setSpeed(speed);
    return {
        colony: () => colony,
        select,
        setSpeed,
        destroy: () => {
            window.clearInterval(timer);
            window.removeEventListener("keydown", onEsc);
            closeTool?.();
        },
    };
}
function inspectorContent(ctx, c, sel, select, refresh) {
    if (sel?.kind === "line") {
        const l = c.lines.find((x) => x.id === sel.id);
        if (l)
            return lineInspector(ctx, c, l, refresh);
    }
    if (sel?.kind === "sub") {
        const s = c.substations.find((x) => x.id === sel.id);
        if (s)
            return subInspector(c, s, select);
    }
    return [
        h("div", { class: "eyebrow" }, "Inspector"),
        h("h1", null, c.name),
        h("div", { class: "kv" }, h("span", null, "Population"), h("span", null, fmt(c.population)), h("span", null, "Spare reserve"), h("span", null, `${fmt(c.totals.reserve_mw)} MW`), h("span", null, "Cost per hour"), h("span", null, fmt(c.totals.cost_per_hour)), h("span", null, "Line losses"), h("span", null, `${c.totals.losses_mw.toFixed(1)} MW`)),
        h("p", { class: "note" }, "Click a line or a substation on the map to inspect it."),
    ];
}
function lineInspector(ctx, c, l, refresh) {
    const pal = PALETTES[ctx.settings().palette];
    const a = c.substations.find((s) => s.id === l.from);
    const b = c.substations.find((s) => s.id === l.to);
    const tripped = l.status === "tripped";
    const hot = l.loading > 0.85;
    const warn = tripped
        ? "This line is out of service."
        : hot
            ? c.minute < 19 * 60
                ? `Evening peak in ${19 * 60 - c.minute} min. If ${l.id} passes 100 %, its relay trips and its load moves to other lines.`
                : `If ${l.id} passes 100 %, its relay trips and its load moves to other lines.`
            : l.player_built && l.loading === 0
                ? "New corridor: its flow appears once the power-flow solver lands."
                : "Within its limit.";
    const upgrade = h("button", {
        class: "btn",
        onclick: async () => {
            try {
                const r = await api.upgradeLine(l.id);
                toast(`${l.id} upgraded for ${fmt(r.cost)} credits.`);
                refresh(r.colony);
            }
            catch (e) {
                toast(e.message, "error");
            }
        },
    }, `Upgrade · ${fmt(l.upgrade_cost)}`);
    return [
        h("div", { class: "eyebrow" }, "Selected line"),
        h("h1", null, `${l.id} · ${l.name}`),
        h("div", null, h("div", { style: "display: flex; justify-content: space-between; font-size: 13px" }, h("span", null, "Loading"), h("span", { class: `mono ${hot ? "bad" : ""}` }, tripped ? "tripped" : pct(l.loading))), h("div", { class: "meter", style: "margin-top: 6px" }, h("span", { style: `width: ${Math.min(100, l.loading * 100)}%; background: ${loadColor(l.loading, pal)}` }))),
        h("div", { class: "kv" }, h("span", null, "Flow"), h("span", null, `${fmt(l.flow_mw)} of ${fmt(l.capacity_mw)} MW`), h("span", null, "Losses"), h("span", null, `${l.losses_mw.toFixed(1)} MW`), h("span", null, `Voltage, ${a?.name.toLowerCase() ?? l.from}`), h("span", null, `${a?.voltage_pu.toFixed(2) ?? "–"} pu`), h("span", null, `Voltage, ${b?.name.toLowerCase() ?? l.to}`), h("span", null, `${b?.voltage_pu.toFixed(2) ?? "–"} pu`), h("span", null, "Length"), h("span", null, `${l.length_km.toFixed(1)} km`)),
        h("p", { class: hot ? "advice" : "note" }, warn),
        h("div", { class: "btn-row" }, h("a", { class: "btn primary", href: `#/build?from=${l.from}&to=${l.to}` }, "Build parallel line"), upgrade),
    ];
}
function subInspector(c, s, select) {
    const plants = c.plants.filter((p) => p.substation === s.id);
    const lines = c.lines.filter((l) => l.from === s.id || l.to === s.id);
    return [
        h("div", { class: "eyebrow" }, "Selected substation"),
        h("h1", null, `${s.id} · ${s.name}`),
        h("div", { class: "kv" }, h("span", null, "Voltage"), h("span", { class: s.voltage_pu < 0.96 ? "warn" : "" }, `${s.voltage_pu.toFixed(2)} pu`), h("span", null, "Local load"), h("span", null, `${s.load_mw.toFixed(1)} MW`), ...plants.flatMap((p) => [
            h("span", null, h("span", { class: "swatch", style: `background: ${SOURCE_COLORS[p.source]}; margin-right: 6px` }), p.name),
            h("span", null, `${fmt(p.output_mw)} of ${fmt(p.capacity_mw)} MW`),
        ])),
        h("div", { class: "eyebrow" }, "Lines"),
        h("div", { class: "chips" }, lines.map((l) => h("button", { class: "chip", onclick: () => select({ kind: "line", id: l.id }) }, `${l.id} · ${pct(l.loading)}`))),
        h("p", { class: "note" }, s.voltage_pu < 0.96 ? "Voltage is low here: heavy flow on the lines feeding this bus." : "Voltage is inside 0.95–1.05 pu."),
    ];
}
export const colonyScreen = async (ctx) => {
    try {
        // Opens paused on the current moment; Space toggles play at the default speed.
        const hud = await mountColonyHud(ctx, { navId: "colony", speed: 0 });
        let playing = false;
        const onKey = (e) => {
            if (e.code !== "Space" || (e.target instanceof HTMLElement && e.target.closest("input, button, a")))
                return;
            e.preventDefault();
            playing = !playing;
            hud.setSpeed(playing ? ctx.settings().defaultSpeed : 0);
        };
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("keydown", onKey);
            hud.destroy();
        };
    }
    catch (e) {
        ctx.layer.append(errorPanel(e.message));
        return undefined;
    }
};
