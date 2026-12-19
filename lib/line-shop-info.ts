import type { LineShop } from "./line-oa";

// ข้อมูลร้านที่ LINE OA ใช้ตอบลูกค้า ช่องที่เป็น null คือร้านยังไม่ได้ยืนยัน
// บอตจะบอกลูกค้าให้ถามในแชท และจะไม่เดาข้อมูลแทนร้าน
// แก้เบอร์หรือแผนที่แล้ว ให้รัน `npm run line:menu -- --publish` อีกครั้ง
// เพราะปุ่มบนเมนูจะเปลี่ยนจากตอบข้อความเป็นโทรออกหรือเปิดแผนที่ทันที
export const lineShop: LineShop = {
  name: "ลับแล",
  phone: null, // เช่น "0812345678"
  mapUrl: null, // ลิงก์แชร์จาก Google Maps
  hours: null, // เช่น "ทุกวัน 9.00–18.00 น. ปิดรับออเดอร์ 17.00 น."
  deliveryFee: null, // เช่น "3 กม. แรกส่งฟรี หลังจากนั้นกม. ละ 10 บาท"
  promotion: null, // ใส่เฉพาะโปรที่ใช้ได้จริง และล้างเป็น null เมื่อหมดโปร
  location: null, // พิกัดร้าน เช่น { latitude: 13.75, longitude: 100.5 }
  radiusKm: null, // ระยะส่งไกลสุด นับเป็นเส้นตรง
  apps: [
    { name: "LINE MAN", url: null },
    { name: "Grab Food", url: null },
    { name: "ShopeeFood", url: null },
  ],
};
