// Shell: hash router, the shared map, settings and screen lifecycle.
import { api } from "./api.js";
import { errorPanel, loadingMessage } from "./hud.js";
import { MapView } from "./map.js";
import { loadSettings, saveSettings } from "./settings.js";
import { blackoutScreen } from "./screens/blackout.js";
import { buildLineScreen } from "./screens/buildLine.js";
import { colonyScreen } from "./screens/colony.js";
import { dispatchScreen } from "./screens/dispatch.js";
import { engineerScreen } from "./screens/engineer.js";
import { frequencyScreen } from "./screens/frequency.js";
import { newColonyScreen } from "./screens/newColony.js";
import { reportsScreen } from "./screens/reports.js";
import { savesScreen } from "./screens/saves.js";
import { scenariosScreen } from "./screens/scenarios.js";
import { settingsScreen } from "./screens/settings.js";
import { titleScreen } from "./screens/title.js";
import { tutorialScreen } from "./screens/tutorial.js";
const ROUTES = {
    "": titleScreen,
    title: titleScreen,
    new: newColonyScreen,
    colony: colonyScreen,
    build: buildLineScreen,
    tutorial: tutorialScreen,
    blackout: blackoutScreen,
    dispatch: dispatchScreen,
    frequency: frequencyScreen,
    engineer: engineerScreen,
    scenarios: scenariosScreen,
    reports: reportsScreen,
    saves: savesScreen,
    settings: settingsScreen,
};
const TITLES = {
    "": "Voltstead", title: "Voltstead", new: "New colony", colony: "Colony", build: "Build line",
    tutorial: "Tutorial", blackout: "Blackout", dispatch: "Grid operator", frequency: "Frequency",
    engineer: "Engineer view", scenarios: "Scenarios", reports: "Reports", saves: "Saves and replays",
    settings: "Settings",
};
function parseHash() {
    const raw = window.location.hash.replace(/^#\/?/, "");
    const [path, query] = raw.split("?", 2);
    return { name: (path ?? "").replace(/\/$/, ""), params: new URLSearchParams(query ?? "") };
}
let settings = loadSettings();
function applySettings() {
    document.body.classList.toggle("reduce-motion", settings.reduceMotion);
    // Panels use pixel sizes, so text size scales the HTML layer as a whole.
    const layerEl = document.getElementById("layer");
    if (layerEl)
        layerEl.style.setProperty("zoom", String(settings.textSize / 100));
}
applySettings();
const canvas = document.getElementById("map");
const layer = document.getElementById("layer");
const map = new MapView(canvas, () => settings);
let generation = 0;
let cleanup = undefined;
async function render() {
    const my = ++generation;
    try {
        cleanup?.();
    }
    catch {
        // A failing cleanup must not block the next screen.
    }
    cleanup = undefined;
    layer.replaceChildren();
    map.reset();
    const { name, params } = parseHash();
    const screen = ROUTES[name];
    document.title = `${TITLES[name] ?? "Not found"} · Voltstead`;
    if (!screen) {
        layer.append(errorPanel(`There is no screen called "${name}".`));
        return;
    }
    if (!map.getColony()) {
        layer.append(loadingMessage());
        try {
            map.setColony(await api.colony());
        }
        catch (e) {
            if (my === generation)
                layer.replaceChildren(errorPanel(e.message));
            return;
        }
        if (my !== generation)
            return;
        layer.replaceChildren();
    }
    const ctx = {
        layer,
        map,
        settings: () => settings,
        setSettings: (s) => {
            settings = s;
            saveSettings(s);
            applySettings();
        },
        go: (hash) => {
            if (window.location.hash === hash)
                void render();
            else
                window.location.hash = hash;
        },
        alive: () => my === generation,
        params,
    };
    try {
        const c = await screen(ctx);
        if (my === generation)
            cleanup = c;
        else
            c?.();
    }
    catch (e) {
        if (my === generation)
            layer.append(errorPanel(e.message));
    }
}
window.addEventListener("hashchange", () => void render());
void render();
