// The few icons the Companion draws, as inline SVG built by hand (no icon font, no file to
// fetch). They take their colour from the text colour around them (currentColor) and are
// hidden from assistive technology: the button that holds one carries the name.

const NS = "http://www.w3.org/2000/svg";

export type IconName = "play" | "stop" | "spinner" | "previous" | "next" | "close" | "hidden";

type Shape = [tag: "path" | "rect" | "circle" | "polyline", attributes: Record<string, string>];

const FILLED = { fill: "currentColor" };
const STROKED = { fill: "none", stroke: "currentColor", "stroke-width": "2.5", "stroke-linecap": "round", "stroke-linejoin": "round" };

const SHAPES: Record<IconName, Shape[]> = {
  play: [["path", { ...FILLED, d: "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" }]],
  stop: [["rect", { ...FILLED, x: "6", y: "6", width: "12", height: "12", rx: "2" }]],
  // An open ring that turns (the turning is the panel's CSS, and stops for reduced motion).
  spinner: [["circle", { ...STROKED, class: "spin", cx: "12", cy: "12", r: "8", "stroke-dasharray": "28 50" }]],
  previous: [["polyline", { ...STROKED, points: "14.5 6 8.5 12 14.5 18" }]],
  next: [["polyline", { ...STROKED, points: "9.5 6 15.5 12 9.5 18" }]],
  close: [["path", { ...STROKED, d: "M6 6l12 12M18 6L6 18" }]],
  // An eye with a stroke through it: the translation is hidden.
  hidden: [
    ["path", { ...STROKED, "stroke-width": "2", d: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" }],
    ["circle", { ...STROKED, "stroke-width": "2", cx: "12", cy: "12", r: "3" }],
    ["path", { ...STROKED, "stroke-width": "2", d: "M4 4l16 16" }],
  ],
};

export function icon(doc: Document, name: IconName): SVGElement {
  const svg = doc.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.dataset.icon = name;
  for (const [tag, attributes] of SHAPES[name]) {
    const shape = doc.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}
