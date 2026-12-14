# Third-party software

The game itself uses no third-party code. It has no outside Rust crates, and the only npm package is `typescript`, a development dependency used to compile `web/src`. The compiled `web/dist` is committed, so running the game needs neither.

## Checking tools (not vendored)

Python is used only to check the solvers' answers. It is never used at runtime. These packages are not part of this repository. They are installed into a git-ignored `third_party/` folder or a local virtual environment.

| Package | Licence | Use |
|---|---|---|
| pandapower | BSD-3-Clause | Reference AC power flow and N-1 results; ships the MATPOWER test cases |
| highspy (HiGHS) | MIT | Reference optimal cost for the dispatch LP |
| numpy, scipy, pandas, networkx and other dependencies | BSD / MIT / similar permissive | Pulled in by pandapower and highspy |
| tqdm | MPL-2.0 AND MIT | Progress-bar dependency of pandapower. Installed unmodified, used only through pandapower, and not in this repository |

No copyleft licence (GPL, LGPL, AGPL, CC BY-SA) applies to anything in the repository or the checking setup.

### Offline install

The workspace desktop has no internet, so the dependencies are uploaded as Linux wheels:

- 24 wheels, about 77 MB for Python 3.12. Sets are prepared for Python 3.10, 3.11, 3.12 and 3.13.
- Install command: `pip install --no-index --find-links third_party/wheels pandapower highspy`.

### Test cases

pandapower bundles the MATPOWER cases used by the targets (case9, case14, case30, case118, case300 and case2869pegase), so no separate download is needed. The cases are read from the installed package and are not copied into this repository.

## Fonts and assets

- **Fonts.** The UI names Space Grotesk, Inter and JetBrains Mono with system fallbacks. No font files are bundled and nothing is fetched from Google Fonts or any other network source at runtime.
- **Art.** All game art is drawn procedurally by the game's own code. No commercial assets.
