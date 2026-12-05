// Tiny DOM helpers (no framework). Text always goes in via textContent.
export const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}

export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}

function setAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// International Symbol of Access, drawn in currentColor on a 24-unit grid (S+ R1 item 5).
// isaShape() returns the bare shapes for use inside another SVG; isaIcon() a standalone icon.
export function isaShape() {
  return [
    s('circle', { cx: 10.5, cy: 3.6, r: 2.3, fill: 'currentColor', stroke: 'none' }),
    s('path', { d: 'M10.5 7.4V13.2H16.4L18.6 19.6', fill: 'none' }),
    s('path', { d: 'M10.5 10.2H15', fill: 'none' }),
    s('path', { d: 'M7.4 11.2A5.9 5.9 0 1 0 15.2 19.2', fill: 'none' }),
  ];
}
export function isaIcon(size = 14, cls = 'isa') {
  return s('svg', { class: cls, width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, ...isaShape());
}
