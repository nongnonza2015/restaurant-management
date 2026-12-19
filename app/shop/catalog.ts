import type { Product } from "@/lib/shop-cart";

// What the storefront (/shop) and the LINE OA show customers. Only customer-facing facts live here: recipes and
// costs stay in lib/starter-menu.ts, which is for staff only and must never be imported by /shop.
// Names, prices (the direct-sale price), calories and protein are checked against lib/starter-menu.ts by
// lib/shop-catalog.test.mts, so a change of recipe or price must be made in both places.

export const EXTRAS = "เพิ่มเติม";
export type Category = "ไก่" | "หมู" | "ทะเล" | "สลัด" | "ผัก / ไข่" | typeof EXTRAS;

export type Dish = Product & {
  /** The recipe code in the back office (menu_recipes.recipe_code). */
  code: string;
  category: Category;
  description: string;
  /** Approximate kcal and grams of protein in one box (one portion for an extra), worked out from the recipe. */
  kcal: number;
  protein: number;
  /** The picture is a drawing, not a photo of the dish. */
  illustration?: true;
  featured?: true;
};

// Only publish customer-facing information here. Never pass recipe rows to the client.
export const logo: string | null = null;
export const zones = ["เกษตร", "พหลโยธิน", "เกษตร–นวมินทร์"];
/** Short names for links, e.g. /shop?category=chicken#menu (the LINE OA links to them too). */
export const categorySlugs: Record<Category, string> = {
  "ไก่": "chicken", "หมู": "pork", "ทะเล": "seafood", "สลัด": "salad", "ผัก / ไข่": "veg", [EXTRAS]: "extras",
};
export const categoryBySlug = (slug: string | null | undefined) =>
  (Object.keys(categorySlugs) as Category[]).find((category) => categorySlugs[category] === slug);

/** Times a customer may ask for. The shop confirms the real time in LINE. */
export const deliverySlots = ["11:00–12:00", "12:00–13:00", "13:00–15:00", "17:00–19:00"];

export const menu: Dish[] = [
  // ไก่
  {
    id: "kaprao-chicken", code: "LL-M01", category: "ไก่", name: "ข้าวกะเพราไก่สับ ไข่ดาว", price: 85, kcal: 570, protein: 38,
    illustration: true,
    description: "อกไก่สับผัดกะเพรากับพริกกระเทียม หอมใบกะเพรา กินกับข้าวหอมมะลิผสมไรซ์เบอร์รี่ ไข่ดาว และผักลวกข้างกล่อง",
  },
  {
    id: "curry-chicken", code: "LL-M04", category: "ไก่", name: "ข้าวผัดพริกแกงไก่ ถั่วฝักยาว", price: 79, kcal: 500, protein: 33,
    illustration: true,
    description: "อกไก่หมักนุ่มผัดพริกแกงกับถั่วฝักยาวกรอบ ๆ ราดข้าวผสมไรซ์เบอร์รี่ รสจัดจ้านแบบร้านข้าวแกง แต่ไม่มันเยิ้ม",
  },
  {
    id: "pepper-chicken", code: "LL-M06", category: "ไก่", name: "ข้าวอกไก่ย่างพริกไทยดำ ไข่ต้ม", price: 95, kcal: 570, protein: 41,
    featured: true,
    description: "อกไก่หมักย่างฉ่ำราดซอสพริกไทยดำ คู่ไข่ต้มและผักลวก โปรตีนแน่น รสชาติกินง่าย",
  },
  {
    id: "grilled-chicken", code: "LL-M09", category: "ไก่", name: "ข้าวไก่ย่างจิ้มแจ่ว", price: 89, kcal: 490, protein: 34,
    illustration: true,
    description: "อกไก่ย่างหอม ๆ จิ้มแจ่วมะขามเปรี้ยวเผ็ด หอมข้าวคั่ว กินกับผักลวกและแตงกวา",
  },
  {
    id: "fried-rice-chicken", code: "LL-M12", category: "ไก่", name: "ข้าวผัดไก่", price: 79, kcal: 630, protein: 33,
    illustration: true,
    description: "ข้าวผัดไข่หอมกระทะกับอกไก่ แครอท หอมใหญ่ และต้นหอม เสิร์ฟพร้อมแตงกวา",
  },

  // หมู
  {
    id: "kaprao-pork", code: "LL-M02", category: "หมู", name: "ข้าวกะเพราหมูสับ ไข่ดาว", price: 89, kcal: 620, protein: 35,
    featured: true,
    description: "หมูสับมันน้อยผัดกะเพราพริกกระเทียม โปะไข่ดาว พร้อมข้าวผสมไรซ์เบอร์รี่และผักลวกข้างกล่อง",
  },
  {
    id: "curry-pork", code: "LL-M05", category: "หมู", name: "ข้าวผัดพริกแกงหมู ถั่วฝักยาว", price: 89, kcal: 560, protein: 25,
    illustration: true,
    description: "สันคอหมูหมักนุ่มผัดพริกแกงกับถั่วฝักยาว ราดข้าวผสมไรซ์เบอร์รี่ รสเข้มข้น หอมพริกแกง",
  },
  {
    id: "garlic-pork", code: "LL-M07", category: "หมู", name: "ข้าวหมูกระเทียมพริกไทย ไข่ดาว", price: 95, kcal: 680, protein: 32,
    illustration: true,
    description: "หมูหมักรากผักชีกระเทียมพริกไทย ผัดหอม ๆ โรยกระเทียมเจียว คู่ไข่ดาว แตงกวา และผักลวก",
  },
  {
    id: "grilled-pork", code: "LL-M08", category: "หมู", name: "ข้าวหมูย่างจิ้มแจ่ว", price: 99, kcal: 560, protein: 27,
    description: "สันคอหมูย่างขอบเกรียม จิ้มแจ่วมะขามข้าวคั่ว กินกับผักลวกและแตงกวา",
  },
  {
    id: "larb-pork", code: "LL-M10", category: "หมู", name: "ข้าวลาบหมู ไข่ต้ม", price: 95, kcal: 560, protein: 35,
    illustration: true,
    description: "ลาบหมูสับรสจัด หอมข้าวคั่ว กินกับกะหล่ำสด แตงกวา และไข่ต้ม",
  },

  // ทะเล
  {
    id: "kaprao-shrimp", code: "LL-M03", category: "ทะเล", name: "ข้าวกะเพรากุ้ง ไข่ดาว", price: 119, kcal: 490, protein: 25,
    illustration: true,
    description: "กุ้งขาวผัดกะเพราพริกสดไฟแรง เนื้อเด้ง คู่ไข่ดาวและผักลวกข้างกล่อง",
  },
  {
    id: "fried-rice-shrimp", code: "LL-M13", category: "ทะเล", name: "ข้าวผัดกุ้ง", price: 115, kcal: 560, protein: 26,
    description: "ข้าวผัดไข่กับกุ้งขาว แครอท หอมใหญ่ และต้นหอม ผัดแห้งร่วน เสิร์ฟพร้อมแตงกวา",
  },

  // ผักเยอะ
  {
    id: "chicken-salad", code: "LL-M11", category: "สลัด", name: "สลัดกะหล่ำไก่ย่าง น้ำแจ่วมะขาม", price: 99, kcal: 350, protein: 41,
    illustration: true,
    description: "กะหล่ำซอยกรอบ แครอท แตงกวา ไข่ต้ม กับอกไก่ย่างชิ้นหนา ราดน้ำแจ่วมะขามแทนน้ำสลัดครีม ไม่มีข้าว",
  },
  {
    id: "veg-stir-fry", code: "LL-M14", category: "ผัก / ไข่", name: "ข้าวผัดผักรวม ไข่ดาว", price: 75, kcal: 460, protein: 14,
    illustration: true,
    description: "กะหล่ำ แครอท ถั่วฝักยาวผัดไฟแรง กรอบหวานตามธรรมชาติ ราดข้าวพร้อมไข่ดาว อิ่มเบา ๆ ราคาสบาย",
  },

  // ของเพิ่ม: ใส่ในกล่องเดียวกับเมนูหลัก จึงสั่งได้เมื่อมีข้าวกล่องในตะกร้าแล้ว
  {
    id: "add-egg", code: "LL-A01", category: EXTRAS, name: "เพิ่มไข่ดาว / ไข่ต้ม", price: 15, kcal: 110, protein: 6, extra: true,
    illustration: true, description: "ไข่ไก่ 1 ฟอง ใส่ในกล่องเดียวกัน ฝากบอกครัวได้ว่าเอาไข่ดาวหรือไข่ต้ม",
  },
  {
    id: "add-rice", code: "LL-A02", category: EXTRAS, name: "เพิ่มข้าว", price: 10, kcal: 170, protein: 3, extra: true,
    illustration: true, description: "ข้าวหอมมะลิผสมไรซ์เบอร์รี่เพิ่มราว 100 กรัม ใส่ในกล่องเดียวกัน",
  },
  {
    id: "add-chicken", code: "LL-A03", category: EXTRAS, name: "เพิ่มอกไก่ย่าง", price: 29, kcal: 120, protein: 17, extra: true,
    illustration: true, description: "อกไก่หมักย่างเพิ่มราว 60 กรัม ใส่ในกล่องเดียวกัน",
  },
];

/** The boxes, without the extras: what LINE shows and what a set or the budget planner may contain. */
export const boxes = menu.filter((dish) => !dish.extra);
export const extras = menu.filter((dish) => dish.extra);

// Keep the sample disclosure visible until the shop has checked its menu and prices.
export const menuConfirmed = false;
