import type { LineShop } from "./line-oa";

// ข้อมูลร้านที่ LINE OA ใช้ตอบลูกค้า ช่องที่เป็น null คือร้านยังไม่ได้ยืนยัน
// เมนู ราคา และพื้นที่ส่งอยู่ใน app/shop/catalog.ts ส่วนค่าส่งอยู่ใน lib/shop-cart.ts ใช้ร่วมกับเว็บ
// บอตจะบอกลูกค้าให้ถามในแชท และจะไม่เดาข้อมูลแทนร้าน
// แก้เบอร์หรือแผนที่แล้ว ให้รัน `npm run line:menu -- --publish` อีกครั้ง
// เพราะปุ่มบนเมนูจะเปลี่ยนจากตอบข้อความเป็นโทรออกหรือเปิดแผนที่ทันที
export const lineShop: LineShop = {
  name: "ลับแล",
  phone: "092-260-6466",
  mapUrl: "https://maps.app.goo.gl/BXBwicpciC3CcZnn9",
  address:
    "แกรนด์วิว แมนชั่น 18/119 ซอยพหลโยธิน 34 แยก 1 ถนนพหลโยธิน แขวงเสนานิคม เขตจตุจักร กรุงเทพมหานคร 10900",
  // ยังไม่รู้วันหยุดและเวลาปิดรับออเดอร์ รู้แล้วเติมต่อท้าย
  hours: "เปิด 10.00–23.00 น.",
  promotion: null, // ใส่เฉพาะโปรที่ใช้ได้จริง และล้างเป็น null เมื่อหมดโปร
  apps: [
    { name: "LINE MAN", url: null },
    { name: "Grab Food", url: null },
    { name: "ShopeeFood", url: null },
  ],
};
