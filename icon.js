// Toolbar icon: black rounded square with a ring of dots (dot-matrix).
// forget = red filled centre (wiped when closed), keep = green filled centre (remembered),
// none = ring only (not a website), off = grey ring with a white pause sign (auto-wipe off).
// No DOM needed: used by the background (ImageData) and tools/make-icons.mjs (PNG).

const RING = ["01110", "10001", "10001", "10001", "01110"];

export function iconPixels(size, state) {
  const WHITE = [255, 255, 255];
  const RED = [215, 25, 33];
  const GREEN = [52, 199, 89];
  const GRAY = [70, 70, 70];
  const ringColor = state === "off" ? GRAY : WHITE;

  const inset = size * 0.12;
  const cell = (size - 2 * inset) / 5;
  const dots = [];
  RING.forEach((row, y) =>
    [...row].forEach((b, x) => b === "1" && dots.push({ x, y, r: cell * 0.36, c: ringColor }))
  );
  if (state === "off") {
    for (let y = 1; y <= 3; y++) for (const x of [1, 3]) dots.push({ x, y, r: cell * 0.42, c: WHITE });
  }
  const fill = state === "forget" ? RED : state === "keep" ? GREEN : null;
  if (fill) {
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) dots.push({ x, y, r: cell * 0.42, c: fill });
  }
  for (const d of dots) {
    d.cx = inset + (d.x + 0.5) * cell;
    d.cy = inset + (d.y + 0.5) * cell;
  }

  const radius = size * 0.24;
  const inBg = (px, py) => {
    const qx = Math.max(radius - px, 0, px - (size - radius));
    const qy = Math.max(radius - py, 0, py - (size - radius));
    return qx * qx + qy * qy <= radius * radius;
  };

  const SS = 4;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS;
          const y = py + (sy + 0.5) / SS;
          if (!inBg(x, y)) continue;
          let col = [0, 0, 0];
          for (const d of dots) {
            if ((x - d.cx) ** 2 + (y - d.cy) ** 2 <= d.r * d.r) {
              col = d.c;
              break;
            }
          }
          r += col[0]; g += col[1]; b += col[2]; a++;
        }
      }
      const i = (py * size + px) * 4;
      if (a) {
        data[i] = r / a;
        data[i + 1] = g / a;
        data[i + 2] = b / a;
        data[i + 3] = (a / (SS * SS)) * 255;
      }
    }
  }
  return data;
}
