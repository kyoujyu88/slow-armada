
const paths = {
  lane: "M6 17 17 6M6 7h10v10M3 15l3-3 6 6-3 3-6-6ZM12 6l3-3 6 6-3 3",
  jump: "M3 6l6 6-6 6m7-12 6 6-6 6m7-12 5 6-5 6",
  normal: "M3 19 21 3l-6 19-4-8-8 5Zm8-5L21 3",
  planet: "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM4 11C-8 23 26 10 22 6c-.5-.5-1.5-.5-3 .1",
  money: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-6-3a4 4 0 1 0 0 6",
  fleet: "m12 2 6 14-6-3-6 3 6-14ZM5 12 1 21l6-3m12-6 4 9-6-3",
  ship: "M12 2 3 21l9-5 9 5L12 2Zm0 4v10",
  target: "M20 12a8 8 0 1 0-16 0 8 8 0 1 0 16 0ZM12 1v6m0 10v6M1 12h6m10 0h6m-11 0h.1",
  close: "M5 5l14 14M5 19 19 5",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  focus: "M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6m6-3h6m-3-3v6",
  crown: "m3 6 5 5 4-7 4 7 5-5-2 11H5L3 6Zm3 14h12",
  menu: "M3 6h18M3 12h18M3 18h18",
  help: "M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0ZM9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3v.1",
  log: "M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12",
  score: "m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6Z",
  clock: "M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM12 6v6l4 2",
  retreat: "M20 19v-4a7 7 0 0 0-7-7H4m6-6L4 8l6 6",
  hold: "M5 5h14v14H5z",
  pause: "M7 4h3v16H7zM14 4h3v16h-3z",
  play: "M6 3v18l15-9L6 3Z",
  arrow: "M3 12h18m-7-7 7 7-7 7",
  back: "M21 12H3m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  up: "m6 15 6-6 6 6",
  check: "m4 12 5 5L20 6",
  flag: "M5 22V3m0 1c6-5 8 5 15 0v10c-7 5-9-5-15 0",
  layers: "m2 7 10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5",
  industry: "M3 21V9l6 4V8l6 4 1-9h3l2 18H3Zm4-4h1m4 0h1m4 0h1",
  trade: "M3 7h18l-5-5M21 17H3l5 5",
  lab: "M8 3h8m-6 0v7L3 20h18l-7-10V3M7 15h10",
  dock: "m3 5 4 4m10 6 4 4M5 17 17 5m-4 0 5-3 4 4-3 5M3 13l8 8M4 20l-2 2",
  jammer: "M12 13v8M9 21h6M9 6a4.5 4.5 0 0 0 0 7m6-7a4.5 4.5 0 0 1 0 7M6 3a9 9 0 0 0 0 13M18 3a9 9 0 0 1 0 13",
  shield: "m12 2 9 4c0 8-3 13-9 16C6 19 3 14 3 6l9-4Z",
  salvo: "m4 20 16-16m-7 0h7v7M3 13l6-6m2 14 6-6",
  ai: "m12 2 9 5v10l-9 5-9-5V7l9-5ZM7 10h10v5H7zM12 7v3",
  export: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  import: "M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5",
  save: "M4 3h13l4 4v14H3V3h1Zm4 0v6h8V3m-9 18v-8h10v8",
  sound: "M3 9h4l6-5v16l-6-5H3ZM17 8q4 4 0 8m3-11q6 7 0 14",
  mute: "M3 9h4l6-5v16l-6-5H3ZM17 9l6 6m0-6-6 6",
  warning: "m12 3 10 17H2L12 3Zm0 6v4m0 3v.1",
  storm: "M14 2 4 14h7l-1 8 10-12h-7l1-8Z",
  reef: "m7 3 6 4-3 7-7-2 4-9Zm10 9 5 3-3 6-6-3 4-6Z",
  dark: "M20 16A9 9 0 0 1 9 4a9 9 0 1 0 11 12Z",
};
export type Icon = keyof typeof paths;
export function icon(name: Icon, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${name === "play" || name === "pause" ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}
export function esc(x: string) {
  return x.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
export function el(id: string) {
  return document.getElementById(id)!;
}
export function btn(action: string, glyph: Icon, label: string, extra = "") {
  return `<button data-do="${action}" class="icon-btn ${extra}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
}
export const side = (owner: number | null) => (owner === null ? "neutral" : owner === 0 ? "ally" : "enemy");
export const affiliation = (owner: number | null) => (owner === null ? "中立" : owner === 0 ? "自軍" : "敵軍");
// Patch text and attributes in place: a changing ETA must never swallow a click or move focus.
const last = new WeakMap<HTMLElement, string>();
function sync(a: Node, b: Node) {
  if (a.nodeType === Node.TEXT_NODE) {
    if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    return;
  }
  if (a instanceof Element && b instanceof Element) {
    for (const key of a.getAttributeNames()) if (!b.hasAttribute(key)) a.removeAttribute(key);
    for (const key of b.getAttributeNames()) {
      const v = b.getAttribute(key)!;
      if (a.getAttribute(key) !== v) a.setAttribute(key, v);
    }
  }
  const old = [...a.childNodes],
    next = [...b.childNodes];
  for (const [i, item] of next.entries()) {
    const prev = old[i];
    if (!prev) a.appendChild(item);
    else if (prev.nodeName !== item.nodeName) a.replaceChild(item, prev);
    else sync(prev, item);
  }
  for (const extra of old.slice(next.length)) a.removeChild(extra);
}
const template = document.createElement("template");
export function update(node: HTMLElement, html: string) {
  if (last.get(node) === html) return;
  template.innerHTML = html;
  sync(node, template.content);
  last.set(node, html);
}
