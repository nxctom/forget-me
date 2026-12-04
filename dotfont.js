// 5×7 dot-matrix font (+ 2 rows for diacritics), in the style of the Nothing display.

const G = {
  A: "01110 10001 10001 11111 10001 10001 10001",
  B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01110 10001 10000 10000 10000 10001 01110",
  D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111",
  F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01111",
  H: "10001 10001 10001 11111 10001 10001 10001",
  I: "01110 00100 00100 00100 00100 00100 01110",
  J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001",
  L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001",
  N: "10001 10001 11001 10101 10011 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110",
  P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101",
  R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110",
  T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110",
  V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 10101 01010",
  X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100",
  Z: "11111 00001 00010 00100 01000 10000 11111",
  0: "01110 10001 10011 10101 11001 10001 01110",
  1: "00100 01100 00100 00100 00100 00100 01110",
  2: "01110 10001 00001 00010 00100 01000 11111",
  3: "11111 00010 00100 00010 00001 10001 01110",
  4: "00010 00110 01010 10010 11111 00010 00010",
  5: "11111 10000 11110 00001 00001 10001 01110",
  6: "00110 01000 10000 11110 10001 10001 01110",
  7: "11111 00001 00010 00100 01000 01000 01000",
  8: "01110 10001 10001 01110 10001 10001 01110",
  9: "01110 10001 10001 01111 00001 00010 01100",
  ".": "0 0 0 0 0 0 1",
  ":": "0 0 1 0 0 1 0",
  "-": "000 000 000 111 000 000 000",
  "/": "00001 00001 00010 00100 01000 10000 10000",
  " ": "000 000 000 000 000 000 000",
};

const ACC = { acute: ["00010", "00100"], caron: ["01010", "00100"], ring: ["01110", "01010"] };
const COMPOSED = {
  Á: "A acute", É: "E acute", Í: "I acute", Ó: "O acute", Ú: "U acute", Ý: "Y acute",
  Č: "C caron", Ď: "D caron", Ě: "E caron", Ň: "N caron", Ř: "R caron", Š: "S caron",
  Ť: "T caron", Ž: "Z caron", Ů: "U ring",
};

// Returns { w, h, on: [[x, y], ...], cols: [[from, to], ...] }: cols = column range of each character.
export function dotMatrix(text) {
  const chars = [...String(text).toUpperCase()];
  const top = chars.some((c) => COMPOSED[c]) ? 2 : 0;
  const on = [];
  const cols = [];
  let x = 0;
  chars.forEach((c, i) => {
    let base = c;
    let acc = null;
    if (COMPOSED[c]) [base, acc] = COMPOSED[c].split(" ");
    const rows = (G[base] || G[" "]).split(" ");
    const w = rows[0].length;
    if (acc) ACC[acc].forEach((r, y) => [...r].forEach((b, dx) => b === "1" && on.push([x + dx, y])));
    rows.forEach((r, y) => [...r].forEach((b, dx) => b === "1" && on.push([x + dx, y + top])));
    cols.push([x, x + w - 1]);
    x += w + (i < chars.length - 1 ? 1 : 0);
  });
  return { w: x, h: 7 + top, on, cols };
}

// SVG element (for extension pages). opts: pitch, ghost (unlit dots), dimChars (leading chars drawn unlit), redMarks (red diacritics)
export function dotSVG(text, opts = {}) {
  const { pitch = 4, ghost = false, dimChars = 0, className = "" } = opts;
  const m = dotMatrix(text);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${m.w * pitch} ${m.h * pitch}`);
  svg.setAttribute("width", m.w * pitch);
  svg.setAttribute("height", m.h * pitch);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", text);
  if (className) svg.setAttribute("class", className);
  const dimTo = dimChars > 0 ? m.cols[dimChars - 1][1] : -1;
  const lit = new Set(m.on.map(([x, y]) => x + "," + y));
  const r = pitch * 0.4;
  const dot = (x, y, cls) => {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", x * pitch + pitch / 2);
    c.setAttribute("cy", y * pitch + pitch / 2);
    c.setAttribute("r", r);
    c.setAttribute("class", cls);
    svg.append(c);
  };
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < m.w; x++) {
      const on = lit.has(x + "," + y);
      if (on) dot(x, y, x <= dimTo ? "dot-dim" : opts.redMarks && y < m.h - 7 ? "dot-on accent" : "dot-on");
      else if (ghost) dot(x, y, "dot-off");
    }
  }
  return svg;
}
