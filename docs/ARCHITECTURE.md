# Architecture

Voltstead is a colony builder in which the power grid is solved as real AC power flow. This document describes the code as it exists today and where the planned engineering crates plug in.

**Status.** The repository is a playable UI prototype on sample data. Every screen works and is served by a local Rust server. The grid numbers come from a deterministic sample generator, not from solvers. The AC power-flow, dispatch and frequency solvers are planned work (see [ROADMAP.md](ROADMAP.md)).

## Overview

```
 browser (web/dist, TypeScript -> JS)
   |  hash routes: #/title, #/colony, #/dispatch, ...
   |  fetch() JSON
   v
 vs-server  (std-only HTTP/1.1, 127.0.0.1:8080)
   |  static files from web/ (index.html, styles.css, css/, dist/)
   |  /api/* JSON
   v
 vs-model   (colony and grid types, sample generator, JSON writer, checksum)
   .
   .  planned
   v
 vs-flow / vs-dispatch / vs-dynamics      vs-check (Python harness, checking only)
```

Everything runs on one machine with no network access. There are no outside Rust crates and no npm packages at runtime.

## Cargo workspace (exists)

### vs-model

- **Types.** Colony and grid types: island outline, hills, river, buildings, substations (buses, with load share and sample voltage), lines (from, to, rating, reference flow, status), plants (source, units, capacity, cost) and the daily demand, solar and battery curves (`curves.rs`).
- **Sample generator.** A deterministic generator seeded with SplitMix64. The same seed always gives the same island, substations, lines, plants and 24-hour demand curve.
- **JSON.** A hand-written JSON writer, with string escaping covered by tests. No serde.
- **Screens.** `screens.rs` derives the data behind the grid operator, blackout, frequency, engineer, scenarios, tutorial and reports screens.
- **Checksum.** An FNV-1a 64-bit checksum over the canonical JSON of the state. It is used to show determinism (same seed gives the same checksum) and is shown on the saves and replays screen.

### vs-server

- **Server.** A std-only HTTP/1.1 server (`std::net::TcpListener`) bound to `127.0.0.1:8080` by default.
- **Static files.** Serves `web/` (the page, styles and compiled `dist/`) with correct content types. Only known file types are served; `..`, hidden segments, backslashes, NUL bytes and symlinks that leave the web root are refused.
- **Endpoints.** JSON endpoints under `/api/`: `health`, `colony`, `preview?seed=`, `new` (POST, seed/name or scenario), `tick` (POST, minutes), `checksum`, `dispatch`, `events/blackout`, `events/blackout/restore` (POST), `frequency`, `checks`, `scenarios`, `tutorial`, `reports`, `saves` (GET, POST), `saves/load` (POST), `lines/quote`, `lines` (POST, build), `lines/upgrade` (POST), and `build/quote` and `build` (POST) for the placement tools (house, factory, solar, wind, hydro, gas, battery, substation, bulldoze; `build.rs` in vs-model). Saves are kept in memory while the server runs.
- **Tests.** Unit tests cover request parsing, routing, JSON escaping, generator determinism and path-traversal refusal; an integration test talks to a running server over TCP.

The route table is `ROUTES` in `crates/vs-server/src/app.rs`.

### Binary

```
voltstead serve [--port N] [--seed S] [--web DIR]
voltstead checksum [--seed S]
```

`serve` starts the server and prints the local URL. `--seed` picks the sample colony (default 7, Harbor Reach). `checksum` prints the checksum of a seed's sample colony.

## Web client (exists)

- **Source.** `web/src/*.ts` is TypeScript in strict mode. It is compiled by `tsc` alone (no bundler) to `web/dist`.
- **Built output.** `web/dist` is committed, so the game runs offline without Node. Node and `typescript` are needed only to rebuild the client.
- **Routing.** Hash routing (`#/route`) with one module per screen. The screens are: title menu, new colony, colony view, build line, tutorial overlay, blackout, grid operator (dispatch), frequency, engineer view, scenarios, reports, saves and replays, and settings.
- **Map.** The island map is drawn with Canvas 2D from server data. Line colour and width both encode loading, so the map is never read by colour alone. Clicking a line or substation updates the inspector panel.
- **Styles.** `web/styles.css` holds the design tokens as CSS variables (see [DESIGN-SPEC.md](DESIGN-SPEC.md)). Fonts use system fallbacks; nothing is loaded from the internet.

## Data flow today

1. `voltstead serve --seed S` generates the sample colony in `vs-model`.
2. The browser loads `web/index.html` and the compiled JS from `web/dist`.
3. Each screen fetches its JSON from `/api/*` and renders it.
4. The tick endpoint advances the clock. Values change deterministically from the seed and the tick count.

## Planned crates (not yet written)

| Crate | Purpose | Plugs in at |
|---|---|---|
| `vs-flow` | AC power flow: MATPOWER case reader, Y-bus, Newton-Raphson, own sparse LU with fill-reducing ordering, incremental re-solve when a line is added or removed, N-1 contingency analysis | replaces the sample line loadings, voltages and losses behind the colony, build-line and engineer endpoints |
| `vs-dispatch` | Own linear-programming solver for hourly economic dispatch with line limits and reserve | replaces the sample stack behind the grid-operator endpoint |
| `vs-dynamics` | Aggregate frequency model (inertia, governor response, damping), under-frequency load shedding, protection relays and cascading trips | replaces the sample trace behind the frequency and blackout endpoints |
| `vs-check` | Python harness (not a Rust crate) that solves the same cases with pandapower and HiGHS and compares the answers | used only in tests and benchmarks, never at runtime |

When the solvers land, the endpoint shapes stay the same. Only the source of the numbers changes, so the client needs no rework. A WebSocket stream for live ticks is planned alongside the colony simulation. WebGL rendering is planned, with the current Canvas 2D map kept as a fallback.

## Determinism

The simulation state is a pure function of the seed and the sequence of player actions. The checksum is computed over that state. The target is that the same inputs give the same checksum on every run and with any thread count.
