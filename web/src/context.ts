// What every screen receives from the shell.

import type { MapView } from "./map.js";
import type { Settings } from "./settings.js";

export interface Ctx {
  /** The overlay layer above the map; cleared between screens. */
  layer: HTMLElement;
  map: MapView;
  settings: () => Settings;
  setSettings: (s: Settings) => void;
  go: (hash: string) => void;
  /** False once the player has left this screen. */
  alive: () => boolean;
  params: URLSearchParams;
}

/** A screen renders into ctx.layer and may return a cleanup function. */
export type Screen = (ctx: Ctx) => Promise<(() => void) | void>;
