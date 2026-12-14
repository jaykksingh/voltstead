# Voltstead

A colony builder in which the power grid is real engineering. Players settle an
island and power it with hydro, wind, solar, battery and gas plants joined by
transmission lines and substations. The grid is solved as an AC power flow,
dispatched by a linear program, and its frequency responds when a plant trips.

## Status

Work in progress: a playable UI prototype on deterministic sample data.

- `crates/vs-model`: colony and grid types, a seeded sample-colony generator,
  JSON output and a run checksum.
- `crates/vs-server`: a standard-library-only HTTP server that serves the
  browser client and a JSON API on `127.0.0.1`.
- `web/`: the browser client in TypeScript (in progress).

The AC power-flow, dispatch and frequency solvers are planned work.

## Run

```sh
cargo run --release --bin voltstead -- serve
```

No network access is needed. No third-party crates are used.

## License

MIT. See [LICENSE](LICENSE).
