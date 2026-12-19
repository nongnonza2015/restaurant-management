// The "everyday healthy" menu set: ordinary Thai dishes on better ingredients (rice bran oil, Royal Project
// vegetables, keto seasonings), designed so that a few things are bought, stored and prepared for many menus.
//
// STAFF ONLY. This file holds recipes and costs: never import it from the public storefront (/shop).
// Prices are estimates looked up in December 2026 and replaced by the shop's own receipts as soon as there are any.
import type { MenuSet, SetLine } from "./menu-set";

/** The same word as EXTRAS_CATEGORY in true-cost.ts (checked by a unit test). */
export const EXTRAS = "เพิ่มเติม";
const PREP = "ส่วนผสมกลาง";
const BOXED: SetLine[] = [["box", 1], ["cutlery", 1]];

export const STARTER_MENU: MenuSet = {
  ingredients: [
    // ข้าว
    { key: "rice", name: "ข้าวหอมมะลิ", aliases: ["ข้าวสาร", "ข้าวสารหอมมะลิ"], unit: "g", group: "ข้าว", price: 217, pack: 5000,
      source: "เบญจรงค์ 5 กก. 217 บาท Makro PRO", nutrition: { calories_kcal: 365, protein_g: 7.13, carbohydrate_g: 79.95, fat_g: 0.66, sodium_mg: 5 } },
    { key: "riceberry", name: "ข้าวไรซ์เบอร์รี่", aliases: ["ไรซ์เบอร์รี่", "ข้าวไรซ์เบอร์รี"], unit: "g", group: "ข้าว", price: 350, pack: 5000,
      source: "5 กก. 350 บาท ร้านข้าวออนไลน์ เป็นราคาเก่า ควรเช็กใหม่", nutrition: { calories_kcal: 370, protein_g: 7.94, carbohydrate_g: 77.24, fat_g: 2.92, sodium_mg: 7 } },

    // เนื้อสัตว์และไข่
    { key: "chicken", name: "อกไก่", aliases: ["อกไก่สด", "เนื้ออกไก่", "อกไก่ลอกหนัง"], unit: "g", group: "เนื้อสัตว์", price: 87.5, pack: 1000, yield: 95, days: 3,
      source: "กก.ละ 87.5 บาท กรมการค้าภายใน 19 ธ.ค.", nutrition: { calories_kcal: 120, protein_g: 22.5, carbohydrate_g: 0, fat_g: 2.62, sodium_mg: 45 } },
    { key: "pork_mince", name: "หมูสับมันน้อย", aliases: ["หมูสับ", "หมูบด", "หมูบดมันน้อย"], unit: "g", group: "เนื้อสัตว์", price: 132, pack: 1000, days: 2,
      source: "หมูบดมัน 10% กก.ละ 132 บาท GO Wholesale", nutrition: { calories_kcal: 167, protein_g: 19.7, carbohydrate_g: 0.3, fat_g: 10, sodium_mg: 62 } },
    { key: "pork_neck", name: "สันคอหมู", aliases: ["หมูสันคอ"], unit: "g", group: "เนื้อสัตว์", price: 131, pack: 1000, yield: 95, days: 3,
      source: "กก.ละ 131 บาท Makro PRO 19 ธ.ค.", nutrition: { calories_kcal: 190, protein_g: 17.4, carbohydrate_g: 0, fat_g: 12.4, sodium_mg: 60 } },
    { key: "shrimp", name: "กุ้งขาว", aliases: ["กุ้ง", "กุ้งสด", "กุ้งขาวสด"], unit: "g", group: "เนื้อสัตว์", price: 220, pack: 1000, yield: 52, days: 2,
      source: "กุ้งทั้งตัว กก.ละ 220 บาท Makro PRO แกะแล้วเหลือราว 52%", nutrition: { calories_kcal: 85, protein_g: 20.1, carbohydrate_g: 0, fat_g: 0.51, sodium_mg: 119 } },
    { key: "egg", name: "ไข่ไก่", aliases: ["ไข่", "ไข่ไก่เบอร์ 3", "ไข่ไก่เบอร์ 2"], unit: "pcs", group: "เนื้อสัตว์", price: 142.5, pack: 30, days: 14,
      source: "เบอร์ 3 ฟองละ 4.75 บาท ตลาดสี่มุมเมือง", nutrition: { calories_kcal: 143, protein_g: 12.56, carbohydrate_g: 0.72, fat_g: 9.51, sodium_mg: 142, grams_per_piece: 50 } },

    // ผัก
    { key: "cabbage", name: "กะหล่ำปลี โครงการหลวง", aliases: ["กะหล่ำปลี", "กะหล่ำปลีโครงการหลวง"], unit: "g", group: "ผัก", price: 59, pack: 1000, yield: 85, days: 14,
      source: "กก.ละ 59 บาท Tops", nutrition: { calories_kcal: 25, protein_g: 1.28, carbohydrate_g: 5.8, fat_g: 0.1, sodium_mg: 18 } },
    { key: "carrot", name: "แครอท โครงการหลวง", aliases: ["แครอท", "แครอต", "แครอทโครงการหลวง"], unit: "g", group: "ผัก", price: 35, pack: 300, yield: 85, days: 14,
      source: "300 กรัม 35 บาท Tops", nutrition: { calories_kcal: 41, protein_g: 0.93, carbohydrate_g: 9.58, fat_g: 0.24, sodium_mg: 69 } },
    { key: "long_bean", name: "ถั่วฝักยาว", aliases: [], unit: "g", group: "ผัก", price: 80, pack: 1000, yield: 92, days: 5,
      source: "ค่ากลางระหว่างตลาดไท กก.ละ 30-40 กับ Lotus's 129 บาท", nutrition: { calories_kcal: 47, protein_g: 2.8, carbohydrate_g: 8.35, fat_g: 0.4, sodium_mg: 4 } },
    { key: "cucumber", name: "แตงกวา", aliases: [], unit: "g", group: "ผัก", price: 35, pack: 1000, yield: 92, days: 5,
      source: "ตลาดไท กก.ละ 20-25 บาท คูณ 1.5 เผื่อซื้อปลีก", nutrition: { calories_kcal: 15, protein_g: 0.65, carbohydrate_g: 3.63, fat_g: 0.11, sodium_mg: 2 } },
    { key: "onion", name: "หอมหัวใหญ่", aliases: ["หอมใหญ่"], unit: "g", group: "ผัก", price: 49, pack: 1000, yield: 88, days: 21,
      source: "ตลาดไท กก.ละ 32.5 บาท คูณ 1.5 เผื่อซื้อปลีก", nutrition: { calories_kcal: 40, protein_g: 1.1, carbohydrate_g: 9.34, fat_g: 0.1, sodium_mg: 4 } },
    { key: "basil", name: "ใบกะเพรา", aliases: ["กะเพรา", "ใบกระเพรา"], unit: "g", group: "ผัก", price: 15, pack: 150, yield: 60, days: 3,
      source: "150 กรัม 15 บาท Makro PRO เด็ดแล้วเหลือราว 60%", nutrition: { calories_kcal: 23, protein_g: 3.15, carbohydrate_g: 2.65, fat_g: 0.64, sodium_mg: 4 } },
    { key: "chili", name: "พริกขี้หนู", aliases: ["พริกขี้หนูสด", "พริกสด"], unit: "g", group: "ผัก", price: 10, pack: 100, yield: 95, days: 7,
      source: "ซื้อปลีก 100 กรัมราว 10 บาท ตลาดไท กก.ละ 47.5", nutrition: { calories_kcal: 40, protein_g: 1.87, carbohydrate_g: 8.81, fat_g: 0.44, sodium_mg: 9 } },
    { key: "garlic", name: "กระเทียม", aliases: ["กระเทียมไทย", "กระเทียมจีน"], unit: "g", group: "ผัก", price: 52.5, pack: 500, yield: 85, days: 30,
      source: "กก.ละราว 105 บาท", nutrition: { calories_kcal: 149, protein_g: 6.36, carbohydrate_g: 33.06, fat_g: 0.5, sodium_mg: 17 } },
    { key: "shallot", name: "หอมแดง", aliases: [], unit: "g", group: "ผัก", price: 50, pack: 500, yield: 88, days: 30,
      source: "ตลาดไท กก.ละ 75-87.5 บาท เผื่อซื้อปลีกเป็น 100", nutrition: { calories_kcal: 72, protein_g: 2.5, carbohydrate_g: 16.8, fat_g: 0.1, sodium_mg: 12 } },
    { key: "spring_onion", name: "ต้นหอม", aliases: [], unit: "g", group: "ผัก", price: 8.5, pack: 100, yield: 85, days: 5,
      source: "ตลาดไท กก.ละ 55 บาท คูณ 1.5 เผื่อซื้อปลีก", nutrition: { calories_kcal: 32, protein_g: 1.83, carbohydrate_g: 7.34, fat_g: 0.19, sodium_mg: 16 } },
    { key: "coriander", name: "ผักชี", aliases: ["ผักชีไทย", "รากผักชี"], unit: "g", group: "ผัก", price: 16, pack: 100, yield: 85, days: 5,
      source: "ตลาดไท กก.ละ 90-120 บาท คูณ 1.5 เผื่อซื้อปลีก", nutrition: { calories_kcal: 23, protein_g: 2.13, carbohydrate_g: 3.67, fat_g: 0.52, sodium_mg: 46 } },

    // น้ำมันและเครื่องปรุง
    { key: "oil", name: "น้ำมันรำข้าว", aliases: [], unit: "ml", group: "เครื่องปรุง", price: 350, pack: 5000,
      source: "คิง 5 ลิตร 350 บาท Big C", nutrition: { calories_kcal: 813, protein_g: 0, carbohydrate_g: 0, fat_g: 92, sodium_mg: 0 } },
    { key: "oyster", name: "ซอสหอยนางรมสูตรคีโต", aliases: ["ซอสหอยนางรมคีโต"], unit: "g", group: "เครื่องปรุง", price: 84, pack: 350,
      source: "เด็กสมบูรณ์คีโต 350 กรัม 84 บาท Makro PRO" },
    { key: "soy", name: "ซีอิ๊วขาวสูตรคีโต", aliases: ["ซีอิ๊วขาวคีโต"], unit: "ml", group: "เครื่องปรุง", price: 85, pack: 300,
      source: "เด็กสมบูรณ์คีโต 300 มล. 85 บาท Makro PRO" },
    { key: "fish_sauce", name: "น้ำปลาแท้", aliases: ["น้ำปลา"], unit: "ml", group: "เครื่องปรุง", price: 27.5, pack: 700,
      source: "ทิพรส 700 มล. 27.50 บาท Lotus's" },
    { key: "erythritol", name: "อิริทริทอล (น้ำตาลคีโต)", aliases: ["อิริทริทอล", "น้ำตาลคีโต", "น้ำตาลอิริทริทอล"], unit: "g", group: "เครื่องปรุง", price: 175, pack: 1000,
      source: "1 กก. 175 บาท Chiangmai Bakermart" },
    { key: "curry_paste", name: "พริกแกงแดง", aliases: ["พริกแกงเผ็ด", "พริกแกง"], unit: "g", group: "เครื่องปรุง", price: 55, pack: 500,
      source: "น้ำใจ 500 กรัม 55 บาท Makro PRO" },
    { key: "tamarind", name: "น้ำมะขามเปียก", aliases: ["มะขามเปียก"], unit: "g", group: "เครื่องปรุง", price: 85, pack: 1000,
      source: "1 กก. 85 บาท Makro PRO" },
    { key: "pepper", name: "พริกไทยดำ", aliases: ["พริกไทย", "พริกไทยดำเม็ด"], unit: "g", group: "เครื่องปรุง", price: 175, pack: 500,
      source: "เอโร่ 500 กรัม 175 บาท Makro PRO", nutrition: { calories_kcal: 251, protein_g: 10.39, carbohydrate_g: 63.95, fat_g: 3.26, sodium_mg: 20 } },
    { key: "chili_flakes", name: "พริกป่น", aliases: [], unit: "g", group: "เครื่องปรุง", price: 185, pack: 1000,
      source: "เอโร่ 1 กก. 185 บาท Makro PRO", nutrition: { calories_kcal: 318, protein_g: 12, carbohydrate_g: 56.6, fat_g: 17.3, sodium_mg: 30 } },
    { key: "roasted_rice", name: "ข้าวคั่วป่น", aliases: ["ข้าวคั่ว"], unit: "g", group: "เครื่องปรุง", price: 65, pack: 500,
      source: "500 กรัม 59-65 บาท Makro PRO", nutrition: { calories_kcal: 370, protein_g: 6.8, carbohydrate_g: 81.7, fat_g: 0.55, sodium_mg: 5 } },

    // บรรจุภัณฑ์
    { key: "box", name: "กล่องชานอ้อย 600 มล.", aliases: ["กล่องชานอ้อย", "กล่องข้าว", "กล่องอาหาร", "กล่อง"], unit: "pcs", group: "บรรจุภัณฑ์", price: 129, pack: 50,
      source: "GRACZ 600 มล. 50 ใบ 129 บาท HomePro เช็กว่ามีฝาในตัว" },
    { key: "cutlery", name: "ชุดช้อนส้อม", aliases: ["ช้อนส้อม", "ชุดช้อนส้อมแพ็กซอง"], unit: "pcs", group: "บรรจุภัณฑ์", price: 170, pack: 100,
      source: "แพ็กซอง 100 ชุด 170 บาท Makro PRO" },
    { key: "cup", name: "ถ้วยน้ำจิ้ม 2 ออนซ์ พร้อมฝา", aliases: ["ถ้วยน้ำจิ้ม", "ถ้วยซอส", "ถ้วยซอส 2 ออนซ์"], unit: "pcs", group: "บรรจุภัณฑ์", price: 109, pack: 100,
      source: "เอโร่ 100 ชุด 109 บาท" },
  ],

  recipes: [
    // ส่วนผสมกลาง: ทำครั้งเดียว ใช้หลายเมนู
    { code: "LL-S01", name: "ข้าวสวยผสมไรซ์เบอร์รี่ (หุงสุก)", category: PREP, yield: 2200, unit: "g",
      blurb: "ข้าวหอมมะลิ 70% ไรซ์เบอร์รี่ 30% นุ่มกินง่ายแต่มีใยอาหาร ข้าวสาร 1 กก. ได้ราว 14 กล่อง",
      steps: [
        "ล้างไรซ์เบอร์รี่แล้วแช่น้ำ 30-60 นาที สะเด็ดน้ำ รวมกับหอมมะลิที่ล้างแล้ว",
        "เติมน้ำราว 1.4 ลิตร หุงจนสุก พัก 10 นาทีแล้วคนให้ฟู ตักกล่องละ 150 กรัม",
        "หุงครั้งแรกให้ชั่งข้าวสุกทั้งหม้อ ถ้าไม่ใช่ 2,200 กรัม ให้แก้จำนวนที่ได้ของสูตรนี้ ต้นทุนทุกเมนูจะตรงขึ้น",
      ],
      items: [["rice", 700], ["riceberry", 300]] },
    { code: "LL-S02", name: "สามเกลอ (กระเทียม รากผักชี พริกไทย)", category: PREP, yield: 800, unit: "g",
      blurb: "ฐานความหอมของหมูหมัก หมูกระเทียม และไก่ย่างพริกไทยดำ",
      steps: [
        "ปั่นทุกอย่างพอหยาบ แบ่งใส่ถุงเล็กหรือถาดน้ำแข็ง",
        "แช่เย็นทันที ใช้ภายใน 4 วัน หรือแช่แข็งแล้วละลายเท่าที่ใช้ ห้ามวางกระเทียมในน้ำมันไว้ที่อุณหภูมิห้อง",
      ],
      items: [["garlic", 500], ["coriander", 200, "ทั้งราก"], ["pepper", 50], ["oil", 100]] },
    { code: "LL-S03", name: "ซอสผัดคีโต", category: PREP, yield: 700, unit: "g",
      blurb: "ซอสกลางขวดเดียวสำหรับกะเพรา ผัดพริกแกง ข้าวผัด และผัดผัก ไม่เติมน้ำตาลทราย",
      steps: [
        "ผสมทุกอย่างกับน้ำ 150 มล. อุ่นไฟอ่อนพออิริทริทอลละลาย ไม่ต้องเคี่ยวนาน",
        "พักให้เย็น ใส่ขวดสะอาด แช่เย็นใช้ภายใน 7 วัน ตวงใส่กระทะตามน้ำหนักในสูตร",
      ],
      items: [["oyster", 350, "1 ขวด"], ["soy", 150], ["fish_sauce", 50], ["erythritol", 40]] },
    { code: "LL-S04", name: "น้ำจิ้มแจ่วมะขาม", category: PREP, yield: 800, unit: "g",
      blurb: "ใช้เป็นน้ำจิ้มหมูย่างไก่ย่าง น้ำยำลาบ และน้ำสลัด จึงไม่ต้องซื้อมะนาว",
      steps: [
        "อุ่นน้ำมะขาม น้ำปลา และอิริทริทอลกับน้ำ 120 มล. จนละลาย พักให้เย็น",
        "ใส่พริกป่นและหอมแดงซอย แช่เย็นใช้ภายใน 5 วัน ข้าวคั่วใส่วันที่ใช้เพื่อไม่ให้อืด",
      ],
      items: [["tamarind", 300], ["fish_sauce", 200], ["erythritol", 80], ["chili_flakes", 20], ["roasted_rice", 40], ["shallot", 60]] },
    { code: "LL-S05", name: "อกไก่หมักนุ่ม", category: PREP, yield: 1080, unit: "g",
      blurb: "หมักครั้งเดียวใช้ได้ทั้งย่าง ผัด ข้าวผัด และสลัด",
      steps: [
        "หั่นอกไก่ขวางเส้นหนาราว 1 ซม. สำหรับผัด หรือผ่าแผ่นหนา 1.5 ซม. สำหรับย่าง",
        "คลุกกับซีอิ๊ว ไข่ น้ำมัน และพริกไทยจนซึม หมักอย่างน้อย 30 นาที แช่เย็นใช้ภายใน 2 วัน",
        "ปรุงให้กลางชิ้นร้อนถึง 74 องศา",
      ],
      items: [["chicken", 1000], ["soy", 20], ["egg", 1], ["oil", 15], ["pepper", 3]] },
    { code: "LL-S06", name: "สันคอหมูหมักนุ่ม", category: PREP, yield: 1100, unit: "g",
      blurb: "หมักครั้งเดียวใช้ได้ทั้งหมูย่าง หมูกระเทียม และผัดพริกแกง",
      steps: [
        "หั่นสันคอเป็นชิ้นหนาราว 1 ซม. ตัดมันก้อนใหญ่ออก",
        "คลุกกับสามเกลอ ซอส ซีอิ๊ว อิริทริทอล และน้ำมัน หมักอย่างน้อย 1 ชั่วโมง แช่เย็นใช้ภายใน 2 วัน",
      ],
      items: [["pork_neck", 1000], ["oyster", 40], ["soy", 20], ["erythritol", 8], ["oil", 10]], components: [["LL-S02", 40]] },
    { code: "LL-S07", name: "ผักข้างกล่อง", category: PREP, yield: 980, unit: "g",
      blurb: "กะหล่ำ แครอท และถั่วฝักยาวลวกกรอบ ใส่ข้างกล่องได้ทุกเมนู",
      steps: [
        "หั่นผักชิ้นพอดีคำ ลวกน้ำเดือด 40-60 วินาที น็อกน้ำเย็นแล้วสะเด็ดน้ำให้แห้ง",
        "คลุกน้ำมันรำข้าวบาง ๆ แช่เย็นใช้ภายใน 2 วัน อุ่นในกระทะก่อนจัดกล่อง",
      ],
      items: [["cabbage", 700], ["carrot", 100], ["long_bean", 200], ["oil", 15]] },

    // เมนู: ไก่
    { code: "LL-M01", name: "ข้าวกะเพราไก่สับ ไข่ดาว", category: "ไก่", price: 85, appPrice: 125, start: true,
      blurb: "กะเพราอกไก่สับผัดน้ำมันรำข้าว หอมใบกะเพรา กินกับข้าวผสมไรซ์เบอร์รี่ ไข่ดาว และผักข้างกล่อง",
      steps: [
        "ทอดไข่ดาวด้วยน้ำมันครึ่งหนึ่ง พักไว้",
        "ตั้งกระทะไฟแรง ใส่น้ำมันที่เหลือ กระเทียมกับพริกโขลกลงผัดให้หอม ใส่ไก่สับผัดจนสุก",
        "ใส่ซอสผัดคีโต ผัดให้แห้งขลุกขลิก ปิดไฟแล้วใส่ใบกะเพรา",
      ],
      items: [...BOXED, ["chicken", 110, "สับหยาบ"], ["egg", 1], ["basil", 10], ["garlic", 6], ["chili", 4], ["oil", 10]],
      components: [["LL-S01", 150], ["LL-S03", 25], ["LL-S07", 50]] },
    { code: "LL-M04", name: "ข้าวผัดพริกแกงไก่ ถั่วฝักยาว", category: "ไก่", price: 79, appPrice: 119, start: true,
      blurb: "อกไก่หมักนุ่มผัดพริกแกง ถั่วฝักยาวกรอบ รสจัดแบบร้านข้าวแกงแต่ไม่มัน",
      steps: [
        "ผัดพริกแกงกับน้ำมันไฟกลางจนหอม เติมน้ำเล็กน้อยกันไหม้",
        "ใส่ไก่ผัดจนสุก ใส่ถั่วฝักยาว ซอสผัดคีโต และอิริทริทอล ผัดต่อ 1-2 นาทีให้ถั่วยังกรอบ",
      ],
      items: [...BOXED, ["long_bean", 70], ["curry_paste", 18], ["erythritol", 2], ["oil", 8]],
      components: [["LL-S01", 150], ["LL-S05", 120], ["LL-S03", 10]] },
    { code: "LL-M06", name: "ข้าวอกไก่ย่างพริกไทยดำ ไข่ต้ม", category: "ไก่", price: 95, appPrice: 139, start: true,
      blurb: "อกไก่หมักย่างฉ่ำกับซอสพริกไทยดำ ไข่ต้ม และผักข้างกล่อง โปรตีนแน่นแต่รสชาติกินง่าย",
      steps: [
        "ย่างอกไก่บนกระทะทาน้ำมันบาง ๆ ด้านละ 3-4 นาทีจนสุก พัก 3 นาทีก่อนหั่น",
        "ใช้กระทะเดิมผัดกระเทียมกับพริกไทยดำ ใส่ซอสผัดคีโตกับน้ำ 1 ช้อนโต๊ะ ราดบนไก่",
      ],
      items: [...BOXED, ["egg", 1, "ต้ม"], ["garlic", 3], ["pepper", 1], ["oil", 5]],
      components: [["LL-S01", 150], ["LL-S05", 130], ["LL-S03", 15], ["LL-S07", 70]] },
    { code: "LL-M09", name: "ข้าวไก่ย่างจิ้มแจ่ว", category: "ไก่", price: 89, appPrice: 129,
      blurb: "อกไก่หมักย่างหอม ๆ กับน้ำจิ้มแจ่วมะขามเปรี้ยวเผ็ด ไม่เติมน้ำตาลทราย กินคู่ผักและแตงกวา",
      steps: ["ย่างอกไก่ด้านละ 3-4 นาทีจนสุก พัก 3 นาทีแล้วหั่น", "ตักน้ำจิ้มแจ่วใส่ถ้วยแยก ใส่ผักข้างกล่องและแตงกวา"],
      items: [...BOXED, ["cucumber", 30], ["oil", 3], ["cup", 1]],
      components: [["LL-S01", 150], ["LL-S05", 130], ["LL-S04", 35], ["LL-S07", 60]] },
    { code: "LL-M12", name: "ข้าวผัดไก่", category: "ไก่", price: 79, appPrice: 119, start: true,
      blurb: "ข้าวผัดไข่กับอกไก่ หอมกระทะด้วยน้ำมันรำข้าว ใส่แครอท หอมใหญ่ และต้นหอม",
      steps: [
        "ใช้ข้าวที่หุงแล้วแช่เย็น ผัดกระเทียมกับไก่จนสุก ใส่ไข่ยีพอเกาะตัว",
        "ใส่ข้าว แครอท หอมใหญ่ ซอสผัดคีโต ผัดไฟแรงให้แห้งร่วน โรยต้นหอม เสิร์ฟกับแตงกวา",
      ],
      items: [...BOXED, ["egg", 1], ["onion", 20], ["carrot", 15], ["cucumber", 30], ["spring_onion", 8], ["garlic", 4], ["oil", 10]],
      components: [["LL-S01", 200], ["LL-S05", 90], ["LL-S03", 20]] },

    // เมนู: หมู
    { code: "LL-M02", name: "ข้าวกะเพราหมูสับ ไข่ดาว", category: "หมู", price: 89, appPrice: 129, start: true,
      blurb: "กะเพราหมูสับมันน้อย ผัดน้ำมันรำข้าว พริกกระเทียมหอม ๆ พร้อมไข่ดาวและผักข้างกล่อง",
      steps: [
        "ทอดไข่ดาวด้วยน้ำมันครึ่งหนึ่ง พักไว้",
        "ผัดกระเทียมกับพริกโขลกให้หอม ใส่หมูสับผัดจนสุก ตักน้ำมันส่วนเกินออก",
        "ใส่ซอสผัดคีโต ผัดให้ขลุกขลิก ปิดไฟแล้วใส่ใบกะเพรา",
      ],
      items: [...BOXED, ["pork_mince", 110], ["egg", 1], ["basil", 10], ["garlic", 6], ["chili", 4], ["oil", 10]],
      components: [["LL-S01", 150], ["LL-S03", 25], ["LL-S07", 50]] },
    { code: "LL-M05", name: "ข้าวผัดพริกแกงหมู ถั่วฝักยาว", category: "หมู", price: 89, appPrice: 129,
      blurb: "สันคอหมูหมักนุ่มผัดพริกแกงกับถั่วฝักยาว รสเข้มข้น น้ำมันน้อย",
      steps: [
        "ผัดพริกแกงกับน้ำมันไฟกลางจนหอม เติมน้ำเล็กน้อยกันไหม้",
        "ใส่หมูผัดจนสุก ใส่ถั่วฝักยาว ซอสผัดคีโต และอิริทริทอล ผัดต่อ 1-2 นาที",
      ],
      items: [...BOXED, ["long_bean", 70], ["curry_paste", 18], ["erythritol", 2], ["oil", 8]],
      components: [["LL-S01", 150], ["LL-S06", 115], ["LL-S03", 8]] },
    { code: "LL-M07", name: "ข้าวหมูกระเทียมพริกไทย ไข่ดาว", category: "หมู", price: 95, appPrice: 139, start: true,
      blurb: "หมูหมักสามเกลอผัดกระเทียมพริกไทยหอม ๆ กับไข่ดาว แตงกวา และผักข้างกล่อง",
      steps: [
        "ทอดไข่ดาวด้วยน้ำมันครึ่งหนึ่ง พักไว้",
        "เจียวสามเกลอไฟอ่อนจนเหลืองหอม ตักกากบางส่วนไว้โรย ใส่หมูผัดไฟแรงจนสุก",
        "ใส่ซอสผัดคีโตเคลือบให้ทั่ว โรยกระเทียมเจียวที่พักไว้",
      ],
      items: [...BOXED, ["egg", 1], ["cucumber", 30], ["oil", 10]],
      components: [["LL-S01", 150], ["LL-S06", 120], ["LL-S02", 12], ["LL-S03", 12], ["LL-S07", 40]] },
    { code: "LL-M08", name: "ข้าวหมูย่างจิ้มแจ่ว", category: "หมู", price: 99, appPrice: 145, start: true,
      blurb: "สันคอหมูหมักย่างหอมกระทะ น้ำจิ้มแจ่วมะขามข้าวคั่วหอม ๆ ไม่เติมน้ำตาลทราย กับผักและแตงกวา",
      steps: ["ย่างหมูไฟกลางค่อนแรงจนขอบเกรียมและสุกทั่ว พัก 3 นาทีแล้วหั่น", "ตักน้ำจิ้มแจ่วใส่ถ้วยแยก ใส่ผักข้างกล่องและแตงกวา"],
      items: [...BOXED, ["cucumber", 30], ["oil", 3], ["cup", 1]],
      components: [["LL-S01", 150], ["LL-S06", 130], ["LL-S04", 35], ["LL-S07", 60]] },
    { code: "LL-M10", name: "ข้าวลาบหมู ไข่ต้ม", category: "หมู", price: 95, appPrice: 139,
      blurb: "ลาบหมูสับรสจัดด้วยน้ำแจ่วมะขาม ข้าวคั่วหอม กินกับกะหล่ำสด แตงกวา และไข่ต้ม",
      steps: [
        "รวนหมูสับกับน้ำ 2 ช้อนโต๊ะจนสุก ปิดไฟ",
        "ใส่น้ำจิ้มแจ่ว พริกป่น ข้าวคั่ว หอมแดง คลุกให้เข้ากัน โรยต้นหอมผักชี เสิร์ฟกับผักสดและไข่ต้ม",
      ],
      items: [...BOXED, ["pork_mince", 110], ["egg", 1, "ต้ม"], ["cabbage", 50, "กินสด"], ["cucumber", 30], ["shallot", 10], ["spring_onion", 5], ["coriander", 3], ["roasted_rice", 4], ["chili_flakes", 1]],
      components: [["LL-S01", 150], ["LL-S04", 30]] },

    // เมนู: ทะเล
    { code: "LL-M03", name: "ข้าวกะเพรากุ้ง ไข่ดาว", category: "ทะเล", price: 119, appPrice: 175,
      blurb: "กุ้งขาวผัดกะเพราพริกสดไฟแรง กับไข่ดาวและผักข้างกล่อง",
      steps: [
        "ทอดไข่ดาวด้วยน้ำมันครึ่งหนึ่ง พักไว้",
        "ผัดกระเทียมกับพริกให้หอม ใส่กุ้งผัดพอเปลี่ยนสี ใส่ซอสผัดคีโต ผัดเร็ว ๆ แล้วปิดไฟใส่ใบกะเพรา",
      ],
      items: [...BOXED, ["shrimp", 60, "แกะเปลือกแล้ว"], ["egg", 1], ["basil", 10], ["garlic", 6], ["chili", 4], ["oil", 10]],
      components: [["LL-S01", 150], ["LL-S03", 25], ["LL-S07", 50]] },
    { code: "LL-M13", name: "ข้าวผัดกุ้ง", category: "ทะเล", price: 115, appPrice: 169, start: true,
      blurb: "ข้าวผัดไข่กับกุ้งขาว แครอท หอมใหญ่ และต้นหอม ผัดน้ำมันรำข้าวแห้งร่วน เสิร์ฟกับแตงกวา",
      steps: [
        "ผัดกุ้งพอสุกแล้วตักพัก ใช้กระทะเดิมผัดกระเทียม ใส่ไข่ยีพอเกาะตัว",
        "ใส่ข้าวที่แช่เย็นแล้ว แครอท หอมใหญ่ ซอสผัดคีโต ผัดไฟแรงให้แห้ง ใส่กุ้งกลับ โรยต้นหอม เสิร์ฟกับแตงกวา",
      ],
      items: [...BOXED, ["shrimp", 60, "แกะเปลือกแล้ว"], ["egg", 1], ["onion", 20], ["carrot", 15], ["cucumber", 30], ["spring_onion", 8], ["garlic", 4], ["oil", 10]],
      components: [["LL-S01", 200], ["LL-S03", 20]] },

    // เมนู: ผักเยอะ
    { code: "LL-M11", name: "สลัดกะหล่ำไก่ย่าง น้ำแจ่วมะขาม", category: "สลัด", price: 99, appPrice: 145,
      blurb: "กะหล่ำซอยกรอบ แครอท แตงกวา ไข่ต้ม กับอกไก่ย่างชิ้นหนา ราดน้ำแจ่วแทนน้ำสลัดครีม ไม่มีข้าว",
      steps: ["ซอยกะหล่ำกับแครอทบาง ๆ แช่น้ำเย็น 10 นาทีแล้วสะเด็ดน้ำให้แห้งสนิท", "ย่างอกไก่จนสุก พักแล้วหั่น วางบนผัก ใส่ไข่ต้ม โรยหอมแดงซอยกับผักชี แยกน้ำแจ่วใส่ถ้วย"],
      items: [...BOXED, ["cabbage", 110], ["cucumber", 50], ["carrot", 20], ["shallot", 5], ["coriander", 2], ["egg", 1, "ต้ม"], ["oil", 3], ["cup", 1]],
      components: [["LL-S05", 150], ["LL-S04", 45]] },
    { code: "LL-M14", name: "ข้าวผัดผักรวม ไข่ดาว", category: "ผัก / ไข่", price: 75, appPrice: 109,
      blurb: "กะหล่ำ แครอท ถั่วฝักยาวผัดไฟแรงกับซอสไม่เติมน้ำตาลทราย กินกับไข่ดาว อิ่มเบา ๆ ราคาสบาย",
      steps: ["ทอดไข่ดาวด้วยน้ำมันครึ่งหนึ่ง พักไว้", "ผัดกระเทียมให้หอม ใส่แครอทกับถั่วก่อน ตามด้วยกะหล่ำและหอมใหญ่ ใส่ซอสผัดคีโต ผัดไฟแรงไม่เกิน 2 นาที"],
      items: [...BOXED, ["cabbage", 80], ["long_bean", 40], ["carrot", 20], ["onion", 15], ["garlic", 5], ["egg", 1], ["oil", 10]],
      components: [["LL-S01", 150], ["LL-S03", 20]] },

    // ของเพิ่ม: ใส่ในกล่องเดิม กำไรต่อชิ้นสูงเพราะไม่มีค่ากล่อง
    { code: "LL-A01", name: "เพิ่มไข่ดาว / ไข่ต้ม", category: EXTRAS, price: 15, appPrice: 20, start: true,
      blurb: "ไข่ไก่ 1 ฟอง ทอดน้ำมันรำข้าวหรือต้ม", steps: ["ใส่ในกล่องเดียวกับเมนูหลัก"],
      items: [["egg", 1], ["oil", 5]] },
    { code: "LL-A02", name: "เพิ่มข้าว", category: EXTRAS, price: 10, appPrice: 15, start: true,
      blurb: "ข้าวผสมไรซ์เบอร์รี่เพิ่ม 100 กรัม", steps: ["ใส่ในกล่องเดียวกับเมนูหลัก"],
      items: [], components: [["LL-S01", 100]] },
    { code: "LL-A03", name: "เพิ่มอกไก่ย่าง", category: EXTRAS, price: 29, appPrice: 39, start: true,
      blurb: "อกไก่หมักย่างเพิ่มราว 60 กรัม", steps: ["ย่างพร้อมเมนูหลัก ใส่ในกล่องเดียวกัน"],
      items: [["oil", 2]], components: [["LL-S05", 80]] },
  ],
};
