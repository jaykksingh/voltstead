// Save, load and replays. Verifying a replay loads its state on the server
// and recomputes the state checksum, which must equal the stored one.

import { api, type SaveSlot, type Saves } from "../api.js";
import type { Screen } from "../context.js";
import { fmt, h, toast } from "../dom.js";
import { errorPanel } from "../hud.js";
import { busy, hexSeed, menuHeader } from "./s3shared.js";

/** The server's checksum of the colony it holds now. */
async function currentChecksum(): Promise<{ seed: number; checksum: string }> {
  const res = await fetch("/api/checksum", { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Checksum request failed (${res.status})`);
  return (await res.json()) as { seed: number; checksum: string };
}

export const savesScreen: Screen = async (ctx) => {
  ctx.map.configure({ dim: 0.55 });
  const back = ctx.params.get("from") === "colony" ? ["#/colony", "Back to colony"] : ["#/title", "Main menu"];
  ctx.layer.append(menuHeader("Save, load and replays", back[0], back[1]));
  const page = h("main", { class: "panel page", "aria-labelledby": "sv-title" });
  ctx.layer.append(page);

  let data: Saves;
  try {
    data = await api.saves();
  } catch (e) {
    page.append(errorPanel((e as Error).message));
    return undefined;
  }
  if (!ctx.alive()) return undefined;

  const slotsBody = h("tbody");
  const replayList = h("div", { class: "s3-replays", role: "list" });
  const note = h("p", { class: "note" });
  const nameInput = h("input", { type: "text", id: "sv-name", maxlength: 40, autocomplete: "off", placeholder: "Harbor Reach, evening" });
  const saveBtn = h("button", { class: "btn primary", type: "submit" }, "Save here");
  const form = h("form", { class: "s3-saveform", "aria-label": "Save the current colony" },
    h("div", { class: "field" }, h("label", { for: "sv-name" }, "Save the current colony as"), nameInput),
    saveBtn);

  page.append(
    h("div", { class: "page-head" },
      h("h1", { id: "sv-title" }, "Saves and replays"),
      h("span", { class: "muted" }, "A save holds the seed and the full colony state; loading checks it by checksum.")),
    h("div", { class: "s3-split" },
      h("section", { class: "col", "aria-labelledby": "sv-slots" },
        h("h2", { id: "sv-slots", class: "s3-h2" }, "Save slots"),
        h("div", { class: "table-wrap" },
          h("table", { class: "t" },
            h("caption", { class: "s3-sr" }, "Saved colonies"),
            h("thead", null, h("tr", null,
              h("th", { scope: "col", style: "width: 30%" }, "Slot"),
              h("th", { scope: "col", style: "width: 22%" }, "In-game time"),
              h("th", { scope: "col", class: "num", style: "width: 16%" }, "Credits"),
              h("th", { scope: "col", class: "num", style: "width: 10%" }, "Lines"),
              h("th", { scope: "col", style: "width: 22%" }, h("span", { class: "s3-sr" }, "Actions")))),
            slotsBody)),
        form,
        note),
      h("section", { class: "col", "aria-labelledby": "sv-replays" },
        h("h2", { id: "sv-replays", class: "s3-h2" }, "Replays"),
        h("p", { class: "note" }, "The simulation is deterministic: the same seed and inputs must end at the same checksum. Verify loads the replay on the server and recomputes it."),
        replayList)),
  );

  const open = async (slot: SaveSlot, btn: HTMLButtonElement) => {
    try {
      const r = await busy(btn, "Loading…", () => api.load(slot.id));
      if (!ctx.alive()) return;
      ctx.map.setColony(r.colony);
      ctx.go(r.route);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  function slotRow(slot: SaveSlot): HTMLElement {
    const load = h("button", { class: "btn small", type: "button", "aria-label": `Load ${slot.name}` }, "Load");
    load.addEventListener("click", () => void open(slot, load));
    return h("tr", null,
      h("td", null, h("div", null, slot.name), h("div", { class: "muted s3-small" }, `${slot.colony} · ${slot.note}`)),
      h("td", { class: "mono" }, `Day ${slot.day} · ${slot.clock}`),
      h("td", { class: "num" }, fmt(slot.credits)),
      h("td", { class: "num" }, String(slot.lines)),
      h("td", { class: "s3-actions" }, load));
  }

  function replayCard(slot: SaveSlot): HTMLElement {
    const result = h("div", { class: "s3-result", role: "status", "aria-live": "polite" });
    const watch = h("button", { class: "btn small", type: "button", "aria-label": `Watch ${slot.name}` }, "Watch");
    const verify = h("button", { class: "btn small", type: "button", "aria-label": `Verify ${slot.name}` }, "Verify replay");
    watch.addEventListener("click", () => void open(slot, watch));
    verify.addEventListener("click", async () => {
      try {
        const got = await busy(verify, "Verifying…", async () => {
          const r = await api.load(slot.id);
          ctx.map.setColony(r.colony);
          return currentChecksum();
        });
        if (!ctx.alive()) return;
        const ok = got.checksum === slot.checksum;
        result.className = `s3-result ${ok ? "good" : "bad"}`;
        result.replaceChildren(
          h("strong", null, ok ? "Checksum matches" : "Checksum differs"),
          h("span", { class: "mono" }, ok ? got.checksum : `${got.checksum} ≠ ${slot.checksum}`),
          h("span", { class: "muted" }, "The colony is now at this replay's state."));
      } catch (e) {
        toast((e as Error).message, "error");
      }
    });
    return h("article", { class: "card s3-replay", role: "listitem", "aria-label": slot.name },
      h("div", { class: "s3-replay-head" },
        h("div", null, h("h3", null, slot.name), h("div", { class: "muted s3-small" }, `${slot.colony} · Day ${slot.day} · ${slot.clock} · ${slot.note}`)),
        h("div", { class: "btn-row s3-fit" }, watch, verify)),
      h("dl", { class: "s3-facts" },
        h("dt", null, "Seed"), h("dd", { class: "mono" }, hexSeed(slot.seed)),
        h("dt", null, "Checksum"), h("dd", { class: "mono" }, slot.checksum)),
      result);
  }

  function render(d: Saves) {
    const saves = d.saves.filter((x) => x.kind === "save");
    const replays = d.saves.filter((x) => x.kind === "replay");
    slotsBody.replaceChildren(...(saves.length
      ? saves.map(slotRow)
      : [h("tr", null, h("td", { colspan: 5, class: "muted" }, "No saves yet."))]));
    replayList.replaceChildren(...(replays.length
      ? replays.map(replayCard)
      : [h("p", { class: "note" }, "No replays recorded yet.")]));
    note.textContent = d.note;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) {
      toast("Give the save a name first.", "error");
      nameInput.focus();
      return;
    }
    try {
      const d = await busy(saveBtn, "Saving…", () => api.save(name));
      if (!ctx.alive()) return;
      nameInput.value = "";
      render(d);
      toast(`Saved as "${name}".`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });

  render(data);
  return undefined;
};
