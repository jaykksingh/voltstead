// Small DOM helpers. Text always goes in through text nodes, never as HTML.
function apply(el, attrs) {
    if (!attrs)
        return;
    for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false)
            continue;
        if (typeof v === "function") {
            el.addEventListener(k.slice(2).toLowerCase(), v);
        }
        else if (v === true) {
            el.setAttribute(k, "");
        }
        else {
            el.setAttribute(k === "className" ? "class" : k, String(v));
        }
    }
}
function append(el, children) {
    for (const c of children.flat()) {
        if (c === null || c === undefined || c === false)
            continue;
        el.append(typeof c === "number" ? String(c) : c);
    }
}
export function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    apply(el, attrs);
    append(el, children);
    return el;
}
const SVG_NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...children) {
    const el = document.createElementNS(SVG_NS, tag);
    apply(el, attrs);
    append(el, children);
    return el;
}
/** An inline icon from a path in a 24×24 box. */
export function icon(d) {
    return s("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, s("path", { d }));
}
export function fmt(n, decimals = 0) {
    return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
export function pct(fraction) {
    return `${Math.round(fraction * 100)} %`;
}
export function toast(message, kind = "info") {
    const host = document.getElementById("toasts");
    if (!host)
        return;
    const t = h("div", { class: `toast ${kind === "error" ? "error" : ""}` }, message);
    host.append(t);
    window.setTimeout(() => t.remove(), 3800);
}
