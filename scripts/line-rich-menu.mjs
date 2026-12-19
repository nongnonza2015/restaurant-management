// Puts the tap menu on the LINE Official Account.
//   npm run line:menu                 show what would be sent, contacts nobody
//   npm run line:menu -- --publish    create the menus and show them to all friends
// Reads LINE_CHANNEL_ACCESS_TOKEN and SHOP_SITE_URL from .env.local.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readSiteUrl, richMenu, tabAlias, tabs } from "../lib/line-oa.ts";
import { lineShop } from "../lib/line-shop-info.ts";

const API = "https://api.line.me/v2/bot";
const DATA_API = "https://api-data.line.me/v2/bot";

export async function publish({ token, siteUrl, request = fetch, log = console.log }) {
  async function call(method, url, body) {
    const image = Buffer.isBuffer(body);
    const response = await request(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": image ? "image/jpeg" : "application/json" } : {}),
      },
      body: body && !image ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`LINE ตอบ ${response.status} ที่ ${method} ${new URL(url).pathname}: ${await response.text()}`);
    return response.json();
  }

  const menus = tabs.map(({ id }) => ({
    id,
    body: richMenu(id, { shop: lineShop, siteUrl }),
    image: readFileSync(new URL(`../public/lablarr/line/menu-${id}.jpg`, import.meta.url)),
  }));
  for (const { body } of menus) await call("POST", `${API}/richmenu/validate`, body);

  const before = (await call("GET", `${API}/richmenu/list`)).richmenus;
  const aliases = new Set((await call("GET", `${API}/richmenu/alias/list`)).aliases.map((item) => item.richMenuAliasId));
  const created = [];
  try {
    for (const { id, body, image } of menus) {
      const { richMenuId } = await call("POST", `${API}/richmenu`, body);
      created.push({ id, richMenuId });
      await call("POST", `${DATA_API}/richmenu/${richMenuId}/content`, image);
      log(`สร้างเมนู ${id} แล้ว`);
    }
  } catch (error) {
    // Nothing points at these yet, so customers still see the previous menu.
    for (const { richMenuId } of created) await call("DELETE", `${API}/richmenu/${richMenuId}`).catch(() => {});
    throw error;
  }

  for (const { id, richMenuId } of created) {
    const alias = tabAlias(id);
    if (aliases.has(alias)) await call("POST", `${API}/richmenu/alias/${alias}`, { richMenuId });
    else await call("POST", `${API}/richmenu/alias`, { richMenuAliasId: alias, richMenuId });
  }
  await call("POST", `${API}/user/all/richmenu/${created[0].richMenuId}`);
  log("ตั้งเป็นเมนูหลักของทุกคนแล้ว");

  // Remove only earlier menus made by this script.
  const ours = new Set(tabs.map(({ id }) => tabAlias(id)));
  for (const old of before) {
    if (ours.has(old.name)) await call("DELETE", `${API}/richmenu/${old.richMenuId}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const siteUrl = readSiteUrl(process.env.SHOP_SITE_URL);
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (!process.argv.includes("--publish")) {
    for (const { id, label } of tabs) {
      console.log(`\n[${label}]`);
      for (const { action } of richMenu(id, { shop: lineShop, siteUrl: siteUrl ?? "https://example.com" }).areas) {
        console.log(`  ${action.label} -> ${action.uri ?? (action.richMenuAliasId ? "เปลี่ยนแท็บ" : "บอตตอบในแชท")}`);
      }
    }
    console.log("\nยังไม่ได้ส่งอะไรไป LINE ถ้าพร้อมแล้วให้รัน npm run line:menu -- --publish");
  } else if (!siteUrl || !token) {
    console.error("ต้องตั้ง SHOP_SITE_URL (https) และ LINE_CHANNEL_ACCESS_TOKEN ใน .env.local ก่อน");
    process.exitCode = 1;
  } else {
    await publish({ token, siteUrl });
    console.log("เสร็จแล้ว ปิดและเปิดแชทใหม่ในมือถือเพื่อดูเมนู");
  }
}
