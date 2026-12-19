// Draws the LINE rich menu pictures and converts the shop photos to JPEG
// (LINE does not show WebP). Run `npm run line:images` after changing the tabs
// or tiles in lib/line-oa.ts, the menu, or a photo in public/lablarr/shop.
// Needs Google Chrome; set CHROME_PATH when it is not in the usual place.
// sharp comes with Next.js.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { boxes } from "../app/shop/catalog.ts";
import { RICH_MENU_SIZE, richMenuBounds, richMenuTiles, tabs } from "../lib/line-oa.ts";
import { lineShop } from "../lib/line-shop-info.ts";
import { FREE_DELIVERY_BOXES } from "../lib/shop-cart.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "public/lablarr/line");
const chrome = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find((path) => path && existsSync(path));
if (!chrome) throw new Error("ไม่พบ Google Chrome ให้ตั้งค่า CHROME_PATH");

async function icon(name) {
  const file = join(root, "node_modules/lucide-react/dist/esm/icons", `${name}.js`);
  const { __iconNode } = await import(pathToFileURL(file).href);
  const shapes = __iconNode.map(([tag, attributes]) =>
    `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${value}"`).join(" ")}/>`).join("");
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
}

const box = ({ x, y, width, height }) => `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;

async function page(id) {
  const bounds = richMenuBounds();
  const photo = readFileSync(join(root, "public/lablarr/clean-food-hero.webp")).toString("base64");
  const tiles = await Promise.all(richMenuTiles({ shop: lineShop, siteUrl: "https://example.com", freeDeliveryBoxes: FREE_DELIVERY_BOXES })[id]
    .map(async (tile, index) => `
      <div class="${index ? `small row${index > 2 ? 2 : 1}` : `big ${id}`}" style="${box(bounds.tiles[index])}">
        ${index === 0 && id === "order" ? "" : await icon(tile.icon)}
        <div><b>${tile.title}</b>${tile.subtitle ? `<span>${tile.subtitle}</span>` : ""}</div>
      </div>`));
  return `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0}
    body{width:${RICH_MENU_SIZE.width}px;height:${RICH_MENU_SIZE.height}px;position:relative;overflow:hidden;background:#f6f7ee;
      color:#174b35;font-family:"Noto Sans Thai","Leelawadee UI",Tahoma,sans-serif}
    body>div{position:absolute;display:flex;align-items:center;justify-content:center}
    b{display:block;font-weight:700;line-height:1.35}
    .tab{background:#174b35;color:#dfe8d6;font-size:104px;font-weight:700}
    .tab.on{background:#f6f7ee;color:#174b35}
    .small{flex-direction:column;gap:26px;border-left:4px solid #d5dcc6;font-size:112px;text-align:center}
    .row2{border-top:4px solid #d5dcc6}
    .small svg{width:220px;height:220px;color:#2f7a4f}
    .big{flex-direction:column;align-items:flex-start!important;justify-content:flex-end!important;gap:40px;padding:80px;
      background:#dfe9cd;font-size:156px}
    .big svg{width:440px;height:440px;margin:auto;stroke-width:1.2}
    .big span{display:block;font-size:88px;margin-top:8px}
    .big.order{color:#fff;background:linear-gradient(#0d2b1d00 45%,#0d2b1de6 78%),
      url(data:image/webp;base64,${photo}) 64% 40%/auto 112%}
  </style>${tabs.map((tab, index) =>
    `<div class="tab ${tab.id === id ? "on" : ""}" style="${box(bounds.tabs[index])}">${tab.label}</div>`).join("")}${tiles.join("")}`;
}

mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "line-menu-"));
try {
  for (const { id } of tabs) {
    const html = join(work, `${id}.html`);
    const png = join(work, `${id}.png`);
    writeFileSync(html, await page(id));
    execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
      `--user-data-dir=${join(work, "profile")}`, `--window-size=${RICH_MENU_SIZE.width},${RICH_MENU_SIZE.height}`,
      `--screenshot=${png}`, pathToFileURL(html).href], { stdio: "ignore", timeout: 60_000 });
    const file = join(out, `menu-${id}.jpg`);
    await sharp(png).jpeg({ quality: 84, chromaSubsampling: "4:4:4" }).toFile(file);
    const size = statSync(file).size;
    if (size > 1_000_000) throw new Error(`${file} ใหญ่เกิน 1 MB ที่ LINE รับได้`);
    console.log(`menu-${id}.jpg ${Math.round(size / 1000)} KB`);
  }
  // LINE shows boxes only; extras are added on the website.
  for (const { id } of boxes) {
    await sharp(join(root, `public/lablarr/shop/${id}.webp`)).resize(800, 600, { fit: "cover" })
      .jpeg({ quality: 80 }).toFile(join(out, `${id}.jpg`));
    console.log(`${id}.jpg`);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
