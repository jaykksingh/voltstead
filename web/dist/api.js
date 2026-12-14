// Typed access to the local server's JSON API.
export class ApiError extends Error {
}
async function call(method, path, params) {
    const q = params
        ? "?" + Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&")
        : "";
    let res;
    try {
        res = await fetch(path + q, { method, headers: { Accept: "application/json" } });
    }
    catch {
        throw new ApiError("The Voltstead server is not reachable. Is `voltstead serve` running?");
    }
    const body = (await res.json().catch(() => ({})));
    if (!res.ok) {
        const msg = typeof body === "object" && body !== null && "error" in body ? String(body.error) : res.statusText;
        throw new ApiError(msg);
    }
    return body;
}
export const api = {
    colony: () => call("GET", "/api/colony"),
    preview: (seed) => call("GET", "/api/preview", { seed }),
    newColony: (seed, name) => call("POST", "/api/new", { seed, name }),
    startScenario: (scenario) => call("POST", "/api/new", { scenario }),
    tick: (minutes) => call("POST", "/api/tick", { minutes }),
    checksum: () => call("GET", "/api/checksum"),
    dispatch: () => call("GET", "/api/dispatch"),
    blackout: () => call("GET", "/api/events/blackout"),
    restore: (reset = false) => call("POST", "/api/events/blackout/restore", reset ? { reset: 1 } : undefined),
    frequency: () => call("GET", "/api/frequency"),
    checks: () => call("GET", "/api/checks"),
    scenarios: () => call("GET", "/api/scenarios"),
    tutorial: () => call("GET", "/api/tutorial"),
    reports: () => call("GET", "/api/reports"),
    saves: () => call("GET", "/api/saves"),
    /** With replace, overwrites the slot with the same name instead of adding one. */
    save: (name, replace = false) => call("POST", "/api/saves", replace ? { name, replace: 1 } : { name }),
    load: (id) => call("POST", "/api/saves/load", { id }),
    quote: (from, to, capacity) => call("GET", "/api/lines/quote", { from, to, capacity }),
    buildLine: (from, to, capacity) => call("POST", "/api/lines", { from, to, capacity }),
    /** x and y are 0..1 across the map. */
    buildQuote: (tool, x, y, opt) => call("GET", "/api/build/quote", opt ? { tool, x, y, opt } : { tool, x, y }),
    build: (tool, x, y, opt) => call("POST", "/api/build", opt ? { tool, x, y, opt } : { tool, x, y }),
    upgradeLine: (id) => call("POST", "/api/lines/upgrade", { id }),
};
