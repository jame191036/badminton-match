# ย้ายไปเครื่องใหม่ — clone แล้วต้องทำอะไรต่อ

โค้ดทั้งหมดอยู่บน `main` ที่ GitHub แล้ว แต่มี **4 อย่างที่ไม่ได้ไปกับ git** ต้องจัดการเองตามรายการนี้
(รายละเอียดการติดตั้งแบบเต็มอยู่ใน [README → ติดตั้งเพื่อพัฒนา](../README.md#ติดตั้งเพื่อพัฒนา))

## 1. ลงโปรแกรม

- **Node 22 หรือ 24** (เครื่องเดิมใช้ v24) — Vite ที่ใช้ (`rolldown-vite`) ต้องการ 20.19 ขึ้นไป
- **Git** หรือ **GitHub Desktop** แล้ว sign in บัญชีที่ push เข้า `jame191036/badminton-match` ได้

## 2. Clone แล้วติดตั้ง

```bash
git clone https://github.com/jame191036/badminton-match.git
cd badminton-match
npm install
```

## 3. สร้างไฟล์ `.env` ⚠️ ไม่ได้อยู่ใน git

```bash
cp .env.template .env
```

แล้วใส่ 2 ค่า — **ก๊อปไฟล์ `.env` จากเครื่องเก่ามาทั้งไฟล์ง่ายที่สุด** หรือเอาใหม่จาก
Supabase → Project Settings → API (หรือ Vercel → Settings → Environment Variables ซึ่งใส่ไว้ชุดเดียวกัน):

| ตัวแปร | เอามาจาก |
|---|---|
| `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_ANON_KEY` | `anon` `public` key (ไม่ใช่ `service_role`) |

ไม่มีไฟล์นี้ เว็บจะเปิดขึ้นแต่ล็อกอินและโหลดข้อมูลไม่ได้เลย

## 4. ลองรัน

```bash
npm run dev      # เปิดเว็บในเครื่อง
npm run check    # ต้องขึ้นผ่านทั้งหมด
npm run lint     # ต้องไม่มี error
```

## ไม่ต้องทำ

- **ฐานข้อมูล** — อยู่บน Supabase ไม่ได้อยู่ในเครื่อง ไม่ต้องรัน `schema.sql` / `functions.sql` หรือ migration ซ้ำ
  (ตรวจแล้ว 2026-11-30: รันครบถึง **121** แล้ว)
- **เว็บจริงบน Vercel** — ค่า env ตั้งไว้ที่ Vercel แล้ว push เข้า `main` ก็ deploy เองเหมือนเดิม

## ของ Claude Code (ถ้าจะใช้ต่อบนเครื่องใหม่)

สองอย่างนี้ไม่อยู่ใน git — ไม่ย้ายก็ใช้งานได้ แต่ Claude จะจำบริบทเดิมไม่ได้

1. **โฟลเดอร์ `.claude/skills/` ในโปรเจกต์** (skills ด้านดีไซน์/แอนิเมชัน เช่น `prototype`, `emil-design-eng`)
   ตั้งใจไม่ commit — ก๊อป `.claude/skills/` และไฟล์ `skills-lock.json` จากเครื่องเก่ามาวางที่รากโปรเจกต์
   แล้วเพิ่ม 2 บรรทัดนี้ท้ายไฟล์ `.git/info/exclude` ไม่งั้นจะโผล่เป็นไฟล์ใหม่รอ commit
   (เครื่องเก่าซ่อนไว้ด้วยไฟล์นี้ ซึ่งไม่ไปกับ git):
   ```
   .claude/skills/
   skills-lock.json
   ```
2. **ความจำของ Claude** อยู่นอกโปรเจกต์ที่
   `%USERPROFILE%\.claude\projects\<ชื่อตามที่อยู่โปรเจกต์>\memory\`
   (เครื่องเก่าโปรเจกต์อยู่ที่ `C:\Test\bad\badminton-match` → โฟลเดอร์ชื่อ `c--Test-bad-badminton-match`)
   ก๊อปโฟลเดอร์ `memory` ไปไว้ที่ตำแหน่งเดียวกันบนเครื่องใหม่ — ชื่อโฟลเดอร์ต้องตรงกับที่ที่ clone ไว้
   ถ้า clone ไว้ที่อื่น ให้เปิด Claude Code ในโปรเจกต์หนึ่งครั้งก่อน แล้วดูว่ามันสร้างโฟลเดอร์ชื่ออะไรใต้ `.claude\projects\`

กฎและเหตุผลของโค้ดทั้งหมดอยู่ใน `CLAUDE.md` กับ `docs/redesign-plan.md` ซึ่งอยู่ใน git แล้ว
ความจำข้างบนเป็นแค่ความชอบส่วนตัว (เช่น ห้าม commit เองจนกว่าจะสั่ง) กับสถานะงานล่าสุด
