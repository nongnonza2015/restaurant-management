import { createHmac, timingSafeEqual } from "node:crypto";

// Pure rules for the LINE Official Account: what the rich menu looks like and
// what the bot answers. No network here, so every reply can be unit tested.
// The menu and shop details are passed in, never copied into this file.

export type LineDish = {
  id: string;
  name: string;
  price: number;
  category: string;
  description: string;
};

type Point = { latitude: number; longitude: number };

export type LineShop = {
  name: string;
  phone: string | null;
  mapUrl: string | null;
  hours: string | null;
  deliveryFee: string | null;
  promotion: string | null;
  location: Point | null;
  radiusKm: number | null;
  apps: { name: string; url: string | null }[];
};

export type LineContext = {
  shop: LineShop;
  menu: readonly LineDish[];
  /** false = sample menu: show it as a sample and never accept an order. */
  menuConfirmed: boolean;
  /** Public address of the website, without a trailing slash. */
  siteUrl: string;
};

type Json = Record<string, unknown>;
export type LineAction = Json & { type: string };
export type LineMessage = Json & { type: string };

const GREEN = "#174b35";
const MAX_BUBBLES = 12;

// ---------------------------------------------------------------- settings

export function isValidSignature(body: string, secret: string, signature: string | null): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(signature, "base64");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Accept only an https address, because LINE refuses http links to pictures. */
export function readSiteUrl(value: string | undefined): string | null {
  try {
    const url = new URL((value ?? "").trim());
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------- rich menu

export const RICH_MENU_SIZE = { width: 2500, height: 1686 };
const TAB_HEIGHT = 280;
const BIG_WIDTH = 1000;

export const tabs = [
  { id: "order", label: "สั่งอาหาร" },
  { id: "delivery", label: "การจัดส่ง" },
  { id: "contact", label: "ติดต่อร้าน" },
] as const;
export type TabId = (typeof tabs)[number]["id"];

export type Tile = {
  title: string;
  subtitle?: string;
  /** lucide icon name, used only when drawing the picture. */
  icon: string;
  action: LineAction;
};

const uri = (label: string, target: string): LineAction => ({ type: "uri", label, uri: target });
const postback = (label: string, data: string, extra: Json = {}): LineAction => ({
  type: "postback", label, data, displayText: label, ...extra,
});

/** One big tile on the left, then four small ones, for each tab. */
export function richMenuTiles({ shop, siteUrl }: Pick<LineContext, "shop" | "siteUrl">): Record<TabId, Tile[]> {
  const phone = shop.phone?.replace(/[^\d+]/g, "");
  return {
    order: [
      { title: "เลือกเมนู", subtitle: "สั่งได้ตั้งแต่ 1 กล่อง", icon: "shopping-bag", action: uri("เลือกเมนู", `${siteUrl}/shop#menu`) },
      { title: "ไก่", icon: "drumstick", action: postback("เมนูไก่", "menu=ไก่") },
      { title: "หมู", icon: "ham", action: postback("เมนูหมู", "menu=หมู") },
      { title: "ทะเล", icon: "fish", action: postback("เมนูทะเล", "menu=ทะเล") },
      { title: "สลัด", icon: "salad", action: postback("เมนูสลัด", "menu=สลัด") },
    ],
    delivery: [
      { title: "เช็กพื้นที่ส่ง", subtitle: "ส่งตำแหน่งให้ร้านดู", icon: "bike", action: postback("เช็กพื้นที่ส่ง", "info=area") },
      { title: "วิธีสั่งซื้อ", icon: "clipboard-list", action: uri("วิธีสั่งซื้อ", `${siteUrl}/shop#how`) },
      { title: "ค่าส่ง", icon: "wallet", action: postback("ค่าส่ง", "info=fee") },
      { title: "โปรโมชัน", icon: "tag", action: postback("โปรโมชัน", "info=promo") },
      { title: "แอปส่งอาหาร", icon: "smartphone", action: postback("แอปส่งอาหาร", "info=apps") },
    ],
    contact: [
      {
        title: "คุยกับร้าน", subtitle: "พิมพ์ถามได้เลย", icon: "message-circle",
        action: postback("คุยกับร้าน", "info=admin", { inputOption: "openKeyboard" }),
      },
      { title: "โทรหาร้าน", icon: "phone", action: phone ? uri("โทรหาร้าน", `tel:${phone}`) : postback("โทรหาร้าน", "info=phone") },
      { title: "แผนที่ร้าน", icon: "map-pin", action: shop.mapUrl ? uri("แผนที่ร้าน", shop.mapUrl) : postback("แผนที่ร้าน", "info=map") },
      { title: "เวลาเปิด", icon: "clock", action: postback("เวลาเปิด", "info=hours") },
      { title: "เว็บไซต์", icon: "store", action: uri("เว็บไซต์", `${siteUrl}/shop`) },
    ],
  };
}

export const tabAlias = (id: TabId) => `lablarr-${id}`;

/** Tap areas, shared by the menu sent to LINE and the picture drawn for it. */
export function richMenuBounds() {
  const { width, height } = RICH_MENU_SIZE;
  const edge = (index: number) => Math.round((width * index) / tabs.length);
  const small = { width: (width - BIG_WIDTH) / 2, height: (height - TAB_HEIGHT) / 2 };
  return {
    tabs: tabs.map((_, index) => ({ x: edge(index), y: 0, width: edge(index + 1) - edge(index), height: TAB_HEIGHT })),
    tiles: [
      { x: 0, y: TAB_HEIGHT, width: BIG_WIDTH, height: height - TAB_HEIGHT },
      ...[0, 1, 2, 3].map((index) => ({
        x: BIG_WIDTH + (index % 2) * small.width,
        y: TAB_HEIGHT + Math.floor(index / 2) * small.height,
        ...small,
      })),
    ],
  };
}

export function richMenu(id: TabId, context: Pick<LineContext, "shop" | "siteUrl">) {
  const bounds = richMenuBounds();
  return {
    size: RICH_MENU_SIZE,
    selected: true,
    name: tabAlias(id),
    chatBarText: "เปิดเมนูร้าน",
    areas: [
      ...tabs.flatMap((tab, index) => tab.id === id ? [] : [{
        bounds: bounds.tabs[index],
        action: { type: "richmenuswitch", label: tab.label, richMenuAliasId: tabAlias(tab.id), data: `tab=${tab.id}` } as LineAction,
      }]),
      ...richMenuTiles(context)[id].map((tile, index) => ({ bounds: bounds.tiles[index], action: tile.action })),
    ],
  };
}

// ----------------------------------------------------------------- replies

const quick = (...actions: LineAction[]) => ({ items: actions.map((action) => ({ type: "action", action })) });
const sendLocation: LineAction = { type: "location", label: "ส่งตำแหน่งของฉัน" };
const seeMenu = postback("ดูเมนูทั้งหมด", "menu=all");
const askShop = postback("คุยกับร้าน", "info=admin", { inputOption: "openKeyboard" });

const text = (value: string, ...actions: LineAction[]): LineMessage => ({
  type: "text", text: value, ...(actions.length ? { quickReply: quick(...actions) } : {}),
});

const notSet = (what: string) => text(`ร้านยังไม่ได้ลงข้อมูล${what}ไว้ พิมพ์ถามในแชทนี้ได้เลย ร้านจะตอบให้`, seeMenu);
const closed = () => text("ร้านยังไม่เปิดรับคำสั่งซื้อทางนี้ พิมพ์ถามในแชทได้เลย", askShop);
const baht = (value: number) => `${value.toLocaleString("th-TH")} บาท`;

export function formatOrderRequest(dish: LineDish, quantity: number) {
  return `ขอสั่ง ${dish.name} ${quantity} กล่อง`;
}

function bubble(dish: LineDish, { siteUrl, menuConfirmed }: LineContext) {
  return {
    type: "bubble", size: "kilo",
    hero: {
      type: "image", url: `${siteUrl}/lablarr/line/${dish.id}.jpg`,
      size: "full", aspectRatio: "4:3", aspectMode: "cover",
    },
    body: {
      type: "box", layout: "vertical", spacing: "sm",
      contents: [
        { type: "text", text: dish.name, weight: "bold", size: "md", wrap: true, color: GREEN },
        { type: "text", text: dish.description, size: "sm", color: "#57635c", wrap: true },
        {
          type: "text", weight: "bold", size: "lg", color: GREEN, wrap: true,
          text: `${baht(dish.price)}${menuConfirmed ? "" : " (ราคาตัวอย่าง)"}`,
        },
      ],
    },
    footer: {
      type: "box", layout: "vertical",
      contents: [{
        type: "button", style: "primary", color: GREEN, height: "sm",
        action: menuConfirmed
          ? postback("สั่งเมนูนี้", `order=${dish.id}`, { displayText: `สนใจ ${dish.name}` })
          : uri("ดูบนเว็บไซต์", `${siteUrl}/shop#menu`),
      }],
    },
  };
}

function menuReply(category: string, context: LineContext): LineMessage[] {
  const { menu, menuConfirmed, siteUrl } = context;
  const matches = menu.filter((dish) => dish.category === category);
  const dishes = matches.length ? matches : menu;
  if (!dishes.length) return [text("ร้านกำลังเตรียมเมนู พิมพ์ถามเมนูวันนี้ในแชทได้เลย")];
  const categories = [...new Set(menu.map((dish) => dish.category))].slice(0, 10);
  return [
    ...(menuConfirmed ? [] : [text("เมนูและราคาด้านล่างเป็นตัวอย่าง ร้านยังไม่เปิดรับคำสั่งซื้อจากเมนูนี้")]),
    {
      type: "flex",
      altText: matches.length ? `เมนู${category}ของร้าน` : "เมนูของร้าน",
      contents: { type: "carousel", contents: dishes.slice(0, MAX_BUBBLES).map((dish) => bubble(dish, context)) },
      quickReply: quick(
        ...categories.map((name) => postback(`เมนู${name}`.slice(0, 20), `menu=${name}`)),
        uri("ดูทั้งหมดบนเว็บ", `${siteUrl}/shop#menu`),
        askShop,
      ),
    },
  ];
}

function quantityReply(id: string, { menu, menuConfirmed }: LineContext): LineMessage {
  if (!menuConfirmed) return closed();
  const dish = menu.find((item) => item.id === id);
  if (!dish) return text("เมนูนี้ไม่มีขายแล้ว ลองเลือกเมนูอื่นได้เลย", seeMenu);
  return text(
    `${dish.name} กล่องละ ${baht(dish.price)}\nรับกี่กล่อง แตะเลือกด้านล่างได้เลย`,
    ...[1, 2, 3, 4, 5, 10].map((quantity): LineAction => ({
      type: "message", label: `${quantity} กล่อง`, text: formatOrderRequest(dish, quantity),
    })),
  );
}

// The chat is the order record, so a person at the shop always confirms it.
function orderReply(dish: LineDish, quantity: number, { menuConfirmed }: LineContext): LineMessage {
  if (!menuConfirmed) return closed();
  return text(
    `ได้รับรายการ ${dish.name} ${quantity} กล่อง รวม ${baht(dish.price * quantity)} (ยังไม่รวมค่าส่ง)\n\n` +
      "ส่งตำแหน่งจัดส่งมาได้เลย แล้วรอร้านยืนยันเมนู ค่าส่ง และเวลาส่งก่อนชำระเงิน",
    sendLocation, postback("สั่งเมนูอื่นเพิ่ม", "menu=all"), askShop,
  );
}

function appsReply({ shop }: LineContext): LineMessage {
  const links = shop.apps.flatMap(({ name, url }) => url ? [uri(name, url)] : []);
  return links.length
    ? text("สั่งผ่านแอปที่ใช้อยู่ได้เลย แตะชื่อแอปด้านล่าง", ...links)
    : text(`ร้านมีขายใน ${shop.apps.map((app) => app.name).join(", ")}\nเปิดแอปแล้วค้นหาชื่อร้าน ${shop.name}`, seeMenu);
}

function infoReply(topic: string, context: LineContext): LineMessage | null {
  const { shop, siteUrl } = context;
  switch (topic) {
    case "area":
      return text("แตะปุ่มด้านล่างเพื่อส่งตำแหน่งที่จะให้ไปส่ง ร้านส่งเฉพาะพื้นที่ใกล้ร้าน", sendLocation, askShop);
    case "fee":
      return shop.deliveryFee ? text(shop.deliveryFee, sendLocation, seeMenu) : notSet("ค่าส่ง");
    case "promo":
      return shop.promotion
        ? text(shop.promotion, seeMenu, askShop)
        : text("ตอนนี้ยังไม่มีโปรโมชันทาง LINE ดูเมนูปกติได้เลย", seeMenu);
    case "apps":
      return appsReply(context);
    case "admin":
      return text("พิมพ์คำถามไว้ในแชทนี้ได้เลย ร้านจะเข้ามาตอบ");
    case "phone":
      return shop.phone ? text(`โทรหาร้านได้ที่ ${shop.phone}`) : notSet("เบอร์โทร");
    case "map":
      return shop.mapUrl ? text(`แผนที่ร้าน ${shop.mapUrl}`) : notSet("แผนที่");
    case "hours":
      return shop.hours ? text(shop.hours, seeMenu) : notSet("เวลาเปิด");
    case "how":
      return text(
        "วิธีสั่ง\n1. เลือกเมนูและจำนวนกล่อง\n2. ส่งตำแหน่งจัดส่ง\n3. รอร้านยืนยันค่าส่งและเวลา แล้วค่อยชำระเงิน",
        seeMenu, uri("สั่งบนเว็บไซต์", `${siteUrl}/shop#menu`),
      );
    default:
      return null;
  }
}

export function distanceKm(a: Point, b: Point) {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function locationReply(point: Point, { shop }: LineContext): LineMessage {
  const wait = "รอร้านยืนยันค่าส่งและเวลาส่งในแชทนี้";
  if (!shop.location || !shop.radiusKm) return text(`ได้รับตำแหน่งแล้ว ${wait}`, seeMenu, askShop);
  const distance = distanceKm(shop.location, point);
  const shown = `${distance.toFixed(1)} กม. (วัดเป็นเส้นตรง)`;
  return distance <= shop.radiusKm
    ? text(`อยู่ในพื้นที่ส่ง ห่างจากร้านประมาณ ${shown}\n${wait}`, seeMenu, askShop)
    : text(
        `ตำแหน่งนี้ห่างจากร้านประมาณ ${shown} เกินระยะส่งปกติ ${shop.radiusKm} กม.\nลองสั่งผ่านแอปส่งอาหาร หรือพิมพ์ถามร้านก่อนได้`,
        postback("แอปส่งอาหาร", "info=apps"), askShop,
      );
}

// Whole-message matches only, so the bot stays quiet while a customer is
// talking to a person.
const keywords = new Map([
  ["เมนู", "menu=all"], ["ดูเมนู", "menu=all"], ["สั่งอาหาร", "menu=all"], ["menu", "menu=all"],
  ["วิธีสั่ง", "info=how"], ["วิธีสั่งซื้อ", "info=how"],
  ["โปร", "info=promo"], ["โปรโมชั่น", "info=promo"], ["โปรโมชัน", "info=promo"],
  ["ค่าส่ง", "info=fee"], ["พื้นที่ส่ง", "info=area"], ["เช็กพื้นที่ส่ง", "info=area"],
  ["เวลาเปิด", "info=hours"], ["เปิดกี่โมง", "info=hours"],
  ["เบอร์โทร", "info=phone"], ["แผนที่", "info=map"], ["ที่อยู่ร้าน", "info=map"],
]);

// First words of the order text made by formatOrder in lib/shop-cart.ts.
const WEBSITE_ORDER = "สวัสดี สนใจสั่งอาหารจากร้าน";

function textReply(raw: string, context: LineContext): LineMessage[] {
  const value = raw.trim();
  const shortcut = keywords.get(value.toLowerCase());
  if (shortcut) return dataReply(shortcut, context);
  if (value.startsWith(WEBSITE_ORDER)) {
    return [text(
      "ได้รับรายการจากเว็บไซต์แล้ว รอร้านยืนยันเมนู ค่าส่ง และเวลาส่งก่อนชำระเงิน\nส่งตำแหน่งไว้ก่อนได้เลย",
      sendLocation, askShop,
    )];
  }
  const order = /^ขอสั่ง (.+) ([1-9]\d?) กล่อง$/.exec(value);
  const dish = order && context.menu.find((item) => item.name === order[1]);
  return dish ? [orderReply(dish, Number(order[2]), context)] : [];
}

function dataReply(data: string, context: LineContext): LineMessage[] {
  const params = new URLSearchParams(data);
  const category = params.get("menu");
  if (category !== null) return menuReply(category, context);
  const id = params.get("order");
  if (id !== null) return [quantityReply(id, context)];
  const info = infoReply(params.get("info") ?? "", context);
  return info ? [info] : [];
}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** What to answer for one webhook event, or null to stay quiet. */
export function replyFor(event: unknown, context: LineContext): { replyToken: string; messages: LineMessage[] } | null {
  if (!isObject(event) || event.mode === "standby" || typeof event.replyToken !== "string" || !event.replyToken) return null;
  // Answer customers one to one. In a group the bot would interrupt everyone.
  if (!isObject(event.source) || event.source.type !== "user") return null;

  let messages: LineMessage[] = [];
  if (event.type === "follow") {
    messages = [text(
      `สวัสดี ยินดีต้อนรับสู่ร้าน${context.shop.name} อาหารคลีนขายเป็นกล่อง สั่งได้ตั้งแต่ 1 กล่อง\nแตะเมนูด้านล่างเพื่อเริ่มเลือกอาหาร`,
      seeMenu, postback("วิธีสั่งซื้อ", "info=how"), postback("เช็กพื้นที่ส่ง", "info=area"),
    )];
  } else if (event.type === "postback" && isObject(event.postback) && typeof event.postback.data === "string") {
    messages = dataReply(event.postback.data, context);
  } else if (event.type === "message" && isObject(event.message)) {
    const { type, text: body, latitude, longitude } = event.message;
    if (type === "text" && typeof body === "string") messages = textReply(body, context);
    if (type === "location" && typeof latitude === "number" && typeof longitude === "number") {
      messages = [locationReply({ latitude, longitude }, context)];
    }
  }
  return messages.length ? { replyToken: event.replyToken, messages } : null;
}
