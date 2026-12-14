# Roadmap

**Today.** A playable UI prototype on sample data. Every screen exists and is served by the local Rust server. The engineering work below is still to be done.

## Hour 0: offline check

Check the desktop before writing code:

- Rust and Python versions.
- Install the matching pandapower and highspy wheels with `pip --no-index`.
- Confirm that pandapower solves case9.
- Check WebGL in the browser (the client falls back to Canvas 2D if it is missing).

## First 8 hours

| Hours | Work |
|---|---|
| 0 to 3 | MATPOWER case-file reader, and a harness that solves the same cases with pandapower and collects the answers |
| 3 to 6 | Newton-Raphson power flow matching case9, case14 and case30 |
| 6 to 8 | Own sparse LU factorisation, case300 matched, first timings |

## Sessions

1. **Power flow on small cases.** Case reader, pandapower harness, power flow on the small cases.
2. **Scaling up.** Fill-reducing ordering, case2869pegase, incremental re-solve, N-1 contingency analysis.
3. **Dispatch and dynamics.** Dispatch LP solver checked against HiGHS, frequency dynamics, protection relays and cascading trips.
4. **Colony simulation.** Buildings, factories, demand, economy, and a deterministic tick.
5. **Game client.** WebGL client: map, construction tools, line-loading and voltage overlays, and the blackout view, wired to the real solvers. The current prototype screens are the starting point.
6. **Finishing.** Scenarios, tutorial, save, load and replay, and a performance pass.

## Targets

| Area | Target |
|---|---|
| Power flow | Matches pandapower on case9, case14, case30, case118, case300 and case2869pegase: voltage magnitude within 1e-6 p.u., angle within 1e-6 rad, same number of iterations or fewer |
| Dispatch | Optimal cost matches HiGHS to a relative 1e-7 on 10,000 generated problems, with all limits respected |
| N-1 | case118 contingency analysis in under 1 s on 4 cores; line overloads match pandapower |
| Frequency | Lowest point and settling value after a plant trip within 0.01 Hz of a fine-step reference integration |
| Scale | 10,000 buildings on a 3,000-bus grid at 60 ticks/s; re-solve under 5 ms after a line is added or removed |
| Determinism | Same inputs give the same checksum on every run and with any thread count |
| Game | Playable end to end: tutorial, building and upgrading, blackout-and-restore scenario, save and load, replays |

## Out of scope

- Nuclear plants.
- Electromagnetic transients (the standard simplified frequency model is used instead).
- Multiplayer.
