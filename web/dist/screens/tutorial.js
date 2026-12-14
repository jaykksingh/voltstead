// Tutorial: the live colony HUD with coach marks that point at one part of
// the screen at a time. Steps come from /api/tutorial.
import { api } from "../api.js";
import { h } from "../dom.js";
import { errorPanel } from "../hud.js";
import { mountColonyHud } from "./colony.js";
const PAD = 6;
const CARD_W = 340;
const GAP = 16;
const EDGE = 12;
export const tutorialScreen = async (ctx) => {
    let steps;
    let hud;
    try {
        const [t, mounted] = await Promise.all([api.tutorial(), mountColonyHud(ctx, { navId: "colony", speed: 0 })]);
        steps = t.steps;
        hud = mounted;
    }
    catch (e) {
        if (ctx.alive())
            ctx.layer.append(errorPanel(e.message));
        return undefined;
    }
    if (!ctx.alive()) {
        hud.destroy();
        return undefined;
    }
    if (steps.length === 0) {
        ctx.layer.append(errorPanel("The tutorial has no steps."));
        return () => hud.destroy();
    }
    const requested = Number(ctx.params.get("step") ?? "1");
    let index = Number.isInteger(requested) && requested >= 1 && requested <= steps.length ? requested - 1 : 0;
    const ring = h("div", { class: "ring", "aria-hidden": "true" });
    const count = h("div", { class: "count eyebrow" });
    const title = h("h2", { id: "s1-coach-title", tabindex: "-1" });
    const body = h("p", { id: "s1-coach-body" });
    const backBtn = h("button", { type: "button", class: "btn", onclick: () => show(index - 1) }, "Back");
    const nextBtn = h("button", { type: "button", class: "btn primary", onclick: () => next() }, "Next");
    const skipBtn = h("button", { type: "button", class: "btn s1-skip", onclick: () => ctx.go("#/colony") }, "Skip");
    const progress = h("div", { class: "s1-dots", "aria-hidden": "true" }, steps.map(() => h("span")));
    const card = h("section", { class: "panel coach", role: "dialog", "aria-modal": "false", "aria-labelledby": "s1-coach-title", "aria-describedby": "s1-coach-body" }, count, title, body, progress, h("p", { class: "note" }, "The game stays paused while the tutorial is open. Esc skips, arrow keys move between steps."), h("div", { class: "s1-coach-actions" }, skipBtn, h("span", { class: "spacer" }), backBtn, nextBtn));
    ctx.layer.append(ring, card);
    function next() {
        if (index >= steps.length - 1)
            ctx.go("#/colony");
        else
            show(index + 1);
    }
    function targetBox(step) {
        const t = step.target;
        if (t.startsWith("line:")) {
            const id = t.slice(5);
            hud.select({ kind: "line", id });
            const mid = ctx.map.lineMidpoint(id);
            if (mid) {
                const p = ctx.map.worldToScreen(mid.x, mid.y);
                return { x: p.x - 40, y: p.y - 40, w: 80, h: 80 };
            }
        }
        if (t === "map") {
            const c = ctx.map.getColony();
            if (c && c.substations.length > 0) {
                let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
                for (const s of c.substations) {
                    const p = ctx.map.worldToScreen(s.x, s.y);
                    x0 = Math.min(x0, p.x);
                    y0 = Math.min(y0, p.y);
                    x1 = Math.max(x1, p.x);
                    y1 = Math.max(y1, p.y);
                }
                return { x: x0 - 30, y: y0 - 30, w: x1 - x0 + 60, h: y1 - y0 + 60 };
            }
        }
        const el = ctx.layer.querySelector(`[data-target="${CSS.escape(t)}"]`);
        if (el) {
            const r = el.getBoundingClientRect();
            return { x: r.left, y: r.top, w: r.width, h: r.height };
        }
        const W = window.innerWidth, H = window.innerHeight;
        return { x: W / 2 - 60, y: H / 2 - 60, w: 120, h: 120 };
    }
    function place() {
        const step = steps[index];
        if (!step)
            return;
        const b = targetBox(step);
        ring.style.left = `${b.x - PAD}px`;
        ring.style.top = `${b.y - PAD}px`;
        ring.style.width = `${b.w + PAD * 2}px`;
        ring.style.height = `${b.h + PAD * 2}px`;
        // Put the card beside the target: right, left, below, then above.
        const W = window.innerWidth, H = window.innerHeight;
        const ch = card.offsetHeight || 220;
        const clampY = (y) => Math.min(Math.max(EDGE, y), H - ch - EDGE);
        const clampX = (x) => Math.min(Math.max(EDGE, x), W - CARD_W - EDGE);
        let x, y;
        if (b.x + b.w + PAD + GAP + CARD_W <= W - EDGE) {
            x = b.x + b.w + PAD + GAP;
            y = clampY(b.y);
        }
        else if (b.x - PAD - GAP - CARD_W >= EDGE) {
            x = b.x - PAD - GAP - CARD_W;
            y = clampY(b.y);
        }
        else if (b.y + b.h + PAD + GAP + ch <= H - EDGE) {
            x = clampX(b.x);
            y = b.y + b.h + PAD + GAP;
        }
        else {
            x = clampX(b.x);
            y = clampY(b.y - PAD - GAP - ch);
        }
        card.style.left = `${x}px`;
        card.style.top = `${y}px`;
    }
    function show(i) {
        if (i < 0 || i >= steps.length)
            return;
        index = i;
        const step = steps[i];
        if (!step)
            return;
        count.textContent = `Step ${i + 1} of ${steps.length}`;
        title.textContent = step.title;
        body.textContent = step.body;
        backBtn.disabled = i === 0;
        nextBtn.textContent = i === steps.length - 1 ? "Finish" : "Next";
        progress.querySelectorAll("span").forEach((d, k) => d.classList.toggle("on", k <= i));
        place();
        title.focus();
    }
    const onKey = (e) => {
        if (e.key === "Escape") {
            e.preventDefault();
            ctx.go("#/colony");
        }
        else if (e.key === "ArrowRight" && !(e.target instanceof HTMLInputElement)) {
            e.preventDefault();
            next();
        }
        else if (e.key === "ArrowLeft" && !(e.target instanceof HTMLInputElement)) {
            e.preventDefault();
            show(index - 1);
        }
    };
    const onResize = () => place();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    // Wait one frame so the HUD has its final layout before measuring.
    const raf = requestAnimationFrame(() => {
        if (ctx.alive())
            show(index);
    });
    return () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("resize", onResize);
        hud.destroy();
    };
};
