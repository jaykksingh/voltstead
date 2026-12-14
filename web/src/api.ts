// Typed access to the local server's JSON API.

export type Pt = [number, number];
export type SourceKey = "hydro" | "wind" | "solar" | "battery" | "gas";

export interface Substation {
  id: string; name: string; x: number; y: number;
  load_mw: number; voltage_pu: number; lines: string[]; plants: string[];
}
export interface Plant {
  id: string; name: string; source: SourceKey; substation: string;
  capacity_mw: number; units: number; output_mw: number; cost_per_mwh: number;
  label_x: number; label_y: number;
}
export interface Line {
  id: string; name: string; from: string; to: string;
  capacity_mw: number; flow_mw: number; loading: number; losses_mw: number;
  length_km: number; status: "in_service" | "tripped"; player_built: boolean; upgrade_cost: number;
}
export interface Colony {
  sample: boolean; seed: number; name: string; day: number; minute: number; clock: string;
  credits: number; population: number; extra_load_mw: number;
  totals: {
    load_mw: number; generation_mw: number; losses_mw: number; frequency_hz: number;
    reserve_mw: number; cost_per_hour: number; lines_over_85: number;
  };
  world: { w: number; h: number };
  island: Pt[]; hills: { x: number; y: number; rx: number; ry: number }[];
  river: Pt[]; turbines: Pt[]; solar_origin: Pt;
  buildings: { kind: "house" | "factory"; x: number; y: number }[];
  substations: Substation[]; plants: Plant[]; lines: Line[];
}
export interface Dispatch {
  sample: boolean; method: string; hours: number[]; demand: number[];
  sources: { source: SourceKey; mw: number[] }[];
  now_hour: number; clock: string;
  kpis: { cost_per_hour: number; reserve_mw: number; reserve_rule_mw: number; biggest_unit_mw: number; lines_at_limit: number };
  plants: { id: string; name: string; source: SourceKey; cost_per_mwh: number; max_mw: number; now_mw: number; note: string }[];
  advice: string;
}
export interface Blackout {
  sample: boolean; clock: string; step: number; restored: boolean; people_dark: number;
  frequency_hz: number; load_mw: number; generation_mw: number; headline: string;
  steps: { text: string; state: "done" | "now" | "next" }[];
  action: string | null;
  lines: { id: string; status: "in_service" | "tripped"; loading: number }[];
  dark_area: Pt[];
  events: { t: string; text: string; kind: "bad" | "warn" | "good" }[];
  note: string;
}
export interface Frequency {
  sample: boolean; clock: string; event: string; lost_mw: number; curve: Pt[];
  nadir: { t: number; hz: number }; settle_hz: number; alarm_hz: number;
  load_before_mw: number; load_after_mw: number;
  cover: { name: string; mw: number; kind: string }[];
  stages: { name: string; hz: number; percent: number; triggered: boolean }[];
  shed_mw: number; lesson: string; note: string;
}
export interface Checks {
  status: string; note: string;
  power_flow: { case: string; buses: number; branches: number; generators: number; target_vm_pu: string; target_va_rad: string; session: number; result: string }[];
  targets: { name: string; target: string; detail: string; session: number }[];
  determinism: { seed: number; checksum: string; detail: string };
  tick_timing: { label: string; runs: number; median_us: number; bin_width_us: number; counts: number[] };
}
export interface Scenario { id: string; title: string; difficulty: string; summary: string; goal: string; seed: number; route: string }
export interface Scenarios { note: string; scenarios: Scenario[] }
export interface TutorialStep { target: string; title: string; body: string }
export interface Reports {
  sample: boolean; day: number;
  energy: { source: SourceKey; mwh: number; share: number }[];
  energy_total_mwh: number; renewable_share: number; cost_per_day: number;
  peak_load_mw: number; peak_at: string; min_reserve_mw: number; min_reserve_at: string;
  line_peaks: { id: string; name: string; peak_loading: number }[];
  population: number[];
  outages: { day: number; at: string; what: string; people: number; minutes: number }[];
  note: string;
  weekly: Weekly;
}
export interface Weekly {
  sample: boolean;
  weeks: { label: string; first_day: number; last_day: number }[];
  credits_in_k: number[]; credits_out_k: number[]; peak_mw: number[];
  mix_gwh: { source: SourceKey; gwh: number[] }[];
  fuel_cost_k: number[];
  outages: {
    week: string; first_day: number; last_day: number;
    areas: { area: string; minutes: number; events: number; longest_min: number; people: number; vs_last_week: number }[];
  };
  note: string;
}
export interface SaveSlot {
  id: number; name: string; kind: "save" | "replay"; colony: string; seed: number; day: number;
  clock: string; credits: number; lines: number; checksum: string; route: string; note: string;
}
export interface Saves { note: string; saves: SaveSlot[] }
export interface Quote {
  from: string; to: string; name: string; length_km: number; capacity_mw: number;
  cost: number; parallel: boolean; affordable: boolean; flow_note: string;
}
export interface RouteResult { route: string; colony: Colony }
export type BuildToolId = "house" | "factory" | "solar" | "wind" | "hydro" | "gas" | "battery" | "substation" | "bulldoze";
export interface BuildQuote {
  sample: boolean; tool: BuildToolId; title: string; x: number; y: number; opt: string;
  valid: boolean; reason: string | null;
  figures: { k: string; v: string }[];
  effect: { label: string; before: number; after: number; unit: string; loading: boolean }[];
  cost: number; refund: number; credits_after: number; warning: string | null;
  curve: number[] | null; target: string | null; note: string;
}

export class ApiError extends Error {}

async function call<T>(method: "GET" | "POST", path: string, params?: Record<string, string | number>): Promise<T> {
  const q = params
    ? "?" + Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&")
    : "";
  let res: Response;
  try {
    res = await fetch(path + q, { method, headers: { Accept: "application/json" } });
  } catch {
    throw new ApiError("The Voltstead server is not reachable. Is `voltstead serve` running?");
  }
  const body = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) {
    const msg = typeof body === "object" && body !== null && "error" in body ? String((body as { error: unknown }).error) : res.statusText;
    throw new ApiError(msg);
  }
  return body as T;
}

export const api = {
  colony: () => call<Colony>("GET", "/api/colony"),
  preview: (seed: number) => call<Colony>("GET", "/api/preview", { seed }),
  newColony: (seed: number, name: string) => call<RouteResult>("POST", "/api/new", { seed, name }),
  startScenario: (scenario: string) => call<RouteResult>("POST", "/api/new", { scenario }),
  tick: (minutes: number) => call<Colony>("POST", "/api/tick", { minutes }),
  checksum: () => call<{ seed: number; checksum: string }>("GET", "/api/checksum"),
  dispatch: () => call<Dispatch>("GET", "/api/dispatch"),
  blackout: () => call<Blackout>("GET", "/api/events/blackout"),
  restore: (reset = false) => call<Blackout>("POST", "/api/events/blackout/restore", reset ? { reset: 1 } : undefined),
  frequency: () => call<Frequency>("GET", "/api/frequency"),
  checks: () => call<Checks>("GET", "/api/checks"),
  scenarios: () => call<Scenarios>("GET", "/api/scenarios"),
  tutorial: () => call<{ steps: TutorialStep[] }>("GET", "/api/tutorial"),
  reports: () => call<Reports>("GET", "/api/reports"),
  saves: () => call<Saves>("GET", "/api/saves"),
  /** With replace, overwrites the slot with the same name instead of adding one. */
  save: (name: string, replace = false) => call<Saves>("POST", "/api/saves", replace ? { name, replace: 1 } : { name }),
  load: (id: number) => call<RouteResult>("POST", "/api/saves/load", { id }),
  quote: (from: string, to: string, capacity: number) => call<Quote>("GET", "/api/lines/quote", { from, to, capacity }),
  buildLine: (from: string, to: string, capacity: number) =>
    call<{ built: string; colony: Colony }>("POST", "/api/lines", { from, to, capacity }),
  /** x and y are 0..1 across the map. */
  buildQuote: (tool: BuildToolId, x: number, y: number, opt?: string) =>
    call<BuildQuote>("GET", "/api/build/quote", opt ? { tool, x, y, opt } : { tool, x, y }),
  build: (tool: BuildToolId, x: number, y: number, opt?: string) =>
    call<{ built: BuildQuote; colony: Colony }>("POST", "/api/build", opt ? { tool, x, y, opt } : { tool, x, y }),
  upgradeLine: (id: string) => call<{ cost: number; colony: Colony }>("POST", "/api/lines/upgrade", { id }),
};
