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
  /** Approximate kcal and grams of protein in one box, when known. */
  kcal?: number;
  protein?: number;
  /** The picture is a drawing, not a photo of the dish. */
  illustration?: boolean;
};

/** A set from app/shop/sets.ts: several boxes chosen for one goal. */
export type LineSet = {
  id: string;
  name: string;
  goal: string;
  pitch: string;
  dishes: readonly (readonly [id: string, quantity: number])[];
  ingredients: readonly { name: string; found: string; why: string }[];
  disclaimer: string;
};

/** "Who is it for" from app/shop/sets.ts. */
export type LineOccasion = {
  id: string;
  who: string;
  care: string;
  text: string;
  action: { kind: "sets" } | { kind: "planner" } | { kind: "set"; id: string };
};

export type LineShop = {
  name: string;
  phone: string | null;
  mapUrl: string | null;
  address?: string | null;
  hours: string | null;
  promotion: string | null;
  apps: { name: string; url: string | null }[];
};

export type LineContext = {
  shop: LineShop;
  menu: readonly LineDish[];
  /** false = sample menu: show it as a sample and never accept an order. */
  menuConfirmed: boolean;
  /** Areas the shop delivers to, and the fee in baht for one order. */
  zones: readonly string[];
  deliveryFee: number;
  /** Public address of the website, without a trailing slash. */
  siteUrl: string;
  /** Orders of this many boxes or more are delivered free. Leave out when delivery is never free. */
  freeDeliveryBoxes?: number;
  /** Link name of each category, for /shop?category=<name>#menu. */
  categorySlugs?: Readonly<Record<string, string>>;
  sets?: readonly LineSet[];
  occasions?: readonly LineOccasion[];
  concept?: { name: string; promise: string };
};

type Json = Record<string, unknown>;
export type LineAction = Json & { type: string };
export type LineMessage = Json & { type: string };

const GREEN = "#174b35";
const MAX_BUBBLES = 12;
/** A reply holds at most 5 messages: a notice and up to 4 carousels. */
const MAX_CAROUSELS = 4;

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
export function richMenuTiles(
  { shop, siteUrl, freeDeliveryBoxes }: Pick<LineContext, "shop" | "siteUrl" | "freeDeliveryBoxes">,
): Record<TabId, Tile[]> {
  const phone = shop.phone?.replace(/[^\d+]/g, "");
  return {
    order: [
      { title: "เลือกเมนู", subtitle: "สั่งได้ตั้งแต่ 1 กล่อง", icon: "shopping-bag", action: uri("เลือกเมนู", `${siteUrl}/shop#menu`) },
      { title: "เซตใส่ใจ", icon: "sparkles", action: postback("เซตใส่ใจ", "sets=all") },
      { title: "สั่งให้ใคร", icon: "hand-heart", action: postback("สั่งให้ใคร", "for=all") },
      { title: "เมนูในแชท", icon: "utensils", action: postback("ดูเมนูทั้งหมด", "menu=all") },
      {
        title: freeDeliveryBoxes ? `ส่งฟรี ${freeDeliveryBoxes} กล่อง` : "ค่าส่ง", icon: "truck",
        action: postback("ค่าส่ง", "info=fee"),
      },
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
const seeSets = postback("เซตใส่ใจ", "sets=all");
const forWhom = postback("สั่งให้ใคร", "for=all");
const askShop = postback("คุยกับร้าน", "info=admin", { inputOption: "openKeyboard" });

const text = (value: string, ...actions: LineAction[]): LineMessage => ({
  type: "text", text: value, ...(actions.length ? { quickReply: quick(...actions) } : {}),
});

const notSet = (what: string) => text(`ร้านยังไม่ได้ลงข้อมูล${what}ไว้ พิมพ์ถามในแชทนี้ได้เลย ร้านจะตอบให้`, seeMenu);
const closed = () => text("ร้านยังไม่เปิดรับคำสั่งซื้อทางนี้ พิมพ์ถามในแชทได้เลย", askShop);
const sampleNotice = () => text("เมนูและราคาด้านล่างเป็นตัวอย่าง ร้านยังไม่เปิดรับคำสั่งซื้อจากเมนูนี้");
const waitForShop = "รอร้านยืนยันเมนู พื้นที่ และเวลาส่งก่อนชำระเงิน";
const areas = ({ zones }: LineContext) => zones.join(", ");
const baht = (value: number) => `${value.toLocaleString("th-TH")} บาท`;

/** "ค่าส่ง 40 บาทต่อออเดอร์ สั่งครบ 5 กล่องส่งฟรี", the same words as the website. */
const feeTerms = ({ deliveryFee, freeDeliveryBoxes }: LineContext) =>
  `ค่าส่ง ${baht(deliveryFee)}ต่อออเดอร์${freeDeliveryBoxes ? ` สั่งครบ ${freeDeliveryBoxes} กล่องส่งฟรี` : ""}`;
const feeFor = (boxes: number, { deliveryFee, freeDeliveryBoxes }: LineContext) =>
  freeDeliveryBoxes && boxes >= freeDeliveryBoxes ? 0 : deliveryFee;
const feeLine = (boxes: number, context: LineContext) =>
  feeFor(boxes, context) ? feeTerms(context) : `ส่งฟรี (ครบ ${context.freeDeliveryBoxes} กล่อง)`;

// Links that open the website where the customer was: a category, a set, the team planner or a cart.
const shopLink = ({ siteUrl }: LineContext, query = "", section = "menu") =>
  `${siteUrl}/shop${query ? `?${query}` : ""}#${section}`;
const cartQuery = (items: readonly (readonly [id: string, quantity: number])[]) =>
  `cart=${items.map(([id, quantity]) => `${id}:${quantity}`).join(",")}`;
/** Address, hours and phone in one place on the website (section id="contact" in app/shop/storefront.tsx). */
const seeContact = (context: LineContext) => uri("ข้อมูลติดต่อร้าน", shopLink(context, "", "contact"));
function categoryLink(category: string, context: LineContext) {
  const slug = context.categorySlugs?.[category];
  return shopLink(context, slug ? `category=${slug}` : "");
}

const button = (action: LineAction, primary = true) => ({
  type: "button", style: primary ? "primary" : "secondary", height: "sm", action, ...(primary ? { color: GREEN } : {}),
});
const small = (value: string, color = "#57635c", size = "xs") => ({ type: "text", text: value, size, color, wrap: true });

export function formatOrderRequest(dish: LineDish, quantity: number) {
  return `ขอสั่ง ${dish.name} ${quantity} กล่อง`;
}

function bubble(dish: LineDish, context: LineContext) {
  const { siteUrl, menuConfirmed } = context;
  return {
    type: "bubble", size: "kilo",
    hero: {
      type: "image", url: `${siteUrl}/lablarr/line/${dish.id}.jpg`,
      size: "full", aspectRatio: "4:3", aspectMode: "cover",
    },
    body: {
      type: "box", layout: "vertical", spacing: "sm",
      contents: [
        ...(dish.illustration ? [small("ภาพประกอบ ยังไม่ใช่รูปจริง", "#8a948d", "xxs")] : []),
        { type: "text", text: dish.name, weight: "bold", size: "md", wrap: true, color: GREEN },
        { type: "text", text: dish.description, size: "sm", color: "#57635c", wrap: true },
        ...(dish.kcal && dish.protein ? [small(`~${dish.kcal} kcal · โปรตีน ~${dish.protein} ก. (ค่าประมาณ)`)] : []),
        {
          type: "text", weight: "bold", size: "lg", color: GREEN, wrap: true,
          text: `${baht(dish.price)}${menuConfirmed ? "" : " (ราคาตัวอย่าง)"}`,
        },
      ],
    },
    footer: {
      type: "box", layout: "vertical", spacing: "sm",
      contents: [
        ...(menuConfirmed ? [button(postback("สั่งเมนูนี้", `order=${dish.id}`, { displayText: `สนใจ ${dish.name}` }))] : []),
        button(uri("ดูบนเว็บไซต์", categoryLink(dish.category, context)), !menuConfirmed),
      ],
    },
  };
}

function menuReply(category: string, context: LineContext): LineMessage[] {
  const { menu, menuConfirmed } = context;
  const matches = menu.filter((dish) => dish.category === category);
  const dishes = matches.length ? matches : menu;
  if (!dishes.length) return [text("ร้านกำลังเตรียมเมนู พิมพ์ถามเมนูวันนี้ในแชทได้เลย")];
  const categories = [...new Set(menu.map((dish) => dish.category))].slice(0, 9);
  // Up to 12 cards a carousel, shared out evenly (14 dishes = 7 + 7) instead of cutting the menu short.
  const pages = Math.min(MAX_CAROUSELS, Math.ceil(dishes.length / MAX_BUBBLES));
  const size = Math.min(MAX_BUBBLES, Math.ceil(dishes.length / pages));
  const title = matches.length ? `เมนู${category}ของร้าน` : "เมนูของร้าน";
  const carousels: LineMessage[] = Array.from({ length: pages }, (_, page) => ({
    type: "flex",
    altText: pages > 1 ? `${title} (${page + 1}/${pages})` : title,
    contents: { type: "carousel", contents: dishes.slice(page * size, (page + 1) * size).map((dish) => bubble(dish, context)) },
  }));
  carousels[carousels.length - 1].quickReply = quick(
    ...categories.map((name) => postback(`เมนู${name}`.slice(0, 20), `menu=${name}`)),
    ...(context.sets?.length ? [seeSets] : []),
    uri("ดูบนเว็บ", matches.length ? categoryLink(category, context) : shopLink(context)),
    askShop,
  );
  return [...(menuConfirmed ? [] : [sampleNotice()]), ...carousels];
}

function quantityReply(id: string, context: LineContext): LineMessage {
  const { menu, menuConfirmed, freeDeliveryBoxes } = context;
  if (!menuConfirmed) return closed();
  const dish = menu.find((item) => item.id === id);
  if (!dish) return text("เมนูนี้ไม่มีขายแล้ว ลองเลือกเมนูอื่นได้เลย", seeMenu);
  return text(
    `${dish.name} กล่องละ ${baht(dish.price)}\nรับกี่กล่อง แตะเลือกด้านล่างได้เลย` +
      (freeDeliveryBoxes ? `\nสั่งครบ ${freeDeliveryBoxes} กล่องส่งฟรี` : ""),
    ...[1, 2, 3, 4, 5, 10].map((quantity): LineAction => ({
      type: "message", label: `${quantity} กล่อง`, text: formatOrderRequest(dish, quantity),
    })),
  );
}

// The chat is the order record, so a person at the shop always confirms it.
function orderReply(dish: LineDish, quantity: number, context: LineContext): LineMessage {
  if (!context.menuConfirmed) return closed();
  return text(
    `ได้รับรายการ ${dish.name} ${quantity} กล่อง รวม ${baht(dish.price * quantity)}\n${feeLine(quantity, context)}\n\n` +
      `ส่งตำแหน่งจัดส่งมาได้เลย แล้ว${waitForShop}`,
    sendLocation, uri("สั่งหลายเมนูบนเว็บ", shopLink(context, cartQuery([[dish.id, quantity]]))),
    postback("สั่งเมนูอื่นเพิ่ม", "menu=all"), askShop,
  );
}

function setLines(set: LineSet, { menu }: LineContext) {
  const lines = set.dishes.flatMap(([id, quantity]) => {
    const dish = menu.find((item) => item.id === id);
    return dish ? [{ dish, quantity }] : [];
  });
  return {
    lines,
    items: lines.map(({ dish, quantity }) => [dish.id, quantity] as const),
    boxes: lines.reduce((sum, { quantity }) => sum + quantity, 0),
    total: lines.reduce((sum, { dish, quantity }) => sum + dish.price * quantity, 0),
  };
}

function setBubble(set: LineSet, context: LineContext) {
  const { lines, items, boxes, total } = setLines(set, context);
  const fee = feeFor(boxes, context);
  return {
    type: "bubble", size: "kilo",
    ...(lines[0] && {
      hero: {
        type: "image", url: `${context.siteUrl}/lablarr/line/${lines[0].dish.id}.jpg`,
        size: "full", aspectRatio: "20:13", aspectMode: "cover",
      },
    }),
    body: {
      type: "box", layout: "vertical", spacing: "sm",
      contents: [
        { type: "text", text: set.goal, size: "xs", weight: "bold", color: "#2f7a4f", wrap: true },
        { type: "text", text: set.name, size: "lg", weight: "bold", color: GREEN, wrap: true },
        small(set.pitch, "#57635c", "sm"),
        small(lines.map(({ dish, quantity }) => `• ${dish.name}${quantity > 1 ? ` × ${quantity}` : ""}`).join("\n"), "#33443a"),
        ...set.ingredients.map((ingredient) => small(`${ingredient.name}: ${ingredient.why}`)),
        small(`(${set.disclaimer})`, "#8a948d", "xxs"),
        {
          type: "text", size: "sm", weight: "bold", color: GREEN, wrap: true,
          text: `${boxes} กล่อง ${baht(total)}${context.menuConfirmed ? "" : " (ราคาตัวอย่าง)"} · ${fee ? `ค่าส่ง ${baht(fee)}` : "ส่งฟรี"}`,
        },
      ],
    },
    footer: {
      type: "box", layout: "vertical", spacing: "sm",
      contents: [
        ...(context.menuConfirmed ? [button(postback("สั่งเซตนี้", `orderset=${set.id}`, { displayText: `สนใจ${set.name}` }))] : []),
        button(uri("ใส่ตะกร้าบนเว็บ", shopLink(context, cartQuery(items))), !context.menuConfirmed),
        button(uri("ดูรายละเอียดเซต", shopLink(context, `set=${set.id}`, "sets")), false),
      ],
    },
  };
}

function setsReply(id: string, context: LineContext): LineMessage[] {
  const sets = (context.sets ?? []).filter((set) => setLines(set, context).boxes > 0);
  const chosen = sets.filter((set) => set.id === id);
  const shown = (chosen.length ? chosen : sets).slice(0, MAX_BUBBLES);
  if (!shown.length) return [text("ร้านกำลังจัดเซต ดูเมนูทีละกล่องได้เลย", seeMenu)];
  return [
    ...(context.menuConfirmed ? [] : [sampleNotice()]),
    {
      type: "flex",
      altText: shown.length === 1 ? shown[0].name : "เซตใส่ใจ ให้เราคิดแทน",
      contents: { type: "carousel", contents: shown.map((set) => setBubble(set, context)) },
      quickReply: quick(
        ...(chosen.length ? [seeSets] : []),
        ...(context.occasions?.length ? [forWhom] : []),
        seeMenu, uri("ดูเซตบนเว็บ", shopLink(context, "", "sets")), askShop,
      ),
    },
  ];
}

function setOrderReply(id: string, context: LineContext): LineMessage {
  if (!context.menuConfirmed) return closed();
  const set = context.sets?.find((item) => item.id === id);
  const order = set && setLines(set, context);
  if (!set || !order?.boxes) return text("เซตนี้ไม่มีแล้ว ลองดูเซตอื่นได้เลย", seeSets);
  return text(
    [
      `ได้รับรายการ ${set.name}`,
      // The same lines as the website's order message, so /sales can read either.
      ...order.lines.map(({ dish, quantity }) => `• ${dish.name} × ${quantity} กล่อง รวม ${dish.price * quantity} บาท`),
      `รวม ${order.boxes} กล่อง ${baht(order.total)}`,
      feeLine(order.boxes, context),
      "",
      `ส่งตำแหน่งจัดส่งมาได้เลย แล้ว${waitForShop}`,
    ].join("\n"),
    sendLocation, uri("แก้รายการบนเว็บ", shopLink(context, cartQuery(order.items))), askShop,
  );
}

function occasionAction(occasion: LineOccasion, context: LineContext): LineAction {
  const { action } = occasion;
  if (action.kind === "planner") return uri("จัดชุดให้ทีมบนเว็บ", shopLink(context, "plan=team", "for"));
  if (action.kind === "set") {
    const set = context.sets?.find((item) => item.id === action.id);
    if (set) return postback(`ดู${set.name}`.slice(0, 20), `sets=${set.id}`);
  }
  return postback("ดูเซตใส่ใจ", "sets=all");
}

function occasionsReply(context: LineContext): LineMessage[] {
  const occasions = context.occasions ?? [];
  if (!occasions.length) return setsReply("all", context);
  const { concept } = context;
  return [
    text(`${concept ? `${concept.name}\n${concept.promise}\n\n` : ""}วันนี้สั่งให้ใคร แตะเลือกด้านล่างได้เลย`),
    {
      type: "flex",
      altText: "วันนี้สั่งให้ใคร",
      contents: {
        type: "carousel",
        contents: occasions.map((occasion) => ({
          type: "bubble", size: "kilo",
          body: {
            type: "box", layout: "vertical", spacing: "sm",
            contents: [
              { type: "text", text: occasion.care, size: "xs", weight: "bold", color: "#8a4b12", wrap: true },
              { type: "text", text: occasion.who, size: "lg", weight: "bold", color: GREEN, wrap: true },
              small(occasion.text, "#57635c", "sm"),
            ],
          },
          footer: { type: "box", layout: "vertical", contents: [button(occasionAction(occasion, context))] },
        })),
      },
      quickReply: quick(seeSets, seeMenu, askShop),
    },
  ];
}

function appsReply({ shop }: LineContext): LineMessage {
  const links = shop.apps.flatMap(({ name, url }) => url ? [uri(name, url)] : []);
  return links.length
    ? text("สั่งผ่านแอปที่ใช้อยู่ได้เลย แตะชื่อแอปด้านล่าง", ...links)
    : text(`ร้านมีขายใน ${shop.apps.map((app) => app.name).join(", ")}\nเปิดแอปแล้วค้นหาชื่อร้าน ${shop.name}`, seeMenu);
}

function infoReply(topic: string, context: LineContext): LineMessage | null {
  const { shop } = context;
  switch (topic) {
    case "area":
      return text(`ร้านส่งแถว ${areas(context)}\nแตะปุ่มด้านล่างเพื่อส่งตำแหน่งให้ร้านยืนยัน`, sendLocation, askShop);
    case "fee":
      return text(`${feeTerms(context)} แถว ${areas(context)}`, sendLocation, seeMenu, ...(context.sets?.length ? [seeSets] : []));
    case "promo":
      return shop.promotion
        ? text(shop.promotion, seeMenu, askShop)
        : text(
          context.freeDeliveryBoxes
            ? `ตอนนี้สั่งครบ ${context.freeDeliveryBoxes} กล่องส่งฟรี ส่วนโปรอื่นทาง LINE ยังไม่มี`
            : "ตอนนี้ยังไม่มีโปรโมชันทาง LINE ดูเมนูปกติได้เลย",
          seeMenu, ...(context.sets?.length ? [seeSets] : []),
        );
    case "apps":
      return appsReply(context);
    case "admin":
      return text("พิมพ์คำถามไว้ในแชทนี้ได้เลย ร้านจะเข้ามาตอบ");
    case "phone":
      return shop.phone ? text(`โทรหาร้านได้ที่ ${shop.phone}`) : notSet("เบอร์โทร");
    case "map":
      if (!shop.mapUrl && !shop.address) return notSet("แผนที่");
      return text([shop.address && `ที่อยู่ร้าน ${shop.address}`, shop.mapUrl && `แผนที่ร้าน ${shop.mapUrl}`].filter(Boolean).join("\n"), seeContact(context));
    case "hours":
      return shop.hours ? text(shop.hours, seeContact(context), seeMenu) : notSet("เวลาเปิด");
    case "how":
      return text(
        "วิธีสั่ง\n1. เลือกเมนูหรือเซตและจำนวนกล่อง\n2. ส่งตำแหน่ง วัน และเวลาที่อยากรับ\n" +
          `3. รอร้านยืนยันเมนู พื้นที่ และเวลาส่ง แล้วค่อยชำระเงิน\n${feeTerms(context)}`,
        seeMenu, uri("สั่งบนเว็บไซต์", shopLink(context)), uri("คำถามที่พบบ่อย", shopLink(context, "", "faq")),
      );
    case "faq":
      // The answers live on the website (app/shop/faq.ts), so LINE and the web never say different things.
      return text(
        `คำถามที่พบบ่อย เช่น สั่งขั้นต่ำ ค่าส่ง พื้นที่ส่ง วันเวลารับ และวิธีชำระเงิน อ่านได้บนเว็บไซต์ร้าน\n${feeTerms(context)}`,
        uri("อ่านคำถามที่พบบ่อย", shopLink(context, "", "faq")), seeMenu,
      );
    default:
      return null;
  }
}

// Whole-message matches only, so the bot stays quiet while a customer is
// talking to a person.
const keywords = new Map([
  ["เมนู", "menu=all"], ["ดูเมนู", "menu=all"], ["สั่งอาหาร", "menu=all"], ["menu", "menu=all"],
  ["เซต", "sets=all"], ["เซ็ต", "sets=all"], ["เซตใส่ใจ", "sets=all"], ["เซตอาหาร", "sets=all"],
  ["สั่งให้ใคร", "for=all"], ["สั่งให้ทีม", "for=all"],
  ["วิธีสั่ง", "info=how"], ["วิธีสั่งซื้อ", "info=how"],
  ["คำถาม", "info=faq"], ["คำถามที่พบบ่อย", "info=faq"], ["faq", "info=faq"],
  ["โปร", "info=promo"], ["โปรโมชั่น", "info=promo"], ["โปรโมชัน", "info=promo"],
  ["ค่าส่ง", "info=fee"], ["ส่งฟรี", "info=fee"], ["พื้นที่ส่ง", "info=area"], ["เช็กพื้นที่ส่ง", "info=area"],
  ["เวลาเปิด", "info=hours"], ["เปิดกี่โมง", "info=hours"],
  ["เบอร์โทร", "info=phone"], ["แผนที่", "info=map"], ["ที่อยู่ร้าน", "info=map"],
]);

// First words of the order text made by formatOrder in lib/shop-cart.ts.
const WEBSITE_ORDER = "สวัสดี สนใจสั่งอาหารจากร้าน";

function textReply(raw: string, context: LineContext): LineMessage[] {
  const value = raw.trim();
  const shortcut = keywords.get(value.toLowerCase());
  if (shortcut) return dataReply(shortcut, context);
  if (value.includes(WEBSITE_ORDER)) {
    if (!context.menuConfirmed) return [text("ได้รับรายการแล้ว เมนูและราคานี้เป็นตัวอย่าง รอร้านแจ้งเมนูและราคาจริงในแชทนี้", askShop)];
    return [text(
      `ได้รับรายการจากเว็บไซต์แล้ว ${waitForShop}\nส่งตำแหน่งไว้ก่อนได้เลย`,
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
  const sets = params.get("sets");
  if (sets !== null) return setsReply(sets, context);
  if (params.has("for")) return occasionsReply(context);
  const id = params.get("order");
  if (id !== null) return [quantityReply(id, context)];
  const set = params.get("orderset");
  if (set !== null) return [setOrderReply(set, context)];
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
    const { concept } = context;
    messages = [text(
      `สวัสดี ยินดีต้อนรับสู่ร้าน${context.shop.name}${concept ? ` ${concept.name}\n${concept.promise}` : ""}\n` +
        `สั่งได้ตั้งแต่ 1 กล่อง ${feeTerms(context)}\nแตะเมนูด้านล่างเพื่อเริ่มเลือกอาหาร`,
      seeMenu, ...(context.sets?.length ? [seeSets] : []), ...(context.occasions?.length ? [forWhom] : []),
      postback("วิธีสั่งซื้อ", "info=how"), postback("เช็กพื้นที่ส่ง", "info=area"),
    )];
  } else if (event.type === "postback" && isObject(event.postback) && typeof event.postback.data === "string") {
    messages = dataReply(event.postback.data, context);
  } else if (event.type === "message" && isObject(event.message)) {
    const { type, text: body } = event.message;
    if (type === "text" && typeof body === "string") messages = textReply(body, context);
    if (type === "location") messages = [text("ได้รับตำแหน่งแล้ว รอร้านยืนยันพื้นที่และเวลาส่งในแชทนี้", seeMenu, askShop)];
  }
  return messages.length ? { replyToken: event.replyToken, messages } : null;
}
