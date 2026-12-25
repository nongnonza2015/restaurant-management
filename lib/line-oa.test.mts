import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { boxes, categorySlugs, menu as shopMenu, menuConfirmed, zones } from "../app/shop/catalog.ts";
import { CONCEPT, OCCASIONS, SETS } from "../app/shop/sets.ts";
import { publish } from "../scripts/line-rich-menu.mjs";
import {
  formatOrderRequest, isValidSignature, type LineContext, readSiteUrl, replyFor, richMenu, RICH_MENU_SIZE, richMenuTiles, tabs,
} from "./line-oa.ts";
import { lineShop } from "./line-shop-info.ts";
import { DELIVERY_FEE, FREE_DELIVERY_BOXES, formatOrder, summarize } from "./shop-cart.ts";

const siteUrl = "https://shop.example";
const menu = [
  { id: "chicken", name: "ข้าวไก่ย่าง", price: 89, category: "ไก่", description: "ข้าวกล้อง" },
  { id: "pork", name: "ข้าวหมูย่าง", price: 1095, category: "หมู", description: "ผักสด" },
];
const sample: LineContext = { shop: lineShop, menu, menuConfirmed: false, zones: ["เกษตร", "พหลโยธิน"], deliveryFee: 40, siteUrl };
const open: LineContext = { ...sample, menuConfirmed: true };

const event = (extra: object) => ({ mode: "active", replyToken: "t", source: { type: "user", userId: "U" }, ...extra });
const say = (text: string, context = open) => replyFor(event({ type: "message", message: { type: "text", text } }), context);
const tap = (data: string, context = open) => replyFor(event({ type: "postback", postback: { data } }), context);
const dump = (value: unknown) => JSON.stringify(value);

// What the webhook passes (app/api/line/webhook/route.ts), with the sample flag set either way.
const live: LineContext = {
  shop: lineShop, menu: boxes, menuConfirmed, zones, deliveryFee: DELIVERY_FEE, freeDeliveryBoxes: FREE_DELIVERY_BOXES,
  categorySlugs, sets: SETS, occasions: OCCASIONS, concept: CONCEPT, siteUrl,
};
const liveOpen: LineContext = { ...live, menuConfirmed: true };
const liveSample: LineContext = { ...live, menuConfirmed: false };

type Action = { type: string; label?: string; data?: string; uri?: string; text?: string };
/** Every action in a reply: buttons in cards and quick replies. */
function actionsIn(value: unknown): Action[] {
  if (Array.isArray(value)) return value.flatMap(actionsIn);
  if (!value || typeof value !== "object") return [];
  const found = Object.entries(value).flatMap(([key, inner]) =>
    key === "action" && inner && typeof inner === "object" ? [inner as Action, ...actionsIn(inner)] : actionsIn(inner));
  return found;
}
function carousels(reply: ReturnType<typeof replyFor>) {
  return (reply?.messages ?? []).filter((message) => message.type === "flex") as unknown as
    { altText: string; contents: { contents: unknown[] }; quickReply?: unknown }[];
}

test("signature must be the HMAC of the exact body", () => {
  const sign = (body: string, secret = "s") => createHmac("sha256", secret).update(body).digest("base64");
  assert.equal(isValidSignature('{"a":"ไก่"}', "s", sign('{"a":"ไก่"}')), true);
  assert.equal(isValidSignature('{"a":"หมู"}', "s", sign('{"a":"ไก่"}')), false);
  assert.equal(isValidSignature("{}", "s", sign("{}", "other")), false);
  for (const bad of [null, "", "x", "%%%"]) assert.equal(isValidSignature("{}", "s", bad), false);
  assert.equal(isValidSignature("{}", "", sign("{}", "")), false);
});

test("website address must be https and loses its path", () => {
  assert.equal(readSiteUrl(" https://shop.example/shop/ "), "https://shop.example");
  for (const bad of [undefined, "", "shop.example", "http://shop.example"]) assert.equal(readSiteUrl(bad), null);
});

test("rich menus stay inside LINE's limits and cover the picture without overlap", () => {
  const { width, height } = RICH_MENU_SIZE;
  for (const { id } of tabs) {
    const { areas, chatBarText } = richMenu(id, { shop: lineShop, siteUrl });
    assert.ok(chatBarText.length <= 14);
    assert.equal(areas.filter(({ action }) => action.type === "richmenuswitch").length, tabs.length - 1);
    let covered = 0;
    for (const [index, { bounds: a, action }] of areas.entries()) {
      assert.ok(Object.values(a).every(Number.isInteger));
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= width && a.y + a.height <= height);
      assert.ok(String(action.label).length <= 20);
      covered += a.width * a.height;
      for (const { bounds: b } of areas.slice(index + 1)) {
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      }
    }
    // Everything except the tab already open.
    assert.ok(Math.abs(covered / (width * height) - (1 - 280 / height / 3)) < 0.001);
    const file = new URL(`../public/lablarr/line/menu-${id}.jpg`, import.meta.url);
    assert.ok(readFileSync(file).length <= 1_000_000);
  }
});

test("every in-chat button on the rich menu gets an answer", () => {
  for (const tile of Object.values(richMenuTiles({ shop: lineShop, siteUrl })).flat()) {
    if (tile.action.type === "postback") assert.ok(tap(String(tile.action.data)), tile.title);
    else if (tile.title === "โทรหาร้าน") assert.equal(tile.action.uri, `tel:${lineShop.phone?.replace(/[^\d+]/g, "")}`);
    else if (tile.title === "แผนที่ร้าน") assert.equal(tile.action.uri, lineShop.mapUrl);
    else assert.match(String(tile.action.uri), /^https:\/\/shop\.example\/shop/);
  }
});

test("asking for the map gives the address as well as the link", () => {
  const shop = { ...lineShop, address: "18/119 ซอยตัวอย่าง", mapUrl: "https://maps.example/a" };
  const reply = dump(tap("info=map", { ...open, shop }));
  assert.match(reply, /18\/119 ซอยตัวอย่าง/);
  assert.match(reply, /maps\.example\/a/);
});

test("the address and the opening hours link to the contact section of the website", () => {
  const shop = { ...lineShop, address: "18/119 ซอยตัวอย่าง", hours: "เปิดทุกวัน 10:00–20:00" };
  for (const topic of ["info=map", "info=hours"]) {
    const reply = tap(topic, { ...open, shop });
    assert.ok(actionsIn(reply).some((action) => action.uri === "https://shop.example/shop#contact"), topic);
  }
});

test("phone and map jump straight out once the shop fills them in", () => {
  const { contact } = richMenuTiles({ shop: { ...lineShop, phone: "081-234 5678", mapUrl: "https://maps.example/a" }, siteUrl });
  assert.equal(contact[1].action.uri, "tel:0812345678");
  assert.equal(contact[2].action.uri, "https://maps.example/a");
});

test("every box on the website has a JPEG for LINE, and LINE never offers extras on their own", () => {
  assert.ok(shopMenu.some((dish) => dish.extra));
  assert.ok(boxes.every((dish) => !dish.extra));
  for (const { id } of boxes) {
    assert.ok(existsSync(new URL(`../public/lablarr/line/${id}.jpg`, import.meta.url)), `${id}: run npm run line:images`);
  }
});

test("a category shows its own dishes, and an unknown one shows all", () => {
  const chicken = dump(tap("menu=ไก่"));
  assert.match(chicken, /ข้าวไก่ย่าง/);
  assert.doesNotMatch(chicken, /ข้าวหมูย่าง/);
  assert.match(chicken, /https:\/\/shop\.example\/lablarr\/line\/chicken\.jpg/);
  assert.match(dump(tap("menu=ปลา")), /ข้าวหมูย่าง/);
  assert.ok(tap("menu=all", { ...open, menu: [] }));
});

test("a long menu stays inside the limits for cards and quick replies", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...menu[0], id: `d${i}`, category: `หมวดที่ชื่อยาวมากมากมาก ${i}` }));
  const reply = tap("menu=all", { ...open, menu: many });
  assert.ok(reply!.messages.length <= 5);
  const pages = carousels(reply);
  assert.deepEqual(pages.map((page) => page.contents.contents.length), [10, 10, 10], "30 dishes, shared out evenly");
  const flex = reply!.messages.at(-1) as unknown as { quickReply: { items: { action: { label: string } }[] } };
  assert.ok(flex.quickReply.items.length <= 13);
  assert.ok(flex.quickReply.items.every(({ action }) => action.label.length <= 20));
  for (const page of pages) assert.ok(Buffer.byteLength(dump(page.contents)) < 50_000);
  const huge = tap("menu=all", { ...open, menu: Array.from({ length: 60 }, (_, i) => ({ ...menu[0], id: `d${i}` })) });
  assert.ok(huge!.messages.length <= 5);
  assert.ok(carousels(huge).every((page) => page.contents.contents.length <= 12));
});

test("order: pick a dish, pick a number, get the total and a request to wait", () => {
  assert.match(dump(tap("order=pork")), /ขอสั่ง ข้าวหมูย่าง 10 กล่อง/);
  const reply = dump(say(formatOrderRequest(menu[1], 2)));
  assert.match(reply, /2 กล่อง รวม 2,190 บาท\\nค่าส่ง 40 บาทต่อออเดอร์/);
  assert.match(reply, /รอร้านยืนยัน/);
  assert.match(dump(tap("order=old")), /ไม่มีขายแล้ว/);
  for (const bad of ["ขอสั่ง ข้าวหมูย่าง 0 กล่อง", "ขอสั่ง ข้าวหมูย่าง 100 กล่อง", "ขอสั่ง อย่างอื่น 1 กล่อง"]) assert.equal(say(bad), null);
});

test("the sample menu is labelled and never takes an order", () => {
  const shown = dump(tap("menu=all", sample));
  assert.match(shown, /เป็นตัวอย่าง/);
  assert.match(shown, /ราคาตัวอย่าง/);
  assert.doesNotMatch(shown, /order=/);
  assert.match(dump(tap("order=pork", sample)), /ยังไม่เปิดรับ/);
  assert.match(dump(say(formatOrderRequest(menu[0], 1), sample)), /ยังไม่เปิดรับ/);
});

test("the order text made by the website is recognised", () => {
  const order = formatOrder(summarize(menu, { chicken: 2 }), "ตลาด", "");
  assert.match(dump(say(order)), /ได้รับรายการจากเว็บไซต์/);
  assert.match(dump(say(`[สอบถามจากเมนูและราคาตัวอย่าง]\n${order}`, sample)), /เป็นตัวอย่าง รอร้านแจ้ง/);
});

test("delivery answers use the website's areas and fee, and the shop confirms the place", () => {
  assert.ok(zones.length && zones.every((zone) => dump(tap("info=area", live)).includes(zone)));
  assert.ok(dump(tap("info=fee", live)).includes(`ค่าส่ง ${DELIVERY_FEE} บาทต่อออเดอร์ สั่งครบ ${FREE_DELIVERY_BOXES} กล่องส่งฟรี`));
  assert.ok(dump(say("ส่งฟรี", live)).includes("กล่องส่งฟรี"));
  const place = event({ type: "message", message: { type: "location", latitude: 13.8, longitude: 100.5 } });
  assert.match(dump(replyFor(place, live)), /ได้รับตำแหน่งแล้ว รอร้านยืนยัน/);
});

test("stays quiet during ordinary chat, in groups and for other events", () => {
  for (const words of ["ขอเมนูเพิ่มหน่อยครับ", "สวัสดี", "constructor", ""]) assert.equal(say(words), null);
  assert.ok(say(" เมนู "));
  const message = { type: "message", message: { type: "text", text: "เมนู" } };
  assert.equal(replyFor(event({ ...message, source: { type: "group", groupId: "G" } }), open), null);
  assert.equal(replyFor(event({ ...message, mode: "standby" }), open), null);
  assert.equal(replyFor(event({ ...message, replyToken: undefined }), open), null);
  for (const odd of [null, 1, [], {}, event({ type: "unfollow" }), event({ type: "postback" }), event({ type: "message", message: { type: "image" } })]) {
    assert.equal(replyFor(odd, open), null);
  }
  assert.equal(tap("tab=order"), null);
  assert.match(dump(replyFor(event({ type: "follow" }), open)), /ยินดีต้อนรับสู่ร้านลับแล/);
});

test("the whole menu fits in two carousels, and each card links to its category on the website", () => {
  const reply = tap("menu=all", liveSample);
  const pages = carousels(reply);
  assert.deepEqual(pages.map((page) => page.contents.contents.length), [7, 7]);
  const text = dump(reply);
  assert.match(text, /https:\/\/shop\.example\/shop\?category=chicken#menu/);
  assert.match(text, /https:\/\/shop\.example\/shop\?category=veg#menu/);
  assert.match(text, /ภาพประกอบ ยังไม่ใช่รูปจริง/);
  assert.match(text, /kcal · โปรตีน ~\d+ ก\. \(ค่าประมาณ\)/);
  assert.doesNotMatch(text, /เพิ่มไข่|เพิ่มข้าว/, "extras are not sold on their own");
  assert.match(dump(tap("menu=ผัก / ไข่", liveSample)), /ข้าวผัดผักรวม/);
});

test("sets show what is in them, say the result is not guaranteed, and open the website with the cart", () => {
  const reply = tap("sets=all", liveSample);
  const [cards] = carousels(reply);
  assert.equal(cards.contents.contents.length, SETS.length);
  const text = dump(reply);
  for (const set of SETS) {
    assert.ok(text.includes(set.name) && text.includes(set.goal), set.id);
    assert.ok(text.includes(`(${set.disclaimer})`), `${set.id} disclaimer`);
    assert.ok(text.includes(`https://shop.example/shop?set=${set.id}#sets`), `${set.id} link`);
    assert.ok(text.includes(`cart=${set.dishes.map(([id, quantity]) => `${id}:${quantity}`).join(",")}`), `${set.id} cart`);
  }
  assert.match(text, /เมนูและราคาด้านล่างเป็นตัวอย่าง/);
  assert.doesNotMatch(text, /orderset=/, "no orders from the sample menu");
  assert.match(text, /ส่งฟรี/, "5-box sets are delivered free");
  assert.match(dump(tap("sets=elders", liveSample)), /เซตผู้ใหญ่ที่บ้าน/);
  assert.equal(carousels(tap("sets=elders", liveSample))[0].contents.contents.length, 1);
  assert.deepEqual(dump(say("เซต", liveSample)), dump(reply));
  assert.ok(Buffer.byteLength(dump(cards.contents)) < 50_000);
});

test("a set can be ordered in the chat once the menu is real, with the website's order lines", () => {
  assert.match(dump(tap("sets=all", liveOpen)), /orderset=protein/);
  const protein = SETS.find((set) => set.id === "protein")!;
  const reply = dump(tap("orderset=protein", liveOpen));
  for (const [id] of protein.dishes) {
    const dish = boxes.find((item) => item.id === id)!;
    assert.ok(reply.includes(`• ${dish.name} × 1 กล่อง รวม ${dish.price} บาท`), id);
  }
  assert.match(reply, /ส่งฟรี \(ครบ 5 กล่อง\)/);
  assert.match(reply, /รอร้านยืนยัน/);
  assert.match(dump(tap("orderset=elders", liveOpen)), /ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี/);
  assert.match(dump(tap("orderset=gone", liveOpen)), /เซตนี้ไม่มีแล้ว/);
  assert.match(dump(tap("orderset=protein", liveSample)), /ยังไม่เปิดรับ/);
});

test("who is it for: yourself, the team (planner on the website) or the elders (their set)", () => {
  const reply = tap("for=all", liveSample);
  const text = dump(reply);
  assert.ok(text.includes(CONCEPT.name) && text.includes(CONCEPT.promise));
  for (const occasion of OCCASIONS) assert.ok(text.includes(occasion.who) && text.includes(occasion.care), occasion.id);
  assert.match(text, /https:\/\/shop\.example\/shop\?plan=team#for/);
  assert.match(text, /"data":"sets=elders"/);
  assert.deepEqual(dump(say("สั่งให้ใคร", liveSample)), text);
});

test("free delivery from 5 boxes in chat orders, and a link to keep shopping on the website", () => {
  const pork = boxes.find((dish) => dish.id === "kaprao-pork")!;
  const two = dump(say(formatOrderRequest(pork, 2), liveOpen));
  assert.match(two, /ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี/);
  assert.match(two, /https:\/\/shop\.example\/shop\?cart=kaprao-pork:2#menu/);
  assert.match(dump(say(formatOrderRequest(pork, 5), liveOpen)), /ส่งฟรี \(ครบ 5 กล่อง\)/);
  assert.match(dump(tap(`order=${pork.id}`, liveOpen)), /สั่งครบ 5 กล่องส่งฟรี/);
  assert.match(dump(replyFor(event({ type: "follow" }), live)), /ข้าวที่ใส่ใจคุณ[\s\S]*สั่งครบ 5 กล่องส่งฟรี/);
});

test("customers who ask a common question are sent to the answers on the website", () => {
  for (const words of ["คำถาม", "คำถามที่พบบ่อย", "FAQ"]) {
    const reply = say(words, live);
    assert.ok(reply, words);
    assert.ok(actionsIn(reply).some((action) => action.uri === "https://shop.example/shop#faq"), words);
  }
  assert.ok(actionsIn(tap("info=how", live)).some((action) => action.uri === "https://shop.example/shop#faq"));
});

test("every button the bot sends gets an answer or opens this website, within LINE's label limit", () => {
  const replies = [
    ...["menu=all", "menu=ไก่", "sets=all", "sets=elders", "for=all", "info=fee", "info=how", "info=faq", "info=promo", "orderset=week",
      `order=${boxes[0].id}`].flatMap((data) => [tap(data, liveOpen), tap(data, liveSample)]),
    replyFor(event({ type: "follow" }), liveOpen), say(formatOrderRequest(boxes[0], 3), liveOpen),
  ];
  for (const action of replies.flatMap((reply) => actionsIn(reply))) {
    assert.ok(!action.label || action.label.length <= 20, action.label);
    if (action.type === "postback") assert.ok(tap(action.data!, liveOpen), action.data);
    if (action.type === "uri") assert.match(action.uri!, /^https:\/\/shop\.example\/shop/);
    if (action.type === "message") assert.ok(say(action.text!, liveOpen), action.text);
  }
});

// A stand-in for LINE that remembers menus, aliases and the default.
function fakeLine(failUpload = false) {
  const menus = new Map<string, string>([["hand-made", "เมนูที่ร้านทำเอง"]]);
  const aliases = new Map<string, string>();
  let next = 0;
  const state = { menus, aliases, main: "" };
  const request = async (url: string, init: { method: string; body?: string }) => {
    const path = new URL(url).pathname.replace("/v2/bot/", "");
    const ok = (body: object = {}) => new Response(JSON.stringify(body));
    if (path === "richmenu/validate") return ok();
    if (path === "richmenu/list") return ok({ richmenus: [...menus].map(([richMenuId, name]) => ({ richMenuId, name })) });
    if (path === "richmenu/alias/list") return ok({ aliases: [...aliases.keys()].map((richMenuAliasId) => ({ richMenuAliasId })) });
    if (path === "richmenu") { const id = `m${++next}`; menus.set(id, JSON.parse(init.body!).name); return ok({ richMenuId: id }); }
    if (path.endsWith("/content")) return failUpload ? new Response("bad", { status: 400 }) : ok();
    if (path === "richmenu/alias") {
      const body = JSON.parse(init.body!);
      if (aliases.has(body.richMenuAliasId)) return new Response("conflict", { status: 409 });
      aliases.set(body.richMenuAliasId, body.richMenuId);
      return ok();
    }
    if (path.startsWith("richmenu/alias/")) { aliases.set(path.split("/")[2], JSON.parse(init.body!).richMenuId); return ok(); }
    if (path.startsWith("user/all/richmenu/")) { state.main = path.split("/")[3]; return ok(); }
    if (init.method === "DELETE") { menus.delete(path.split("/")[1]); return ok(); }
    return new Response("unknown", { status: 404 });
  };
  return { state, options: { token: "t", siteUrl, request: request as unknown as typeof fetch, log: () => {} } };
}

test("publishing twice replaces our menus and keeps the shop's own", async () => {
  const { state, options } = fakeLine();
  await publish(options);
  await publish(options);
  assert.deepEqual([...state.menus.keys()], ["hand-made", "m4", "m5", "m6"]);
  assert.deepEqual([...state.aliases.values()], ["m4", "m5", "m6"]);
  assert.equal(state.main, "m4");
});

test("a failed upload leaves nothing behind", async () => {
  const { state, options } = fakeLine(true);
  await assert.rejects(publish(options), /400/);
  assert.deepEqual([...state.menus.keys()], ["hand-made"]);
  assert.equal(state.main, "");
});
