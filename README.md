# ลับแล (lablarr) — ระบบจัดการร้านอาหาร

ระบบหลังร้านสำหรับร้านอาหารคลีนที่ขายผ่าน LINE MAN, Grab Food และ ShopeeFood (และขายหน้าร้าน): วัตถุดิบ สต็อก (FEFO)
สูตรและต้นทุน ใบสั่งซื้อ ยอดขายรายวัน GP ของแอป จับคู่ยอดโอน รายจ่าย กำไรสุทธิ ปิดงวด ประวัติการแก้ไข และการวิเคราะห์เมนู

Back-office app for a clean-food restaurant that sells mostly through delivery apps (plus a walk-in channel).
Next.js 16 (App Router, Cache Components) · React 19 · Supabase (Auth + Postgres + RLS) · Tailwind 3 · shadcn/ui · Recharts

## เอกสาร

| ไฟล์ | สำหรับใคร |
|---|---|
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | เจ้าของร้านและผู้จัดการ: ใช้งานประจำวัน |
| [docs/HANDOVER.md](docs/HANDOVER.md) | ผู้พัฒนา: สถานะล่าสุด migrations โครงสร้าง ข้อควรระวัง แผนพัฒนา คะแนนประเมิน |

## เริ่มบนเครื่องใหม่

```bash
npm install
cp .env.example .env.local   # ใส่ URL และ publishable key ของโปรเจกต์ Supabase (ห้ามใส่ service_role key)
npm run dev                  # http://localhost:3000
```

ต้องใช้ Node.js 24 ขึ้นไป · อ่านก่อนเขียนโค้ด: [AGENTS.md](AGENTS.md) (Next.js 16 ต่างจากเวอร์ชันที่คุ้นเคย)

## คำสั่ง

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` / `build` / `start` | รัน พัฒนา / สร้าง production / เปิด production |
| `npm run preview` | เปิดทั้งแอปกับร้านตัวอย่างที่ http://localhost:3100 (ฐานจำลองในเครื่อง ไม่แตะฐานจริง) บัญชีทดลอง 4 ตำแหน่งพิมพ์บอกตอนเปิด ปิด `npm run dev` ก่อน |
| `npm run lint` | ESLint — ต้องไม่มีเตือน (`react-hooks/set-state-in-effect` ตั้งเป็น error ดูเหตุผลใน `eslint.config.mjs`) |
| `npm run typecheck` | TypeScript — รันหลัง `npm run build` ครั้งแรก เพราะไฟล์ชนิดของเส้นทางถูกสร้างตอน build |
| `npm test` | `npm run test:unit` ทดสอบฟังก์ชันช่วย (`lib/*.test.mts`) แล้ว `npm run test:sql` ทดสอบ migration ด้านเงิน สิทธิ์ ประวัติการแก้ไข และสคริปต์ตรวจความปลอดภัยใน Postgres จำลอง (`scripts/test-migrations.mjs`) |

GitHub Actions (`.github/workflows/ci.yml`) รันทั้งหมดนี้ทุก push · `backup.yml` สำรองฐานข้อมูลทุกคืนแล้วลองกู้ไฟล์ที่ได้ · `db-audit.yml` ตรวจ RLS/สิทธิ์/การติดตั้ง migration ของฐานจริงทุกวันจันทร์ (อ่านอย่างเดียว) — ทั้งสองงานต้องมี secret `SUPABASE_DB_URL`

## ฐานข้อมูล

ไม่มี Supabase CLI — รันไฟล์ใน `supabase/migrations/` ตามลำดับชื่อใน **Supabase Dashboard → SQL Editor**
ตารางตั้งต้น (organizations, organization_members, ingredients, suppliers, warehouses ฯลฯ) และฟังก์ชัน `private.has_org_role`
สร้างไว้ก่อนใน Supabase โดยตรง **ยังไม่อยู่ใน repo** จึงสร้างระบบใหม่จาก repo อย่างเดียวไม่ได้ (ดู HANDOVER หัวข้อคะแนนประเมิน)

สิทธิ์: `owner | manager | purchasing | kitchen` · ข้อมูลเงินเห็นได้เฉพาะ owner และ manager ทั้งที่หน้าจอและ RLS · ประวัติการแก้ไข (`audit_log`) และการปิดงวดเป็นของ owner เท่านั้น

ตรวจสถานะฐานข้อมูลได้เองโดยวาง [scripts/audit-security.sql](scripts/audit-security.sql) ใน SQL Editor (อ่านอย่างเดียว) — ดู HANDOVER หัวข้อ 2 และ 5.5b

## โครงสร้างโฟลเดอร์

```
app/            หน้าเว็บ (หนึ่งโฟลเดอร์ต่อหนึ่งหน้า) · error.tsx / not-found.tsx / manifest.ts
components/     ส่วนประกอบร่วม (sidebar, กราฟ, ช่องวันที่ พ.ศ.)
lib/            ค่าคงที่และฟังก์ชันช่วย (finance, format, audit, prep-demand, recipe-units, brand, use-today) + Supabase client
supabase/migrations/   SQL ทั้งหมดที่รันแล้วและที่รอรัน
scripts/        ร้านตัวอย่าง (preview) · ทดสอบ migration ด้วย PGlite · audit-security.sql (ตรวจฐานจริง) · summarize-audit.mjs
                backup-database.sh / restore-backup.sh / restore-drill.sh (สำรอง กู้ และซ้อมกู้)
docs/           คู่มือและ handover
```
