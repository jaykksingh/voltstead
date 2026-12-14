# Voltstead design specification

Version 1.0, December 2026.

This document is for engineers building the Voltstead browser client. It covers the screens, tokens, components, layout, motion and accessibility rules. Sizes are CSS pixels at a 1280 × 720 game window. The design mockups show the same values. When this document and a mockup disagree, this document wins.

## 1. Screens

| # | Screen | Purpose | Reached from |
|---|---|---|---|
| 1 | Colony view | Build, inspect lines and plants, watch the grid live | Continue, Start colony, screen nav |
| 2 | Cascading blackout | Trip sequence, dark districts, restore order | Screen nav, alarm banner |
| 3 | Grid operator | Dispatch stack, reserve, cost, line table | Screen nav |
| 4 | Plant trip and frequency | Frequency trace, nadir, under-frequency shedding | Screen nav, trip alarm |
| 5 | Engineer view | Solver checks against reference cases, solve timings | Screen nav |
| 6 | Title and main menu | Continue, New colony, Scenarios, Load, Settings, Quit | Game start, Menu button |
| 7 | New colony setup | Name, seed, island size, difficulty, credits, demand growth, plant types, island preview | Main menu |
| 8 | Building a power line | Route preview, voltage level, cost, power-flow preview before and after | Power line tool, "Build parallel line" |
| 9 | Tutorial step | Coach mark over the target control, step counter, Skip, Back, Next | First colony |
| 10 | Scenarios and challenges | Scenario cards with goals and best result | Main menu |
| 11 | Colony reports | Credits in and out, peak demand, generation mix, outage minutes, fuel cost | Colony view |
| 12 | Save, load and replays | Save slots, replays with checksum, verify replay | Main menu |
| 13 | Settings and accessibility | Renderer, simulation, palette, text size, units, autosave | Main menu |

Screens 1–5 share the in-game screen nav (bottom-right). Screens 8 and 9 are states of the colony view and keep Colony as the current tab. Screens 6, 7 and 10–13 use the menu header (back link, wordmark, page title).

## 2. Colour tokens

Keep all colours in one theme file under these names. No hex values in components. In this repository the tokens are CSS custom properties in `web/styles.css` (`--ground`, `--panel-hud`, `--src-hydro` and so on), and the map's canvas colours and line palettes are in `web/src/settings.ts` and `web/src/map.ts`.

### Surfaces and text

| Token | Value | Use |
|---|---|---|
| `ground` | `#0B1220` | Page ground, map frame |
| `panel` | `#111A2B` | Solid panels: menus, forms, reports, dialogs |
| `panel-hud` | `rgba(11,18,32,0.88)` | HUD panels over the map |
| `raised` | `#16233A` | Buttons, tiles, selected table row |
| `border` | `#2A3A52` | Panel and control borders |
| `divider` | `#243247` | Table rules, bar tracks |
| `text` | `#EEF3FA` | Primary text and icons |
| `text-2` | `#C9D4E3` | Body copy on panels |
| `muted` | `#AAB7C8` | Labels, captions, units |

### Accent and status

| Token | Value | Use |
|---|---|---|
| `accent` | `#FFD45C` | Primary action, selection, wordmark, links |
| `accent-hover` | `#FFE7A3` | Hover on accent and links |
| `accent-pressed` | `#E6BC45` | Pressed primary button |
| `good` | `#7EE2A0` | Healthy values, 50.00 Hz |
| `caution-text` | `#FFD9A0` | Warnings and forecasts |
| `danger-text` | `#FF8A80` | Overload and trip values |
| `danger-fill` | `#5A1E1E` | Alarm banner fill |
| `danger-line` | `#FF5A4E` | Alarm border, overloaded line |
| `disabled-bg` / `disabled-text` | `#1A2638` / `#8A96A8` | Disabled controls |
| `scrim` | `rgba(5,9,18,0.66)` | Behind dialogs and tutorial coach marks |

### Map

| Token | Value | Notes |
|---|---|---|
| `sea` | `#1F5F7A` | |
| `land` | `#8DB86B` | `#4E6A45` in blackout areas |
| `hills` | `#6F9E55` | `#3F5838` in blackout areas |
| `beach` | `#E9D8A6` | Coast outline, 10 px |
| `river` | `#4CA3C7` | 9 px, round caps |

### Power sources

Use this order wherever sources are listed or stacked: hydro, solar, wind, gas, battery. With this order, neighbouring colours stay apart for common colour-vision deficiencies.

| Token | Value |
|---|---|
| `src-hydro` | `#2E86AB` |
| `src-solar` | `#FFD45C` |
| `src-wind` | `#9AD1D4` |
| `src-gas` | `#E08E45` |
| `src-battery` | `#7EE2A0` |

The source colours are lighter than ideal chart colours. Charts that use them must keep 2 px gaps between segments, a legend, and direct labels or a table view.

Chart-only series for money: income `#C28F24`, spending `#5E8FE0`.

## 3. Line load scale

Lines are drawn on the map with colour and width both set by loading. Width alone must be enough to read the band.

| Loading | Standard | Colour-blind safe | Width | Pattern |
|---|---|---|---|---|
| under 60 % | `#4CC9F0` | `#56B4E9` | 4 px | solid |
| 60–85 % | `#FFC83D` | `#F0E442` | 5 px from 60 %, 6 px from 75 % | solid |
| over 85 % | `#FF5A4E` | `#D55E00` | 7 px | solid; dash 14/4 in colour-blind safe |
| tripped | `#6B7686` | `#6B7686` | 4 px | dash 8/6 |

- **Selected line:** an 18 px accent glow at 35 % opacity, drawn under the line.
- **Proposed line (build mode):** accent, 5 px, dash 12/7, with a 16 px accent glow at 25 % opacity.
- **Substations:** 14 × 14 squares, radius 2, ground fill, 2 px `#F3F6FA` stroke.
- **Line labels:** JetBrains Mono 12 px, e.g. `L7 · 92 %`.

## 4. Typography

The fonts are Space Grotesk (headings), Inter (UI) and JetBrains Mono (numbers). All three use the SIL Open Font Licence. Ship them with the client as `woff2`, with no network font loading.

| Role | Font | Weight / size / line | Use |
|---|---|---|---|
| Display | Space Grotesk | 700 / 56 / 1.1 | Title screen wordmark only |
| Heading 1 | Space Grotesk | 700 / 34 / 42 | Spec and report page titles |
| Heading 2 | Space Grotesk | 600 / 20 / 26 | Dialogs, section titles |
| Panel title | Space Grotesk | 600 / 18 / 24 | Inspector and panel headings, menu header title |
| Small heading | Space Grotesk | 600 / 15 / 20 | Cards and groups |
| Body | Inter | 400 / 14 / 21 | Dialog and panel copy |
| UI | Inter | 500 / 13 / 18 | Buttons, tables, top bar |
| Caption | Inter | 400 / 12 / 18 | Hints, units, legends |
| Label | Inter | 600 / 11 / 14, caps, letter-spacing 0.06em | Panel kind labels ("SELECTED LINE") |
| Numbers | JetBrains Mono | 500 / 13 / 18 | Every live value |

Number rules:
- Always print the unit: `118 of 128 MW`, `50.00 Hz`, `0.97 pu`, `3.1 km`.
- Put a space before `%`.
- Use comma thousands separators: `482,300`.
- Frequency always has two decimals.

## 5. Spacing, radii and sizes

- **Spacing scale:** 4, 8, 12, 16, 20, 32, 48.
- **Radii:** panel 10, button 8, chip 6, tag 4. Substations 2.
- **Elevation:** no shadows. HUD panels sit on the map with a 1 px border over the 88 % ground. Dialogs use a solid panel over the scrim.

| Control | Size |
|---|---|
| Menu and form buttons, inputs | 44 px tall |
| Panel buttons | 40 px tall |
| HUD speed controls | 36 px tall, 6 px gaps |
| Tool buttons | 44 × 44, 6 px gaps |
| Chips | 28 px tall |
| Inspector | 300 px wide |
| Top bar | 12 px inset, about 50 px tall |

## 6. Components

### Buttons

| Variant | Default | Hover | Pressed | Disabled |
|---|---|---|---|---|
| Primary | `accent` bg, `ground` text | `accent-hover` | `accent-pressed`, 1 px down | `disabled-bg` / `disabled-text` |
| Secondary | `raised` bg, `border` | `#1D2E4A` bg, `#3A4E6C` border | `#0F1A2C`, 1 px down | same |
| Ghost | transparent, `text-2` | `raised` bg, `text` | `#0F1A2C` | `disabled-text` |
| Tool | `raised`, `border`, 22 px icon | `#3A4E6C` border | selected: `accent` bg, `ground` icon, `aria-pressed="true"` | same |

- One primary button per panel.
- A disabled button explains why in a tooltip.
- The focus ring appears on `:focus-visible` only: 2 px `text` outline with a 2 px offset.

### Inputs and controls

- **Text inputs and selects:**
  - Default: 44 px, `ground` fill, 1 px `border`, radius 8.
  - Focus: 2 px `accent` border.
  - Error: 2 px `danger-line` border, a message in `danger-text` 12 px, and `aria-invalid` with `aria-describedby`.
- **Checkbox and radio:** native inputs with `accent-color: accent`, 18 px, with rows at least 36 px tall.
- **Segmented control:** a radio group inside a 3 px padded track on `ground`. The selected option has an `accent` fill and `ground` text.
- **Toggle:** a checkbox with `role="switch"`. The track is 40 × 24 (on: `accent`, off: `border`) and the knob is 18 px.
- **Slider:** native range input. Always print the value and unit beside it in mono, e.g. `2.5 % / week`.

### Alerts

| Kind | Border | Fill | Text | Role |
|---|---|---|---|---|
| Info | `#4CC9F0` | `panel` | `text` | `status` |
| Warning | `#FFC83D` | `panel` | `caution-text` | `status` |
| Trip / danger | `danger-line` | `danger-fill` | `text` | `alert` |

- Every alert has an icon and a leading word ("Info.", "Warning.", "Trip.").
- A trip pauses the game when "Pause on alarm" is on.

### Chips and tags

- **Source chip:** 28 px tall, `raised`, a 10 px colour square and the source name.
- **Status chip:** carries an icon as well as its colour (Normal, Caution, Overload, Tripped).
- **Tag:** 11 px, weight 600, radius 4, e.g. "Verified", "Day 34".

### Navigation

- **Screen nav:** bottom-right, HUD panel, 5 links. The current link has an `accent` fill and `aria-current="page"`.
- **Menu header:** 52 px tall at a 12 px inset. Left to right: back link, wordmark, page title. Page actions sit on the right.

### Tables

- **Header:** 12 px, weight 600, `muted`. Text columns are left-aligned and number columns right-aligned. The unit goes in the header.
- **Numbers:** mono and right-aligned.
- **Rules:** 1 px `divider` above each body row. No vertical rules and no zebra stripes.
- **Selected row:** `raised` fill.
- **Loading values:** coloured with the status text colours and always printed as numbers.
- **Structure:** `border-collapse: separate`, real `<th scope="col">`, no merged cells.

### Inspector panel (right side)

Top to bottom:
1. Kind label in caps.
2. Name and route as the panel title.
3. Key value as a bar and a number. The bar colour follows the load scale.
4. Facts grid: muted names, mono values with units.
5. Forecast or consequence in `caution-text`, one or two sentences.
6. At most two actions. The primary action fixes the problem shown.

The panel is 300 px wide, 72 px from the top and 12 px from the right. Content sets its height, and it never reaches the screen nav.

### Build mode (power line)

- **Status banner:** at the top, centred between the toolbar and the inspector, reading "Placing line · From Town substation · click a substation to finish · Esc cancels".
- **Inspector:**
  - Length, build time and cost tiles.
  - A voltage radio group (33 / 66 / 132 kV), each option showing its rating and cost.
  - A power-flow preview table (line, now, after) for the lines the new line changes, with the change in losses.
  - Cancel and Build buttons.

The preview comes from a real power-flow solve of the network with the new line added, at the next forecast peak.

### Tutorial coach mark

- A scrim covers the screen, with cut-outs around the target control and the map targets.
- Cut-outs have a 2.5 px `accent` outline.
- The card is a solid panel with an `accent` border and an arrow pointing at the target.
- The card shows "Step N of M", a title, one or two sentences, any shortcut, progress dots, and Skip, Back and Next.
- The game stays paused during a step.

## 7. HUD layout (in-game screens)

| Zone | Position | Contents |
|---|---|---|
| Top bar | top, 12 px inset, full width | Menu, wordmark, colony and clock, credits, demand, supply, frequency |
| Toolbar | left 12, top 72 | 10 tools in a column |
| Inspector | right 12, top 72, 300 wide | Selected object |
| Status banner | top 72, centred between toolbar and inspector | Only while a tool is active |
| Legend | bottom-left | Line loading key |
| Speed | bottom-centre | Pause, 1×, 3×, 10× |
| Screen nav | bottom-right | Five in-game screens |

Zones never overlap. Larger windows grow the map; panels keep their sizes.

## 8. Motion

| Token | Duration | Easing | Use |
|---|---|---|---|
| `fast` | 120 ms | ease-out | Hover, press, toggle |
| `base` | 200 ms | ease-out | Panel open, tab change, inspector swap |
| `slow` | 320 ms | ease-in-out | Dialog and scrim, screen change |
| `flow` | 1.2 s loop | linear | Dashes move along lines; speed follows MW |
| `alarm` | 2 × 600 ms | ease-in-out | Trip flash on line and banner, then steady |

- **Reduce motion:**
  - Flow dashes stop.
  - The alarm flash becomes a steady outline.
  - Other transitions become a 120 ms fade.
- **Simulation speed:** UI timing does not change with simulation speed.

## 9. Accessibility

- **Targets:** 44 px for menus, forms and tools. Dense HUD controls are 36 px with at least 4 px between them, above the WCAG 2.2 minimum of 24 px.
- **Contrast:** 4.5:1 for all text, and 3:1 for icons, lines and control borders that carry meaning. Measured pairs:
  - `text` on `ground`: 16.8:1
  - `ground` on `accent`: 13.2:1
  - `muted` on `raised`: 7.7:1
  - `danger-text` on `panel`: 7.6:1
  - `text` on `danger-fill`: 11.5:1
  - tripped line on `ground`: 4.1:1
- **Never colour alone:**
  - Line width also encodes load, and tripped lines are dashed.
  - Alerts carry an icon and a word.
  - Chart series have a legend and a table view.
- **Keyboard:**
  - Every action works without a mouse.
  - Tab order: top bar, tools, map, inspector, bottom bar.
  - Arrow keys step between substations on the map.
  - Esc cancels placement.
- **Focus:** a 2 px `text` ring with a 2 px offset, on `:focus-visible`.
- **Screen readers:**
  - Trips are announced with `role="alert"` and forecasts with `role="status"`.
  - The Grid operator screen is the text view of the map.
  - Icon-only buttons have an `aria-label`.
  - SVG figures have `role="img"` and an `aria-label` that states the data.
- **Settings:** colour-blind safe line palette, text size 90–150 %, reduce motion, pause on alarm.

## 10. Icons

- Inline SVG on a 24 px grid with a 2 px stroke, round joins and no fill.
- Shown at 22 px in tool buttons and 18 px in menus and inputs.
- The stroke uses `text`, or `ground` on an `accent` background.
- No emoji and no icon fonts.
- Tool set: house, factory, solar, wind, hydro, gas plant, battery, power line, substation, bulldoze.

## 11. Rendering notes

- **Renderers:** the map draws with WebGL when available and falls back to Canvas 2D. Both paths use the same tokens and line widths.
- **Panels:** all panels, menus and dialogs are HTML over the canvas, so they keep native focus, text selection and screen reader support.
- **Mockup tag:** the "Mockup · sample values" tag appears only in the design mockups and is not part of the game UI.
