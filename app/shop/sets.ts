// Sets and "who is it for", in one place for the storefront (/shop) and the LINE OA (lib/line-oa.ts).
// Concept: "ข้าวที่ใส่ใจคุณ" — ordering for yourself is caring for yourself, for the team is a boss who cares, for
// the family's elders is caring for them — and "คิดเรื่องกินมันเหนื่อย ให้เราเต็มใจคิดแทนคุณ".
//
// Health wording rules (owner's instruction, 19 Dec 2026): a set may be named after a goal, but it must say which
// ingredient it has and what that ingredient does in general, and say in brackets that the result is not
// guaranteed. Never promise to treat, cure or prevent anything, and never claim an ingredient the kitchen does not
// really use: every ingredient named here is in the recipes of the set's dishes (checked by lib/shop-catalog.test.mts).
// Plain data without runtime imports, so node --test can load it.

export const CONCEPT = {
  name: "ข้าวที่ใส่ใจคุณ",
  promise: "คิดเรื่องกินมันเหนื่อย ให้เราเต็มใจคิดแทนคุณ",
};

export type MealSet = {
  /** Used in links: /shop?set=<id>#sets. */
  id: string;
  name: string;
  /** What the set is for, shown as a badge. */
  goal: string;
  pitch: string;
  /** Dish ids from app/shop/catalog.ts and how many boxes of each. */
  dishes: [id: string, quantity: number][];
  /**
   * "ส่วนผสมนี้ ช่วยเรื่องนี้": `found` says where it is, `why` what it does in general. `keys` are the ingredient
   * keys in lib/starter-menu.ts: the test checks that each one is in at least one dish of the set.
   */
  ingredients: { name: string; found: string; why: string; keys: string[] }[];
  /** Shown in brackets under the benefits. */
  disclaimer: string;
  /** Suggested for the "ฝากบอกครัว" note when this set is added. */
  note?: string;
};

export const SETS: MealSet[] = [
  {
    id: "protein",
    name: "เซตโปรตีนแน่น",
    goal: "เน้นเสริมสร้างกล้ามเนื้อ",
    pitch: "5 กล่องสำหรับวันทำงาน โปรตีนราว 34–41 กรัมต่อกล่อง จากอกไก่ ไข่ และหมูสับมันน้อย",
    dishes: [["pepper-chicken", 1], ["kaprao-chicken", 1], ["grilled-chicken", 1], ["chicken-salad", 1], ["larb-pork", 1]],
    ingredients: [
      { name: "อกไก่", found: "ทุกกล่องที่เป็นไก่", why: "โปรตีนสูง ไขมันต่ำ โปรตีนช่วยเสริมสร้างและซ่อมแซมส่วนที่สึกหรอของร่างกาย รวมถึงกล้ามเนื้อ", keys: ["chicken"] },
      { name: "ไข่ไก่", found: "ไข่ต้มและไข่ดาว", why: "โปรตีนคุณภาพดี มีกรดอะมิโนจำเป็นครบ", keys: ["egg"] },
      { name: "หมูสับมันน้อย", found: "ลาบหมู", why: "ได้โปรตีนจากเนื้อสัตว์อีกชนิด ไม่ต้องกินไก่ทุกวัน", keys: ["pork_mince"] },
    ],
    disclaimer: "ไม่การันตีผล กล้ามเนื้อจะเพิ่มได้ต้องออกกำลังกายและพักผ่อนให้พอด้วย และขึ้นกับร่างกายของแต่ละคน",
  },
  {
    id: "glow",
    name: "เซตผักสีสด",
    goal: "เน้นผิวใส",
    pitch: "5 กล่องที่มีผักเยอะ ทั้งกะหล่ำสด แครอท และถั่วฝักยาว คู่โปรตีนจากไก่และไข่",
    dishes: [["chicken-salad", 1], ["larb-pork", 1], ["veg-stir-fry", 1], ["curry-chicken", 1], ["pepper-chicken", 1]],
    ingredients: [
      { name: "กะหล่ำปลีสด", found: "สลัดและลาบ", why: "มีวิตามินซี ซึ่งร่างกายใช้ในการสร้างคอลลาเจน ส่วนประกอบสำคัญของผิว", keys: ["cabbage"] },
      { name: "แครอท", found: "สลัด ผัดผัก และผักข้างกล่อง", why: "มีเบต้าแคโรทีน ร่างกายเปลี่ยนเป็นวิตามินเอ ซึ่งช่วยให้ผิวมีสุขภาพดี", keys: ["carrot"] },
      { name: "ถั่วฝักยาว", found: "ผัดพริกแกงและผัดผัก", why: "มีใยอาหารและวิตามินซี", keys: ["long_bean"] },
      { name: "อกไก่และไข่", found: "เกือบทุกกล่อง", why: "โปรตีนเป็นวัตถุดิบที่ร่างกายใช้สร้างเนื้อเยื่อ รวมถึงผิว", keys: ["chicken", "egg"] },
    ],
    disclaimer: "ไม่การันตีผล ผิวขึ้นกับหลายอย่าง เช่น การนอน น้ำดื่ม แดด และพันธุกรรม อาหารเป็นเพียงส่วนหนึ่ง",
  },
  {
    id: "light",
    name: "เซตอิ่มเบา",
    goal: "เน้นพลังงานไม่สูง",
    pitch: "5 กล่อง พลังงานราว 350–500 กิโลแคลอรีต่อกล่อง ผักเยอะ อิ่มแต่ไม่หนักท้อง",
    dishes: [["chicken-salad", 1], ["veg-stir-fry", 1], ["grilled-chicken", 1], ["kaprao-shrimp", 1], ["curry-chicken", 1]],
    ingredients: [
      { name: "กะหล่ำ แครอท ถั่วฝักยาว แตงกวา", found: "ทุกกล่องในเซต", why: "ใยอาหารช่วยให้อิ่มนานและช่วยการขับถ่าย", keys: ["cabbage", "carrot", "long_bean", "cucumber"] },
      { name: "อกไก่และกุ้ง", found: "4 ใน 5 กล่อง", why: "โปรตีนสูงแต่ไขมันต่ำ", keys: ["chicken", "shrimp"] },
      { name: "น้ำจิ้มแจ่วมะขาม", found: "สลัดและไก่ย่าง", why: "ใช้แทนน้ำสลัดครีม รสจัดแต่ไขมันน้อยกว่า", keys: ["tamarind"] },
    ],
    disclaimer: "ไม่การันตีผลเรื่องน้ำหนัก ขึ้นกับอาหารทั้งวันและการใช้พลังงานของแต่ละคน",
  },
  {
    id: "week",
    name: "เซตไม่ต้องคิด 5 วัน",
    goal: "ให้เราคิดแทน",
    pitch: "จันทร์ถึงศุกร์ไม่ซ้ำ ไก่ หมู กุ้ง สลับกัน แค่สั่งครั้งเดียวแล้วบอกวันที่อยากรับ",
    dishes: [["kaprao-chicken", 1], ["grilled-pork", 1], ["fried-rice-shrimp", 1], ["curry-chicken", 1], ["larb-pork", 1]],
    ingredients: [
      { name: "ไก่ หมู กุ้ง ไข่ และผัก", found: "สลับกันทั้งสัปดาห์", why: "กินหลากหลายในสัปดาห์เดียว ได้สารอาหารหลายกลุ่มกว่ากินเมนูเดิมทุกวัน", keys: ["chicken", "pork_neck", "pork_mince", "shrimp", "egg", "cabbage"] },
      { name: "ข้าวหอมมะลิผสมไรซ์เบอร์รี่", found: "ทุกกล่อง", why: "ไรซ์เบอร์รี่มีใยอาหารมากกว่าข้าวขาว", keys: ["rice", "riceberry"] },
    ],
    disclaimer: "ไม่การันตีผลด้านสุขภาพ เซตนี้จัดให้กินหลากหลายโดยไม่ต้องคิดเอง",
  },
  {
    id: "elders",
    name: "เซตผู้ใหญ่ที่บ้าน",
    goal: "รสกลมกล่อม เคี้ยวง่าย",
    pitch: "ข้าวผัดนุ่ม ๆ กับผัดผักสุก 3 กล่อง ฝากบอกครัวได้ว่าขอไม่เผ็ด",
    dishes: [["fried-rice-chicken", 1], ["fried-rice-shrimp", 1], ["veg-stir-fry", 1]],
    ingredients: [
      { name: "ข้าวผัดและผักผัดสุก", found: "ทุกกล่องในเซต", why: "เนื้อนุ่ม เคี้ยวง่ายกว่าผักสดและเนื้อย่าง", keys: ["rice", "cabbage"] },
      { name: "ไข่ อกไก่ และกุ้ง", found: "ไข่ทุกกล่อง อกไก่และกุ้งในข้าวผัด", why: "โปรตีนเนื้อนุ่ม ช่วยเสริมสร้างและซ่อมแซมส่วนที่สึกหรอของร่างกาย", keys: ["egg", "chicken", "shrimp"] },
    ],
    disclaimer: "ไม่การันตีว่าเหมาะกับทุกคน ถ้าผู้ใหญ่ต้องคุมเค็ม คุมน้ำตาล หรือมีโรคประจำตัว ฝากบอกครัวและรอร้านยืนยันก่อนสั่ง",
    note: "ขอรสไม่เผ็ด ลดเค็ม",
  },
];

export type Occasion = {
  id: "self" | "team" | "elders";
  /** Who the order is for. */
  who: string;
  /** The kind of care it shows. */
  care: string;
  text: string;
  /** What the button does: show the sets, open the team planner, or add one set. */
  action: { kind: "sets" } | { kind: "planner" } | { kind: "set"; id: string };
  button: string;
};

export const OCCASIONS: Occasion[] = [
  {
    id: "self", who: "สั่งให้ตัวเอง", care: "ใส่ใจตัวเอง",
    text: "วันงานยุ่งแค่ไหนก็กินดีได้ เลือกเองทีละกล่อง หรือให้เราจัดเซตตามที่อยากดูแล",
    action: { kind: "sets" }, button: "ดูเซตใส่ใจ",
  },
  {
    id: "team", who: "สั่งให้ทีม", care: "หัวหน้าที่ใส่ใจลูกน้อง",
    text: "บอกจำนวนคนกับงบ เราจัดเมนูไม่ซ้ำให้ทั้งทีม ส่งที่เดียวค่าส่งครั้งเดียว แล้วแยกยอดหารค่าส่งให้ด้วย",
    action: { kind: "planner" }, button: "จัดชุดให้ทีม",
  },
  {
    id: "elders", who: "สั่งให้ผู้ใหญ่ที่บ้าน", care: "ใส่ใจญาติผู้ใหญ่",
    text: "เมนูรสกลมกล่อม เคี้ยวง่าย ฝากบอกครัวว่าขอไม่เผ็ดหรือลดเค็มได้",
    action: { kind: "set", id: "elders" }, button: "ใส่เซตผู้ใหญ่ลงตะกร้า",
  },
];

type Priced = { id: string; price: number; kcal?: number; protein?: number };

/** The set's dishes found on the menu, in the set's order. */
export function setLines<T extends Priced>(set: MealSet, menu: readonly T[]) {
  return set.dishes.flatMap(([id, quantity]) => {
    const dish = menu.find((item) => item.id === id);
    return dish ? [{ dish, quantity }] : [];
  });
}

/** Price of the whole set (the sum of its boxes, no discount), and its average kcal and protein per box. */
export function setSummary<T extends Priced>(set: MealSet, menu: readonly T[]) {
  const lines = setLines(set, menu);
  const boxes = lines.reduce((sum, line) => sum + line.quantity, 0);
  const sum = (pick: (dish: T) => number) => lines.reduce((total, { dish, quantity }) => total + pick(dish) * quantity, 0);
  return {
    lines,
    boxes,
    total: sum((dish) => dish.price),
    kcal: boxes ? Math.round(sum((dish) => dish.kcal ?? 0) / boxes / 10) * 10 : 0,
    protein: boxes ? Math.round(sum((dish) => dish.protein ?? 0) / boxes) : 0,
  };
}

export const findSet = (id: string | null | undefined) => SETS.find((set) => set.id === id);
