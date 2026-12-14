# Voltstead

A colony builder in which the power grid is real engineering. Players settle an
island and power it with hydro, wind, solar, battery and gas plants joined by
transmission lines and substations. Overloaded lines trip and cascade into
blackouts, the grid operator runs plants in the cheapest order that keeps every
line within its limit, and the grid frequency dips when a plant trips.

## Status

**A playable UI prototype on sample data.** Every screen of the game is built
and runs in the browser against a local Rust server. The AC power-flow,
dispatch and frequency solvers are planned work (see
[docs/ROADMAP.md](docs/ROADMAP.md)).

What is real today:

- A Rust workspace with no outside crates: the colony and grid model, a
  deterministic sample-colony generator (SplitMix64, same seed gives the same
  colony and the same FNV-1a checksum), a hand-written JSON writer, and a
  standard-library HTTP/1.1 server bound to `127.0.0.1`.
- A JSON API behind every screen: colony state, a game clock that ticks
  deterministically, building and upgrading lines, placing and demolishing
  buildings and plants with a priced quote first, the blackout restore
  sequence, scenarios, in-memory saves and loads, reports, and measured tick
  timings.
- A TypeScript browser client (compiled by `tsc` alone, no bundler, no runtime
  packages) with a Canvas 2D island map drawn from server data. Lines and
  substations are clickable, line colour and width show loading, and the
  colour-blind palette and reduced motion are in Settings.

What is sample data today: line flows are scaled from a fixed reference
pattern by the load, the dispatch is a merit order over sample curves, the
cascade and the frequency trace are scripted, and the engineer view lists the
planned checks with their targets (the results appear as each solver lands).
The top bar carries a "Sample data" tag until then.

## Run (offline)

Needs only a Rust toolchain. The compiled client is committed in `web/dist`,
so Node is not needed to play.

```sh
cargo run --release --bin voltstead -- serve
# Voltstead running at http://127.0.0.1:8080/ (seed 7)
```

Open http://127.0.0.1:8080/ in a browser. Options:

```sh
voltstead serve [--port N] [--seed S] [--web DIR]
voltstead checksum [--seed S]      # print the sample colony's checksum
```

## Screens

| Route | Screen |
|---|---|
| `#/` | Title menu |
| `#/new` | New colony: name, seed and island preview |
| `#/colony` | Colony view: map, top bar, build tools, inspector, legend, speed controls |
| `#/colony?tool=factory` | A placement tool open (house, factory, solar, wind, hydro, gas, battery, substation, bulldoze): site check, options, grid-effect preview, cost |
| `#/build` | Build a power line: pick two substations, see length, cost and flow note |
| `#/tutorial` | Tutorial coach marks over the colony view |
| `#/blackout` | Cascading blackout and the step-by-step restore |
| `#/dispatch` | Grid operator: generation stack over the day, reserve, cost, plant table |
| `#/frequency` | Plant trip: frequency trace, lowest point, load shedding, who covered the loss |
| `#/engineer` | Engineer view: planned checks against pandapower and HiGHS, determinism, tick timings |
| `#/scenarios` | Scenarios and challenges |
| `#/reports` | Colony reports by week (credits, peak demand, generation mix, outage minutes by area, fuel cost) or for today |
| `#/saves` | Saves and replays |
| `#/settings` | Settings: line palette, renderer, motion, labels, default speed |

Screenshots of every screen are in [docs/screenshots](docs/screenshots).

![Colony view](docs/screenshots/colony.png)

| | |
|---|---|
| ![Blackout](docs/screenshots/blackout.png) | ![Grid operator](docs/screenshots/grid-operator.png) |
| ![Build line](docs/screenshots/build-line.png) | ![Factory tool](docs/screenshots/tool-factory.png) |
| ![Frequency](docs/screenshots/frequency.png) | ![Reports](docs/screenshots/reports.png) |

## Develop

```sh
cargo test                                   # model, HTTP, routing, files, end to end
cargo fmt --all --check
cargo clippy --all-targets -- -D warnings
npm install                                  # TypeScript compiler only
npm run check                                # tsc --noEmit, strict
npm run build                                # compile web/src to web/dist
```

## Layout

```
crates/vs-model    colony and grid types, sample generator, screen data, JSON, checksum
crates/vs-server   HTTP server, API router, static files, `voltstead` binary
web/               index.html, styles.css, css/, src/ (TypeScript), dist/ (compiled)
docs/              design spec, architecture, roadmap, third-party notes, screenshots
```

- [docs/DESIGN-SPEC.md](docs/DESIGN-SPEC.md): screens, tokens, components, layout, motion, accessibility
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the pieces fit and where the solvers plug in
- [docs/ROADMAP.md](docs/ROADMAP.md): the planned sessions
- [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md): reference tools used only for checking

Fonts: the design uses Space Grotesk, Inter and JetBrains Mono. Nothing is
downloaded at runtime; the client falls back to fonts already on the machine.

## License

MIT. See [LICENSE](LICENSE).
