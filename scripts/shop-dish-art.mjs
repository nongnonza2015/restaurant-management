// Draws a picture for each dish that has no photo yet (illustration: true in app/shop/catalog.ts) and saves it as
// public/lablarr/shop/<id>.webp. A drawing shows only what the dish's recipe really puts in the box, and the
// storefront labels it "ภาพประกอบ" so nobody takes it for a photo. Real photos are never overwritten: when a photo
// arrives, save it as public/lablarr/shop/<id>.webp and take the dish's illustration flag off.
// Run `npm run shop:art`, then `npm run line:images` for the LINE copies. Same input, same picture.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { menu } from "../app/shop/catalog.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const SIZE = 800;
const n = (value) => Math.round(value * 10) / 10;

function seeded(text) {
  let seed = [...text].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BACKGROUND = {
  "ไก่": "#f4ead8", "หมู": "#f3e3da", "ทะเล": "#e2ecee", "สลัด": "#e5eed9", "ผัก / ไข่": "#ecefd6", "เพิ่มเติม": "#f1ece2",
};

const DEFS = `<defs>
  <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
  <filter id="soft2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5"/></filter>
  <radialGradient id="light" cx=".5" cy=".48" r=".62">
    <stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="kraft" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#f0dfc0"/><stop offset="1" stop-color="#e2c79d"/>
  </linearGradient>
  <radialGradient id="volume" cx=".36" cy=".3" r=".8">
    <stop offset="0" stop-color="#fff" stop-opacity=".4"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/>
    <stop offset="1" stop-color="#3a2410" stop-opacity=".16"/>
  </radialGradient>
  <radialGradient id="yolk" cx=".4" cy=".38" r=".7">
    <stop offset="0" stop-color="#ffd45c"/><stop offset=".72" stop-color="#f5a31b"/><stop offset="1" stop-color="#e3880d"/>
  </radialGradient>
  <radialGradient id="boiled" cx=".45" cy=".42" r=".65">
    <stop offset="0" stop-color="#fbdc74"/><stop offset="1" stop-color="#ecb23b"/>
  </radialGradient>
  <radialGradient id="jaew" cx=".45" cy=".4" r=".7">
    <stop offset="0" stop-color="#9a4224"/><stop offset="1" stop-color="#5c2113"/>
  </radialGradient>
</defs>`;

function painter(rand) {
  const between = (min, max) => min + rand() * (max - min);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const inside = (cx, cy, rx, ry) => {
    for (;;) {
      const x = between(-1, 1), y = between(-1, 1);
      if (x * x + y * y <= 1) return [cx + x * rx, cy + y * ry];
    }
  };
  const scatter = (cx, cy, rx, ry, count, draw) =>
    Array.from({ length: count }, () => draw(...inside(cx, cy, rx, ry))).join("");
  const at = (x, y, angle, inner) => `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(angle)})">${inner}</g>`;

  // A smooth closed shape through points jittered around an ellipse (Catmull-Rom turned into Bézier curves).
  function blob(cx, cy, rx, ry, jitter = 0.12, count = 10) {
    const points = Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2, k = 1 + between(-jitter, jitter);
      return [cx + Math.cos(angle) * rx * k, cy + Math.sin(angle) * ry * k];
    });
    let d = `M${n(points[0][0])},${n(points[0][1])}`;
    for (let i = 0; i < count; i++) {
      const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((k) => points[(i + k + count) % count]);
      d += `C${n(p1[0] + (p2[0] - p0[0]) / 6)},${n(p1[1] + (p2[1] - p0[1]) / 6)} `
        + `${n(p2[0] - (p3[0] - p1[0]) / 6)},${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])},${n(p2[1])}`;
    }
    return `${d}Z`;
  }
  const shadow = (d, { dx = 4, dy = 9, opacity = 0.2, blur = "soft" } = {}) =>
    `<path d="${d}" fill="#4b2e14" opacity="${opacity}" filter="url(#${blur})" transform="translate(${dx} ${dy})"/>`;

  const box = () => {
    const outer = "M132,205H668A42,42 0 0 1 710,247V553A42,42 0 0 1 668,595H132A42,42 0 0 1 90,553V247A42,42 0 0 1 132,205Z";
    return shadow(outer, { dy: 16, opacity: 0.26 })
      + `<path d="${outer}" fill="#c4975f"/>`
      + `<rect x="104" y="219" width="592" height="362" rx="31" fill="url(#kraft)"/>`
      + `<rect x="104" y="219" width="592" height="362" rx="31" fill="none" stroke="#9c6f3f" stroke-opacity=".3" stroke-width="7"/>`;
  };
  const cup = () => `<circle cx="404" cy="414" r="236" fill="#4b2e14" opacity=".24" filter="url(#soft)"/>`
    + `<circle cx="400" cy="400" r="236" fill="#c4975f"/><circle cx="400" cy="400" r="219" fill="url(#kraft)"/>`
    + `<circle cx="400" cy="400" r="219" fill="none" stroke="#9c6f3f" stroke-opacity=".3" stroke-width="7"/>`;

  // Jasmine rice cooked with riceberry (LL-S01): white grains with the purple of the riceberry.
  function rice(cx, cy, rx, ry, { fried = false } = {}) {
    const outline = blob(cx, cy, rx, ry, 0.05, 16);
    const grains = fried
      ? ["#edcb8d", "#f2d9a4", "#e1b36d", "#d6a25c", "#70394f"]
      : ["#fcf9f3", "#fcf9f3", "#fcf9f3", "#fcf9f3", "#fcf9f3", "#f1e8ec", "#f1e8ec", "#7c4568", "#5c2f4f"];
    return shadow(outline) + `<path d="${outline}" fill="${fried ? "#c7945a" : "#e5d4de"}"/>`
      + scatter(cx, cy, rx * 0.93, ry * 0.93, Math.round((Math.PI * rx * ry) / 50), (x, y) =>
        `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(between(6, 8))}" ry="${n(between(2.8, 3.6))}" `
        + `transform="rotate(${Math.round(between(0, 180))} ${n(x)} ${n(y)})" fill="${pick(grains)}"/>`)
      + `<path d="${outline}" fill="url(#volume)"/>`;
  }

  function friedEgg(cx, cy, r) {
    const white = blob(cx, cy, r, r * 0.88, 0.16, 11);
    const yx = cx + between(-0.12, 0.12) * r, yy = cy + between(-0.14, 0.06) * r, yr = r * 0.33;
    return shadow(white, { opacity: 0.16 })
      + `<path d="${white}" fill="#fffdf7" stroke="#e6bd78" stroke-width="8" stroke-opacity=".55" stroke-linejoin="round"/>`
      + `<path d="${white}" fill="none" stroke="#c4873f" stroke-width="2.5" stroke-opacity=".45" stroke-dasharray="11 15"/>`
      + `<circle cx="${n(yx + 2)}" cy="${n(yy + 5)}" r="${n(yr * 1.06)}" fill="#b86d0e" opacity=".22" filter="url(#soft2)"/>`
      + `<circle cx="${n(yx)}" cy="${n(yy)}" r="${n(yr)}" fill="url(#yolk)"/>`
      + at(yx - yr * 0.32, yy - yr * 0.36, -32, `<ellipse rx="${n(yr * 0.3)}" ry="${n(yr * 0.16)}" fill="#fff" opacity=".75"/>`);
  }

  const boiledEgg = (x, y, width, angle = 0) => at(x, y, angle,
    `<ellipse cx="3" cy="7" rx="${width}" ry="${n(width * 0.74)}" fill="#4b2e14" opacity=".2" filter="url(#soft2)"/>`
    + `<ellipse rx="${width}" ry="${n(width * 0.74)}" fill="#fffdf8" stroke="#e3d9c4" stroke-width="2"/>`
    + `<circle cx="${n(width * 0.06)}" r="${n(width * 0.46)}" fill="url(#boiled)"/>`);

  // Holy basil, wilted by the wok.
  const basil = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const length = between(13, 20), width = length * between(0.42, 0.52);
    return at(x, y, between(0, 360),
      `<path d="M0,${n(-length)}C${n(width)},${n(-length * 0.5)} ${n(width)},${n(length * 0.45)} 0,${n(length)}`
      + `C${n(-width)},${n(length * 0.45)} ${n(-width)},${n(-length * 0.5)} 0,${n(-length)}Z" fill="${pick(["#2f6a32", "#3a7a37", "#285a2b", "#47883f"])}"/>`
      + `<path d="M0,${n(-length * 0.8)}V${n(length * 0.85)}" stroke="#80b96d" stroke-width="1.4" opacity=".7"/>`);
  });

  const chilies = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const r = between(5, 7.5), green = rand() < 0.25;
    return `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${green ? "#4f9437" : "#d6362a"}"/>`
      + `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r * 0.55)}" fill="${green ? "#b5d98c" : "#f6a08a"}"/>`
      + `<circle cx="${n(x + r * 0.15)}" cy="${n(y - r * 0.1)}" r="1.3" fill="#fbecc0"/>`;
  });

  // Minced meat stir-fried in sauce: crumbs over a pile, with a little gloss.
  function mince(cx, cy, rx, ry, colors, count) {
    const pile = blob(cx, cy, rx * 0.86, ry * 0.86, 0.18, 12);
    return shadow(pile, { opacity: 0.18 }) + `<path d="${pile}" fill="${colors[0]}"/>`
      + scatter(cx, cy, rx, ry, Math.round(count * 1.5), (x, y) => {
        const size = between(4.5, 11);
        return `<path d="${blob(x, y, size, size * between(0.65, 1), 0.3, 6)}" fill="${pick(colors)}"/>`;
      })
      + scatter(cx, cy, rx * 0.85, ry * 0.85, Math.round(count / 8), (x, y) =>
        `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(between(2, 4))}" ry="${n(between(1, 2))}" fill="#fff" opacity=".35"/>`);
  }

  // Bite-size pieces of meat (curry stir-fry, garlic pork, chicken in fried rice).
  const sauce = (cx, cy, rx, ry, color) => {
    const d = blob(cx, cy, rx, ry, 0.16, 12);
    return shadow(d, { opacity: 0.14 }) + `<path d="${d}" fill="${color}" opacity=".8"/>`;
  };
  const chunks = (cx, cy, rx, ry, colors, count, [min, max] = [13, 21]) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const size = between(min, max), d = blob(x, y, size, size * between(0.6, 0.9), 0.22, 7);
    return shadow(d, { dx: 2, dy: 4, opacity: 0.2, blur: "soft2" })
      + `<path d="${d}" fill="${pick(colors)}" stroke="${colors.at(-1)}" stroke-width="1.5" stroke-opacity=".55"/>`
      + at(x - size * 0.25, y - size * 0.25, -25,
        `<ellipse rx="${n(size * 0.28)}" ry="${n(size * 0.12)}" fill="#fff" opacity=".28"/>`);
  });

  const beans = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const length = between(30, 44), half = length / 2;
    return at(x, y, between(0, 180),
      `<rect x="${n(-half + 1)}" y="-2" width="${n(length)}" height="12" rx="6" fill="#2d4a1c" opacity=".2"/>`
      + `<rect x="${n(-half)}" y="-6" width="${n(length)}" height="12" rx="6" fill="#5b9a3a"/>`
      + `<rect x="${n(-half + 5)}" y="-3.5" width="${n(length - 10)}" height="3" rx="1.5" fill="#97c96f" opacity=".85"/>`
      + `<circle cx="${n(-half + 3.5)}" r="2.6" fill="#a7d47f"/>`);
  });

  // Grilled breast or pork neck, sliced and fanned out, with grill marks.
  function slices(cx, cy, count, width, height, angle, colors = ["#cf9150", "#c38446"]) {
    const step = width * 0.72, start = -((count - 1) * step) / 2;
    return at(cx, cy, angle, Array.from({ length: count }, (_, i) => {
      const h = height * between(0.92, 1.05), x = -width / 2, y = -h / 2, rx = n(width * 0.32);
      return at(start + i * step, 0, between(-4, 4),
        `<rect x="${n(x + 3)}" y="${n(y + 8)}" width="${n(width)}" height="${n(h)}" rx="${rx}" fill="#4b2e14" opacity=".22" filter="url(#soft2)"/>`
        + `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(h)}" rx="${rx}" fill="${colors[i % colors.length]}" stroke="#8a5329" stroke-width="2.5"/>`
        + `<rect x="${n(x + 6)}" y="${n(y + 6)}" width="${n(width - 12)}" height="${n(h - 12)}" rx="${n(width * 0.25)}" fill="#ecbd82" opacity=".5"/>`
        + [-0.3, 0, 0.3].map((k) =>
          `<path d="M${n(-width * 0.3)},${n(h * k + width * 0.18)}L${n(width * 0.3)},${n(h * k - width * 0.18)}" stroke="#55300f" stroke-width="6" stroke-linecap="round" opacity=".8"/>`).join(""));
    }).join(""));
  }

  // Tamarind jaew (LL-S04) in its cup: chili flakes, toasted rice and shallot.
  const jaew = (cx, cy, r) =>
    `<circle cx="${n(cx + 4)}" cy="${n(cy + 9)}" r="${n(r)}" fill="#4b2e14" opacity=".24" filter="url(#soft)"/>`
    + `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="#fbfaf6" stroke="#ddd6c6" stroke-width="3"/>`
    + `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r * 0.8)}" fill="url(#jaew)"/>`
    + specks(cx, cy, r * 0.66, r * 0.66, 30, ["#dc4a2c", "#e3653c", "#d9b277", "#c99a5c", "#d9a8c4"], [1.6, 3.2])
    + at(cx - r * 0.3, cy - r * 0.36, -30, `<ellipse rx="${n(r * 0.27)}" ry="${n(r * 0.09)}" fill="#fff" opacity=".3"/>`);

  const cucumbers = (cx, cy, count, r, angle) => {
    const step = r * 1.15, start = -((count - 1) * step) / 2;
    return at(cx, cy, angle, Array.from({ length: count }, (_, i) => {
      const x = start + i * step;
      return `<circle cx="${n(x + 2)}" cy="6" r="${n(r)}" fill="#2d4a1c" opacity=".2" filter="url(#soft2)"/>`
        + `<circle cx="${n(x)}" r="${n(r)}" fill="#3e7c34"/><circle cx="${n(x)}" r="${n(r * 0.87)}" fill="#e3f2cf"/>`
        + `<circle cx="${n(x)}" r="${n(r * 0.5)}" fill="#cbe3a6"/>`
        + [0, 1, 2, 3, 4, 5].map((k) => {
          const a = (k / 6) * Math.PI * 2 + 0.3;
          return at(x + Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3, (a * 180) / Math.PI,
            `<ellipse rx="${n(r * 0.1)}" ry="${n(r * 0.055)}" fill="#f5fbec"/>`);
        }).join("");
    }).join(""));
  };

  const strands = (cx, cy, rx, ry, count, colors, [min, max], [thin, thick]) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const length = between(min, max), a = between(0, Math.PI), bend = between(-8, 8);
    const dx = (Math.cos(a) * length) / 2, dy = (Math.sin(a) * length) / 2;
    return `<path d="M${n(x - dx)},${n(y - dy)}Q${n(x + bend)},${n(y - bend)} ${n(x + dx)},${n(y + dy)}" `
      + `stroke="${pick(colors)}" stroke-width="${n(between(thin, thick))}" stroke-linecap="round" fill="none"/>`;
  });

  // Shredded fresh cabbage with carrot (the salad, LL-M11).
  const cabbageBed = (cx, cy, rx, ry) => {
    const bed = blob(cx, cy, rx, ry, 0.06, 14);
    return shadow(bed, { opacity: 0.14 }) + `<path d="${bed}" fill="#d3e5a8"/>`
      + strands(cx, cy, rx * 0.95, ry * 0.92, Math.round((rx * ry) / 95), ["#e6f1cb", "#d2e6a4", "#eff6dc", "#c3db8f"], [28, 58], [4, 7])
      + strands(cx, cy, rx * 0.85, ry * 0.8, Math.round((rx * ry) / 900), ["#ef8a2a", "#f39a3c", "#e67d1f"], [20, 38], [3, 4.2]);
  };

  // Stir-fried or blanched cabbage leaves.
  const cabbage = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const size = between(12, 20);
    return `<path d="${blob(x, y, size, size * between(0.55, 0.85), 0.25, 7)}" fill="${pick(["#d4e6a6", "#c4dc8f", "#e2eec4", "#cfe29c"])}" stroke="#a9c871" stroke-width="1.2"/>`
      + `<path d="M${n(x - size * 0.6)},${n(y)}Q${n(x)},${n(y - size * 0.25)} ${n(x + size * 0.6)},${n(y + size * 0.1)}" stroke="#f3f8e4" stroke-width="2.4" fill="none" opacity=".9"/>`;
  });

  const carrots = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const r = between(7, 10);
    return `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="#ea7f25"/><circle cx="${n(x)}" cy="${n(y)}" r="${n(r * 0.62)}" fill="#f5a458"/>`
      + `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r * 0.2)}" fill="#f9c58f"/>`;
  });

  const cubes = (cx, cy, rx, ry, count, colors, [min, max] = [6, 9]) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const size = between(min, max);
    return at(x, y, between(0, 90), `<rect x="${n(-size / 2)}" y="${n(-size / 2)}" width="${n(size)}" height="${n(size)}" rx="1.5" fill="${pick(colors)}"/>`);
  });

  // Spring onion, sliced into rings.
  const rings = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) =>
    `<circle cx="${n(x)}" cy="${n(y)}" r="${n(between(3.5, 5))}" fill="#e1f1cc" stroke="${pick(["#5ea145", "#4d9138"])}" stroke-width="2.4"/>`);

  // Coriander leaves.
  const herbs = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const color = pick(["#4f9a3e", "#3f8a35", "#5aa646"]), r = between(2.6, 3.6);
    return at(x, y, between(0, 360), [[0, -r], [-r * 0.9, r * 0.6], [r * 0.9, r * 0.6]]
      .map(([dx, dy]) => `<circle cx="${n(dx)}" cy="${n(dy)}" r="${n(r)}" fill="${color}"/>`).join(""));
  });

  const shallots = (cx, cy, rx, ry, count) => scatter(cx, cy, rx, ry, count, (x, y) => {
    const r = between(6, 9);
    return at(x, y, between(0, 360), `<path d="M${n(-r)},0A${n(r)},${n(r)} 0 0 1 ${n(r)},0" stroke="#c785ad" stroke-width="2.6" fill="none"/>`
      + `<path d="M${n(-r * 0.6)},0A${n(r * 0.6)},${n(r * 0.6)} 0 0 1 ${n(r * 0.6)},0" stroke="#ecc9de" stroke-width="2" fill="none"/>`);
  });

  function specks(cx, cy, rx, ry, count, colors, [min, max]) {
    return scatter(cx, cy, rx, ry, count, (x, y) => {
      const size = between(min, max);
      return `<path d="${blob(x, y, size, size * between(0.6, 1), 0.3, 5)}" fill="${pick(colors)}"/>`;
    });
  }

  // Shelled white shrimp curled into a C, with the tail on.
  function shrimp(x, y, size, angle) {
    const segments = 7, from = 0.95, sweep = 1.25;
    const point = (t, grow = 0) => {
      const a = Math.PI * (from + t * sweep + grow);
      return [Math.cos(a) * size, Math.sin(a) * size, a];
    };
    let body = "";
    for (let i = segments - 1; i >= 0; i--) {
      const t = i / (segments - 1), [px, py] = point(t), r = size * (0.62 - t * 0.34);
      body += `<circle cx="${n(px)}" cy="${n(py)}" r="${n(r)}" fill="${i % 2 ? "#f5a47e" : "#f08e66"}" stroke="#de6c45" stroke-width="1.6"/>`;
    }
    const [tx, ty, ta] = point(1.08);
    const tail = at(tx, ty, (ta * 180) / Math.PI,
      `<path d="M0,0L${n(-size * 0.18)},${n(size * 0.42)}L0,${n(size * 0.3)}L${n(size * 0.18)},${n(size * 0.42)}Z" fill="#e2593a"/>`);
    const [bx, by] = point(0), [ex, ey] = point(0.75);
    const back = `<path d="M${n(bx * 1.22)},${n(by * 1.22)}A${n(size * 1.22)},${n(size * 1.22)} 0 0 1 ${n(ex * 1.22)},${n(ey * 1.22)}" `
      + `stroke="#fcd5bf" stroke-width="${n(size * 0.12)}" stroke-linecap="round" fill="none" opacity=".75"/>`;
    return at(x, y, angle, `<g transform="translate(3 6)" opacity=".2" filter="url(#soft2)"><circle r="${n(size * 1.1)}" fill="#4b2e14"/></g>`
      + tail + body + back);
  }

  // A quarter of a fresh cabbage (eaten with larb).
  const cabbageWedge = (x, y, r, angle) => at(x, y, angle,
    `<path d="M0,0L${r},0A${r},${r} 0 0 1 ${n(r * Math.cos(1.75))},${n(r * Math.sin(1.75))}Z" fill="#4b2e14" opacity=".2" filter="url(#soft2)" transform="translate(3 7)"/>`
    + `<path d="M0,0L${r},0A${r},${r} 0 0 1 ${n(r * Math.cos(1.75))},${n(r * Math.sin(1.75))}Z" fill="#e3eec6" stroke="#9cc169" stroke-width="5" stroke-linejoin="round"/>`
    + [0.82, 0.64, 0.46, 0.3].map((k) =>
      `<path d="M${n(r * k)},0A${n(r * k)},${n(r * k)} 0 0 1 ${n(r * k * Math.cos(1.75))},${n(r * k * Math.sin(1.75))}" stroke="#b9d58b" stroke-width="2.6" fill="none"/>`).join("")
    + `<path d="M0,0L${n(r * 0.42)},${n(r * 0.1)}L${n(r * 0.1)},${n(r * 0.42)}Z" fill="#f5f8e6"/>`);

  // ผักข้างกล่อง (LL-S07): cabbage, carrot and long bean.
  const sideVeg = (cx, cy, rx, ry) => cabbage(cx, cy, rx, ry, Math.round((rx * ry) / 260))
    + beans(cx, cy, rx * 0.85, ry * 0.8, Math.max(3, Math.round((rx * ry) / 900)))
    + carrots(cx, cy, rx * 0.85, ry * 0.8, Math.max(3, Math.round((rx * ry) / 800)));

  return {
    between, box, cup, rice, sauce, friedEgg, boiledEgg, basil, chilies, mince, chunks, beans, slices, jaew, cucumbers, strands,
    cabbageBed, cabbage, carrots, cubes, rings, herbs, shallots, specks, shrimp, cabbageWedge, sideVeg,
  };
}

const CHICKEN_MINCE = ["#a46e45", "#8c5a37", "#b98456", "#7a4b2d", "#c69564"];
const PORK_MINCE = ["#9a5f3e", "#84502f", "#ad7150", "#6f4026", "#b98060"];
const CHICKEN_CURRY = ["#c75b30", "#b44a28", "#d46c3c", "#9c3a1f"];
const PORK_CURRY = ["#ad4b2a", "#963b20", "#bd5c35", "#7f2f18"];
const GARLIC_PORK = ["#93583a", "#7c472b", "#a56a44", "#653720"];
const CHICKEN_PIECES = ["#e4b680", "#d6a167", "#ecc895", "#b98049"];
const EGG_BITS = ["#f6d35a", "#f9e08c", "#f3c53f"];
const GARLIC = ["#e6b85a", "#d89e3c", "#f0cc7a"];

// What each drawing shows comes from the dish's recipe in lib/starter-menu.ts.
const DRAWINGS = {
  // อกไก่สับ กะเพรา พริก กระเทียม ไข่ดาว ข้าว ผักข้างกล่อง
  "kaprao-chicken": (p) => p.box() + p.rice(232, 400, 112, 158) + p.mince(512, 372, 140, 112, CHICKEN_MINCE, 190)
    + p.sideVeg(598, 515, 82, 46) + p.basil(512, 366, 120, 92, 16) + p.chilies(512, 372, 115, 88, 10)
    + p.specks(512, 372, 110, 85, 14, ["#f1e2c0", "#e9d3a6"], [2, 3.5]) + p.friedEgg(298, 318, 80),
  // อกไก่หมัก พริกแกง ถั่วฝักยาว ข้าว
  "curry-chicken": (p) => p.box() + p.rice(232, 400, 112, 158) + p.sauce(512, 400, 150, 140, "#c9653a")
    + p.beans(512, 404, 140, 132, 14) + p.chunks(512, 400, 138, 128, CHICKEN_CURRY, 52, [14, 22]) + p.beans(512, 404, 132, 124, 14)
    + p.specks(512, 400, 140, 130, 40, ["#e2683a", "#b9411f"], [1.8, 3.4]),
  // อกไก่ย่าง น้ำจิ้มแจ่ว แตงกวา ข้าว ผักข้างกล่อง
  "grilled-chicken": (p) => p.box() + p.rice(226, 400, 108, 156) + p.sideVeg(470, 512, 92, 46)
    + p.slices(462, 350, 5, 52, 146, -8) + p.cucumbers(626, 482, 3, 24, -70) + p.jaew(626, 304, 50),
  // ข้าวผัดไข่ อกไก่ หอมใหญ่ แครอท ต้นหอม แตงกวา
  "fried-rice-chicken": (p) => p.box() + p.rice(372, 400, 236, 160, { fried: true })
    + p.specks(372, 400, 210, 140, 40, ["#f2e6c8", "#efe2bd"], [3, 5]) + p.cubes(372, 400, 210, 140, 34, ["#ee8730", "#f39a43"])
    + p.specks(372, 400, 205, 135, 30, EGG_BITS, [5, 9]) + p.chunks(372, 400, 200, 130, CHICKEN_PIECES, 26, [9, 14])
    + p.rings(372, 400, 210, 140, 26) + p.cucumbers(640, 400, 3, 26, 90),
  // สันคอหมูหมัก พริกแกง ถั่วฝักยาว ข้าว
  "curry-pork": (p) => p.box() + p.rice(232, 400, 112, 158) + p.sauce(512, 400, 150, 140, "#b5532f")
    + p.beans(512, 404, 140, 132, 14) + p.chunks(512, 400, 138, 128, PORK_CURRY, 44, [16, 24]) + p.beans(512, 404, 132, 124, 14)
    + p.specks(512, 400, 140, 130, 40, ["#d35a32", "#a43a1c"], [1.8, 3.4]),
  // สันคอหมูผัดสามเกลอ กระเทียมเจียว พริกไทย ไข่ดาว แตงกวา ข้าว ผักข้างกล่อง
  "garlic-pork": (p) => p.box() + p.rice(226, 400, 108, 156) + p.sideVeg(500, 520, 86, 40)
    + p.chunks(500, 372, 130, 104, GARLIC_PORK, 58, [14, 21]) + p.specks(500, 372, 125, 100, 70, GARLIC, [2.5, 5])
    + p.specks(500, 372, 125, 100, 50, ["#2b2622", "#3d332b"], [1, 1.8]) + p.cucumbers(642, 470, 3, 22, -75)
    + p.friedEgg(292, 316, 76),
  // ลาบหมูสับ แจ่วมะขาม หอมแดง ต้นหอม ผักชี ข้าวคั่ว พริกป่น ไข่ต้ม กะหล่ำสด แตงกวา ข้าว
  "larb-pork": (p) => p.box() + p.rice(222, 400, 104, 156) + p.mince(456, 372, 118, 112, PORK_MINCE, 170)
    + p.shallots(456, 372, 100, 95, 10) + p.rings(456, 372, 105, 100, 14) + p.herbs(456, 372, 105, 100, 14)
    + p.specks(456, 372, 105, 100, 40, ["#d6ad6e", "#c79a5a"], [1.5, 2.8]) + p.specks(456, 372, 105, 100, 24, ["#c8361f"], [1.2, 2.2])
    + p.cabbageWedge(600, 266, 96, 32) + p.cucumbers(642, 470, 2, 24, 90)
    + p.boiledEgg(498, 524, 32, -12) + p.boiledEgg(568, 532, 32, 18),
  // กุ้ง กะเพรา พริก กระเทียม ไข่ดาว ข้าว ผักข้างกล่อง
  "kaprao-shrimp": (p) => p.box() + p.rice(232, 400, 112, 158) + p.sideVeg(600, 516, 82, 46)
    + [[452, 320, 26, 20], [552, 300, 25, 150], [600, 400, 27, 80], [500, 420, 26, 210], [418, 452, 24, -40]]
      .map(([x, y, size, angle]) => p.shrimp(x, y, size, angle)).join("")
    + p.basil(512, 380, 130, 100, 18) + p.chilies(512, 380, 125, 95, 12) + p.friedEgg(298, 318, 80),
  // กะหล่ำซอย แครอท แตงกวา หอมแดง ผักชี ไข่ต้ม อกไก่ย่าง น้ำจิ้มแจ่ว (ไม่มีข้าว)
  "chicken-salad": (p) => p.box() + p.cabbageBed(400, 400, 282, 166)
    + p.cucumbers(232, 486, 3, 25, -12) + p.boiledEgg(226, 300, 36, -18) + p.boiledEgg(300, 286, 36, 12)
    + p.slices(430, 404, 5, 52, 144, 6) + p.shallots(400, 400, 250, 150, 10) + p.herbs(400, 400, 260, 150, 18)
    + p.jaew(610, 312, 50),
  // กะหล่ำ ถั่วฝักยาว แครอท หอมใหญ่ ผัดไฟแรง ไข่ดาว ข้าว
  "veg-stir-fry": (p) => p.box() + p.rice(232, 400, 112, 158)
    + p.cabbage(512, 404, 140, 132, 60) + p.strands(512, 404, 130, 120, 16, ["#f1e7cb", "#ece0bc"], [14, 22], [3.5, 5])
    + p.beans(512, 404, 130, 122, 14) + p.carrots(512, 404, 130, 122, 18) + p.friedEgg(298, 318, 80),
  // ของเพิ่ม: ไข่ 1 ฟอง จะเอาไข่ดาวหรือไข่ต้มก็ได้
  "add-egg": (p) => p.cup() + p.friedEgg(338, 384, 104) + p.boiledEgg(512, 470, 46, -16) + p.boiledEgg(500, 330, 46, 22),
  // ของเพิ่ม: ข้าวหอมมะลิผสมไรซ์เบอร์รี่
  "add-rice": (p) => p.cup() + p.rice(400, 400, 186, 176),
  // ของเพิ่ม: อกไก่หมักย่าง
  "add-chicken": (p) => p.cup() + p.slices(400, 400, 5, 76, 230, -10),
};

const drawn = menu.filter((dish) => dish.illustration);
const missing = drawn.filter((dish) => !DRAWINGS[dish.id]);
if (missing.length) {
  throw new Error(`ยังไม่มีภาพวาดของ ${missing.map((dish) => dish.id).join(", ")}: เพิ่มใน DRAWINGS หรือใส่รูปจริงแล้วเอา illustration ออก`);
}
for (const dish of drawn) {
  const body = DRAWINGS[dish.id](painter(seeded(dish.id)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${DEFS}`
    + `<rect width="${SIZE}" height="${SIZE}" fill="${BACKGROUND[dish.category]}"/><rect width="${SIZE}" height="${SIZE}" fill="url(#light)"/>`
    + `<g transform="translate(400 400) scale(1.16) translate(-400 -400)">${body}</g></svg>`;
  const file = join(root, "public/lablarr/shop", `${dish.id}.webp`);
  const { size } = await sharp(Buffer.from(svg)).webp({ quality: 84 }).toFile(file);
  console.log(`${dish.id}.webp ${Math.round(size / 1000)} KB`);
}
