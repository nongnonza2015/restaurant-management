import type { Product } from "@/lib/shop-cart";

export type Dish = Product & {
  category: "ไก่" | "หมู" | "ทะเล" | "สลัด";
  description: string;
  featured?: boolean;
};

// Only publish customer-facing information here. Never pass recipe rows to the client.
export const logo: string | null = null;
export const zones = ["เกษตร", "พหลโยธิน", "เกษตร–นวมินทร์"];
export const menu: Dish[] = [
  {
    id: "chicken", category: "ไก่", name: "ข้าวอกไก่ย่างพริกไทยดำ", price: 89,
    description: "อกไก่ย่างหอมพริกไทยดำ กินคู่ข้าวไรซ์เบอร์รี ไข่ต้ม บรอกโคลี และมะเขือเทศ", featured: true,
  },
  {
    id: "salmon", category: "ทะเล", name: "ข้าวแซลมอนเทอริยากิ", price: 159,
    description: "แซลมอนย่างซอสเทอริยากิหวานเค็ม โรยงาหอม ๆ พร้อมข้าวกล้องและถั่วแระญี่ปุ่น",
  },
  {
    id: "basil", category: "หมู", name: "ข้าวกะเพราหมูสับไข่ดาว", price: 79,
    description: "หมูสับผัดพริกสด เผ็ดหอมใบกะเพรา โปะไข่ดาวขอบกรอบบนข้าวกล้อง",
  },
  {
    id: "salad", category: "สลัด", name: "สลัดอกไก่ย่าง", price: 85,
    description: "อกไก่ย่างกับผักสลัดกรอบ ๆ ไข่ต้ม และข้าวโพด ราดน้ำสลัดงาหอมมัน",
  },
  {
    id: "pork", category: "หมู", name: "ข้าวหมูย่างจิ้มแจ่ว", price: 95,
    description: "หมูย่างหั่นชิ้นกับน้ำจิ้มแจ่วเปรี้ยวเผ็ด กินคู่ข้าวไรซ์เบอร์รีและผักสด",
  },
  {
    id: "shrimp", category: "ทะเล", name: "ข้าวผัดกุ้ง", price: 99,
    description: "ข้าวผัดไข่หอมกระทะ ใส่กุ้ง ต้นหอม และแครอต เสิร์ฟพร้อมแตงกวากับมะนาว",
  },
];

// Keep the sample disclosure visible until the shop has checked its menu and prices.
export const menuConfirmed = false;
