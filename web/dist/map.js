// Canvas 2D renderer for the island map, with hit testing for lines and
// substations. Everything is drawn procedurally from the server's colony data.
import { loadColor, loadWidth, PALETTES } from "./settings.js";
const DEFAULT_CONFIG = {
    dim: 0, overrides: null, darkArea: null, selected: null, interactive: false,
    buildMode: false, buildFrom: null, buildTo: null, fit: "cover",
};
const SEA = "#1F5F7A", LAND = "#8DB86B", HILL = "#6F9E55", BEACH = "#E9D8A6", RIVER = "#4CA3C7";
const WALL = "#F4EBDD", ROOF = "#C8553D", INK = "#0B1220", WHITE = "#F3F6FA";
const FONT_UI = getComputedStyle(document.documentElement).getPropertyValue("--font-ui").trim() || "sans-serif";
const FONT_MONO = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "monospace";
export class MapView {
    constructor(canvas, settings) {
        this.canvas = canvas;
        this.settings = settings;
        this.colony = null;
        this.cfg = { ...DEFAULT_CONFIG };
        this.scale = 1;
        this.ox = 0;
        this.oy = 0;
        this.dpr = 1;
        this.pointer = null;
        this.raf = 0;
        this.hoverPick = null;
        /** Drag-to-pan offset in CSS pixels, kept within the world's edges. */
        this.panX = 0;
        this.panY = 0;
        this.drag = null;
        this.suppressClick = false;
        this.onPick = null;
        /** When set, clicks go here in world units instead of to onPick. */
        this.onClickWorld = null;
        /** Extra drawing in world units, after the grid and labels. */
        this.overlay = null;
        const g = canvas.getContext("2d");
        if (!g)
            throw new Error("Canvas 2D is not available");
        this.g = g;
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
        canvas.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 || this.cfg.fit !== "cover")
                return;
            this.drag = { x: e.clientX, y: e.clientY, px: this.panX, py: this.panY, moved: false };
        });
        window.addEventListener("pointermove", (e) => {
            const d = this.drag;
            if (!d)
                return;
            if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5)
                d.moved = true;
            if (d.moved) {
                this.panX = d.px + e.clientX - d.x;
                this.panY = d.py + e.clientY - d.y;
                this.canvas.classList.add("panning");
            }
        });
        window.addEventListener("pointerup", () => {
            if (this.drag?.moved)
                this.suppressClick = true;
            this.drag = null;
            this.canvas.classList.remove("panning");
        });
        canvas.addEventListener("click", (e) => {
            if (this.suppressClick) {
                this.suppressClick = false;
                return;
            }
            if (this.onClickWorld) {
                const w = this.screenToWorld(e.clientX, e.clientY);
                this.onClickWorld(w.x, w.y);
                return;
            }
            if (!this.cfg.interactive)
                return;
            this.onPick?.(this.pick(e.clientX, e.clientY));
        });
        canvas.addEventListener("mousemove", (e) => {
            const w = this.screenToWorld(e.clientX, e.clientY);
            this.pointer = w;
            this.hoverPick = this.cfg.interactive ? this.pick(e.clientX, e.clientY) : null;
            canvas.classList.toggle("pickable", this.hoverPick !== null);
        });
        canvas.addEventListener("mouseleave", () => {
            this.pointer = null;
            this.hoverPick = null;
        });
        this.resize();
        this.raf = requestAnimationFrame((t) => this.frame(t));
    }
    destroy() {
        cancelAnimationFrame(this.raf);
        this.observer.disconnect();
    }
    setColony(c) {
        this.colony = c;
    }
    /** The pointer position in world units, or null when it is off the map. */
    pointerWorld() {
        return this.pointer;
    }
    getColony() {
        return this.colony;
    }
    configure(cfg) {
        this.cfg = { ...this.cfg, ...cfg };
        this.canvas.classList.toggle("crosshair", this.cfg.buildMode);
    }
    reset() {
        this.cfg = { ...DEFAULT_CONFIG };
        this.onPick = null;
        this.onClickWorld = null;
        this.overlay = null;
        this.canvas.classList.remove("pickable", "crosshair");
    }
    resize() {
        const r = this.canvas.getBoundingClientRect();
        this.dpr = window.devicePixelRatio || 1;
        this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
        this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
        this.layout();
    }
    layout() {
        const r = this.canvas.getBoundingClientRect();
        const W = this.colony?.world.w ?? 1280, H = this.colony?.world.h ?? 720;
        const sx = r.width / W, sy = r.height / H;
        this.scale = this.cfg.fit === "cover" ? Math.max(sx, sy) : Math.min(sx, sy);
        const cx = (r.width - W * this.scale) / 2;
        const cy = (r.height - H * this.scale) / 2;
        // Panning may reveal up to 320 px of sea beyond each edge of the world.
        const slack = 320;
        this.panX = Math.max(cx - slack, Math.min(-cx + slack, this.panX));
        this.panY = Math.max(cy - slack, Math.min(-cy + slack, this.panY));
        this.ox = cx + (this.cfg.fit === "cover" ? this.panX : 0);
        this.oy = cy + (this.cfg.fit === "cover" ? this.panY : 0);
    }
    worldToScreen(x, y) {
        const r = this.canvas.getBoundingClientRect();
        return { x: r.left + this.ox + x * this.scale, y: r.top + this.oy + y * this.scale };
    }
    screenToWorld(cx, cy) {
        const r = this.canvas.getBoundingClientRect();
        return { x: (cx - r.left - this.ox) / this.scale, y: (cy - r.top - this.oy) / this.scale };
    }
    /** The line or substation under a screen point. Substations win. */
    pick(cx, cy) {
        const c = this.colony;
        if (!c)
            return null;
        const p = this.screenToWorld(cx, cy);
        const tol = 10 / Math.min(this.scale, 1.5);
        let best = null;
        let bestD = Infinity;
        for (const s of c.substations) {
            const d = Math.hypot(s.x - p.x, s.y - p.y);
            if (d < tol + 4 && d < bestD) {
                best = { kind: "sub", id: s.id };
                bestD = d;
            }
        }
        if (best)
            return best;
        for (const l of c.lines) {
            const a = this.sub(l.from), b = this.sub(l.to);
            if (!a || !b)
                continue;
            const off = this.parallelOffset(l);
            const d = segDist(p.x, p.y, a.x + off.x, a.y + off.y, b.x + off.x, b.y + off.y);
            if (d < tol && d < bestD) {
                best = { kind: "line", id: l.id };
                bestD = d;
            }
        }
        return best;
    }
    lineMidpoint(id) {
        const l = this.colony?.lines.find((x) => x.id === id);
        if (!l)
            return null;
        const a = this.sub(l.from), b = this.sub(l.to);
        if (!a || !b)
            return null;
        const off = this.parallelOffset(l);
        return { x: (a.x + b.x) / 2 + off.x, y: (a.y + b.y) / 2 + off.y };
    }
    sub(id) {
        return this.colony?.substations.find((s) => s.id === id);
    }
    /** Lines sharing a corridor are drawn side by side. */
    parallelOffset(l) {
        const c = this.colony;
        if (!c)
            return { x: 0, y: 0 };
        const same = c.lines.filter((o) => (o.from === l.from && o.to === l.to) || (o.from === l.to && o.to === l.from));
        if (same.length < 2)
            return { x: 0, y: 0 };
        const i = same.findIndex((o) => o.id === l.id);
        const a = this.sub(l.from), b = this.sub(l.to);
        if (!a || !b)
            return { x: 0, y: 0 };
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
        const k = (i - (same.length - 1) / 2) * 12;
        return { x: nx * k, y: ny * k };
    }
    lineState(l) {
        const o = this.cfg.overrides?.get(l.id);
        return o ?? { status: l.status, loading: l.loading };
    }
    frame(t) {
        this.layout();
        this.draw(this.settings().reduceMotion ? 0 : t / 1000);
        this.raf = requestAnimationFrame((tt) => this.frame(tt));
    }
    draw(time) {
        const g = this.g;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.fillStyle = SEA;
        g.fillRect(0, 0, this.canvas.width, this.canvas.height);
        const c = this.colony;
        if (!c)
            return;
        const k = this.dpr * this.scale;
        g.setTransform(k, 0, 0, k, this.dpr * this.ox, this.dpr * this.oy);
        this.drawGround(c, time);
        if (this.cfg.darkArea) {
            g.fillStyle = "rgba(5, 8, 15, 0.62)";
            smoothPath(g, this.cfg.darkArea, true);
            g.fill();
        }
        this.drawLines(c, time);
        this.drawSubstations(c, time);
        this.drawLabels(c);
        if (this.overlay) {
            g.save();
            this.overlay(g, time);
            g.restore();
        }
        if (this.cfg.dim > 0) {
            g.setTransform(1, 0, 0, 1, 0, 0);
            g.fillStyle = `rgba(11, 18, 32, ${this.cfg.dim})`;
            g.fillRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }
    drawGround(c, time) {
        const g = this.g;
        g.strokeStyle = "#3B7E99";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(60, 90);
        g.bezierCurveTo(140, 60, 200, 100, 260, 70);
        g.moveTo(980, 660);
        g.bezierCurveTo(1040, 640, 1100, 670, 1170, 645);
        g.moveTo(1080, 80);
        g.bezierCurveTo(1130, 90, 1170, 70, 1210, 85);
        g.stroke();
        smoothPath(g, c.island, true);
        g.fillStyle = LAND;
        g.fill();
        g.strokeStyle = BEACH;
        g.lineWidth = 10;
        g.stroke();
        g.fillStyle = HILL;
        for (const hl of c.hills) {
            g.beginPath();
            g.ellipse(hl.x, hl.y, hl.rx, hl.ry, 0, 0, Math.PI * 2);
            g.fill();
        }
        g.strokeStyle = RIVER;
        g.lineWidth = 9;
        g.lineCap = "round";
        smoothPath(g, c.river, false);
        g.stroke();
        const dam = c.river[1];
        if (dam) {
            g.fillStyle = "#D9DEE5";
            g.fillRect(dam[0] - 17, dam[1] - 6, 34, 12);
        }
        const [sx, sy] = c.solar_origin;
        g.fillStyle = "#21407A";
        for (let r = 0; r < 4; r++)
            for (let col = 0; col < 6; col++)
                g.fillRect(sx + col * 18, sy + r * 14, 15, 10);
        const windOut = c.plants.find((p) => p.source === "wind");
        const spin = windOut ? 0.6 + (windOut.output_mw / windOut.capacity_mw) * 2.4 : 1;
        g.strokeStyle = WHITE;
        g.lineWidth = 2.5;
        c.turbines.forEach(([x, y], i) => {
            g.beginPath();
            g.moveTo(x, y);
            g.lineTo(x, y + 26);
            const a0 = time * spin + i * 0.9;
            for (let b = 0; b < 3; b++) {
                const a = a0 + (b * Math.PI * 2) / 3;
                g.moveTo(x, y);
                g.lineTo(x + Math.sin(a) * 14, y - Math.cos(a) * 14);
            }
            g.stroke();
        });
        if (this.settings().mapDetail === "simple") {
            // Districts as flat areas: one block for the town, one for industry.
            const area = (kind, fill, pad) => {
                const bs = c.buildings.filter((b) => b.kind === kind);
                if (!bs.length)
                    return;
                const xs = bs.map((b) => b.x), ys = bs.map((b) => b.y);
                g.fillStyle = fill;
                roundRect(g, Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad + 16, Math.max(...ys) - Math.min(...ys) + 2 * pad + 12, 6);
                g.fill();
            };
            area("house", "rgba(200, 85, 61, 0.55)", 6);
            area("factory", "rgba(154, 166, 181, 0.8)", 4);
        }
        for (const b of this.settings().mapDetail === "simple" ? [] : c.buildings) {
            if (b.kind === "house") {
                g.fillStyle = WALL;
                g.fillRect(b.x, b.y, 16, 12);
                g.fillStyle = ROOF;
                g.fillRect(b.x - 1, b.y - 4, 18, 5);
            }
            else {
                g.fillStyle = "#9AA6B5";
                g.fillRect(b.x, b.y, 40, 24);
                g.fillStyle = "#6E7886";
                g.fillRect(b.x + 28, b.y - 12, 6, 14);
            }
        }
        g.fillStyle = "#B8A88A";
        g.fillRect(900, 560, 54, 34);
        g.fillStyle = "#8F8169";
        g.beginPath();
        g.arc(944, 552, 9, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#3D8B6D";
        for (const x of [392, 408, 424])
            g.fillRect(x, 520, 12, 20);
    }
    drawLines(c, time) {
        const g = this.g;
        const pal = PALETTES[this.settings().palette];
        const sel = this.cfg.selected;
        g.lineCap = "round";
        for (const l of c.lines) {
            const a = this.sub(l.from), b = this.sub(l.to);
            if (!a || !b)
                continue;
            const off = this.parallelOffset(l);
            const x1 = a.x + off.x, y1 = a.y + off.y, x2 = b.x + off.x, y2 = b.y + off.y;
            const st = this.lineState(l);
            const isSel = sel?.kind === "line" && sel.id === l.id;
            const isHover = this.hoverPick?.kind === "line" && this.hoverPick.id === l.id;
            if (isSel || isHover) {
                g.strokeStyle = isSel ? "rgba(255, 212, 92, 0.35)" : "rgba(255, 255, 255, 0.22)";
                g.lineWidth = 18;
                g.setLineDash([]);
                g.beginPath();
                g.moveTo(x1, y1);
                g.lineTo(x2, y2);
                g.stroke();
            }
            if (st.status === "tripped") {
                g.strokeStyle = pal.tripped;
                g.lineWidth = 4;
                g.setLineDash([8, 6]);
                g.beginPath();
                g.moveTo(x1, y1);
                g.lineTo(x2, y2);
                g.stroke();
                g.setLineDash([]);
                continue;
            }
            g.strokeStyle = loadColor(st.loading, pal);
            g.lineWidth = loadWidth(st.loading);
            if (pal.marked && st.loading > 0.85)
                g.setLineDash([14, 4]);
            g.beginPath();
            g.moveTo(x1, y1);
            g.lineTo(x2, y2);
            g.stroke();
            g.setLineDash([]);
            // Moving dots show the direction and size of the flow.
            if (this.cfg.dim < 0.3 && st.loading > 0.02) {
                const len = Math.hypot(x2 - x1, y2 - y1);
                const n = Math.max(2, Math.round(len / 70));
                const speed = 18 + st.loading * 60;
                g.fillStyle = "rgba(255, 255, 255, 0.85)";
                for (let i = 0; i < n; i++) {
                    const f = (((time * speed) / len + i / n) % 1 + 1) % 1;
                    g.beginPath();
                    g.arc(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f, 2.2, 0, Math.PI * 2);
                    g.fill();
                }
            }
        }
        // Build preview.
        const from = this.cfg.buildFrom ? this.sub(this.cfg.buildFrom) : undefined;
        if (from) {
            const toSub = this.cfg.buildTo ? this.sub(this.cfg.buildTo) : undefined;
            const to = toSub ? { x: toSub.x, y: toSub.y } : this.pointer;
            if (to) {
                g.strokeStyle = "rgba(255, 212, 92, 0.25)";
                g.lineWidth = 16;
                g.beginPath();
                g.moveTo(from.x, from.y);
                g.lineTo(to.x, to.y);
                g.stroke();
                g.strokeStyle = "#FFD45C";
                g.lineWidth = 5;
                g.setLineDash([12, 7]);
                g.lineDashOffset = -time * 30;
                g.beginPath();
                g.moveTo(from.x, from.y);
                g.lineTo(to.x, to.y);
                g.stroke();
                g.setLineDash([]);
                g.lineDashOffset = 0;
            }
        }
    }
    drawSubstations(c, time) {
        const g = this.g;
        const building = this.cfg.buildMode;
        for (const s of c.substations) {
            const sel = (this.cfg.selected?.kind === "sub" && this.cfg.selected.id === s.id) || this.cfg.buildFrom === s.id || this.cfg.buildTo === s.id;
            const hover = this.hoverPick?.kind === "sub" && this.hoverPick.id === s.id;
            if (building || sel || hover) {
                const pulse = sel ? 13 : 11 + Math.sin(time * 4) * 2;
                g.strokeStyle = sel ? "#FFD45C" : "rgba(255, 212, 92, 0.6)";
                g.lineWidth = 2;
                g.beginPath();
                g.arc(s.x, s.y, pulse, 0, Math.PI * 2);
                g.stroke();
            }
            const half = sel ? 9 : 7;
            g.fillStyle = INK;
            g.strokeStyle = sel ? "#FFD45C" : WHITE;
            g.lineWidth = sel ? 3 : 2;
            roundRect(g, s.x - half, s.y - half, half * 2, half * 2, 2);
            g.fill();
            g.stroke();
        }
    }
    drawLabels(c) {
        const g = this.g;
        g.textBaseline = "alphabetic";
        g.font = `600 12px ${FONT_UI}`;
        const dark = this.cfg.darkArea;
        const label = (text, x, y) => {
            // Labels inside a blacked-out area switch to light text.
            const inDark = dark !== null && pointInPolygon(x + 20, y - 4, dark);
            g.lineWidth = 3;
            g.strokeStyle = inDark ? "rgba(5, 8, 15, 0.85)" : "rgba(141, 184, 107, 0.85)";
            g.strokeText(text, x, y);
            g.fillStyle = inDark ? "#EEF3FA" : INK;
            g.fillText(text, x, y);
        };
        for (const p of c.plants)
            label(`${p.name} ${Math.round(p.capacity_mw)} MW`, p.label_x, p.label_y);
        const houses = c.buildings.filter((b) => b.kind === "house");
        const bottom = houses.reduce((m, b) => Math.max(m, b.y), 360);
        label(`${c.name} town`, 520, bottom + 34);
        label("Industry", 780, 560);
        const all = this.settings().allLineLabels;
        g.font = `500 12px ${FONT_MONO}`;
        for (const l of c.lines) {
            const st = this.lineState(l);
            const isSel = this.cfg.selected?.kind === "line" && this.cfg.selected.id === l.id;
            if (!(isSel || all || st.loading > 0.85 || st.status === "tripped"))
                continue;
            const m = this.lineMidpoint(l.id);
            if (!m)
                continue;
            const text = st.status === "tripped" ? `${l.id} tripped` : `${l.id} · ${Math.round(st.loading * 100)} %`;
            const w = g.measureText(text).width;
            g.fillStyle = "rgba(11, 18, 32, 0.82)";
            roundRect(g, m.x + 10, m.y - 22, w + 10, 18, 4);
            g.fill();
            g.fillStyle = st.status === "tripped" ? "#C9D4E3" : "#EEF3FA";
            g.fillText(text, m.x + 15, m.y - 9);
        }
    }
}
function pointInPolygon(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
            inside = !inside;
    }
    return inside;
}
function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}
function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
}
/** A smooth curve through the midpoints of the polygon's edges. */
function smoothPath(g, pts, closed) {
    g.beginPath();
    if (pts.length < 2)
        return;
    if (!closed) {
        g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length - 1; i++) {
            const [x, y] = pts[i], [nx, ny] = pts[i + 1];
            g.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
        }
        const last = pts[pts.length - 1];
        g.lineTo(last[0], last[1]);
        return;
    }
    const n = pts.length;
    const mid = (i) => {
        const a = pts[i % n], b = pts[(i + 1) % n];
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    };
    const m0 = mid(0);
    g.moveTo(m0[0], m0[1]);
    for (let i = 1; i <= n; i++) {
        const p = pts[i % n], m = mid(i);
        g.quadraticCurveTo(p[0], p[1], m[0], m[1]);
    }
    g.closePath();
}
