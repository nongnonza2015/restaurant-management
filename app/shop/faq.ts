// Short answers for the storefront's "คำถามที่พบบ่อย". Every answer is a rule the shop has already set or a feature the
// page really has: nothing about payment cut-off, storage or reheating until the owner confirms it (HANDOVER).
// The numbers come in as arguments so they always match the cart. Plain data without runtime imports, so
// node --test can load it (lib/shop-catalog.test.mts checks the wording rules here too).

export type FaqFacts = {
  fee: number;
  freeBoxes: number;
  zones: readonly string[];
  slots: readonly string[];
  days: number;
};

export function faq({ fee, freeBoxes, zones, slots, days }: FaqFacts) {
  return [
    {
      question: "สั่งขั้นต่ำกี่กล่อง ค่าส่งเท่าไร",
      answer: `สั่งได้ตั้งแต่ 1 กล่อง ค่าส่ง ${fee} บาทต่อออเดอร์ สั่งครบ ${freeBoxes} กล่องส่งฟรี นับเฉพาะข้าวกล่อง ของเพิ่มอย่างไข่หรือข้าวไม่นับ`,
    },
    {
      question: "ส่งถึงที่ไหนบ้าง",
      answer: `ส่งย่าน${zones.join(" • ")} ถ้าไม่แน่ใจว่าอยู่ในพื้นที่ไหม ทักถามร้านใน LINE ก่อนสั่งได้`,
    },
    {
      question: "สั่งล่วงหน้าหรือเลือกเวลารับได้ไหม",
      answer: `เลือกวันได้ล่วงหน้า ${days} วัน และเลือกช่วง ${slots.join(", ")} ร้านจะยืนยันเวลาส่งจริงในแชท`,
    },
    {
      question: "จ่ายเงินอย่างไร",
      answer: "ยังไม่ต้องจ่ายบนเว็บ ส่งรายการทาง LINE แล้วร้านจะแจ้งยอดและวิธีชำระเงินหลังยืนยันเมนูกับเวลาส่ง",
    },
    {
      question: "ขอไม่เผ็ด ลดเค็ม หรือแยกน้ำจิ้มได้ไหม",
      answer: "พิมพ์ในช่อง “ฝากบอกครัว” หรือกดข้อความที่ใช้บ่อยตอนสั่ง ร้านจะตอบในแชทว่าทำให้ได้ไหม",
    },
    {
      question: "แคลอรีและโปรตีนแม่นแค่ไหน",
      answer: "เป็นค่าประมาณที่คำนวณจากปริมาณวัตถุดิบในสูตรของร้าน ไม่ใช่ผลวิเคราะห์จากห้องแล็บ ใช้ดูคร่าว ๆ เพื่อเลือกมื้อ",
    },
    {
      question: "เซตเน้นผิวใสหรือเสริมกล้ามเนื้อได้ผลจริงไหม",
      answer: "ไม่การันตีผล แต่ละเซตบอกว่ามีส่วนผสมอะไรและส่วนผสมนั้นช่วยอะไรโดยทั่วไป ผลจริงขึ้นกับมื้ออื่น การนอน การออกกำลังกาย และร่างกายของแต่ละคน",
    },
    {
      question: "สั่งรวมกับเพื่อนแล้วแยกกันจ่ายได้ไหม",
      answer: "ได้ ใส่ทุกกล่องในตะกร้าเดียว แล้วกด “แยกยอดให้เพื่อน” ระบบคิดราคาตามเมนูของแต่ละคนและหารค่าส่งให้ คัดลอกไปส่งในกลุ่มได้เลย",
    },
    {
      question: "อยากสั่งชุดเดิมซ้ำบ่อย ๆ",
      answer: "ในตะกร้ากด “บันทึกเป็นชุดประจำ” ครั้งหน้ากดใส่ตะกร้าได้ทันที ชุดประจำเก็บไว้ในเครื่องนี้เท่านั้น",
    },
  ];
}
