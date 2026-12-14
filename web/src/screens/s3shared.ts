// Shared pieces for the build-line, scenarios, reports and saves screens.

import { h, icon } from "../dom.js";

const BACK = "M15 5l-7 7 7 7";

/** Header for full-screen menus: a back link, the brand and the page title. */
export function menuHeader(title: string, backHref: string, backLabel: string, extra?: Node): HTMLElement {
  return h(
    "header",
    { class: "panel topbar s3-head" },
    h("a", { class: "s3-back", href: backHref }, icon(BACK), backLabel),
    h("span", { class: "brand", "aria-hidden": "true" }, "Voltstead"),
    h("span", { class: "s3-title" }, title),
    h("span", { class: "spacer" }),
    extra ?? null,
    h("span", { class: "badge", title: "Values come from the sample colony" }, "Sample data"),
  );
}

/** A seed written the way the replay files show it. */
export function hexSeed(seed: number): string {
  return `0x${seed.toString(16).toUpperCase().padStart(8, "0")}`;
}

/** Runs an async action with the button disabled and a busy label. */
export async function busy<T>(btn: HTMLButtonElement, label: string, run: () => Promise<T>): Promise<T> {
  const old = btn.textContent;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = label;
  try {
    return await run();
  } finally {
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    btn.textContent = old;
  }
}
