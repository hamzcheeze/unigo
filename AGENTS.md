<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Implementation Rules for AI agents

อ่าน `CONTRIBUTING.md`, `docs/ARCHITECTURE.md` และ `docs/SECURITY.md` ก่อนแก้โค้ด กฎในไฟล์เหล่านั้นใช้กับ AI ด้วย

## ทำได้เลย

- อ่านโค้ด, เอกสาร และประวัติ Git
- แตก branch ใหม่, แก้โค้ด, เขียน test และ commit บน branch นั้น
- รัน `npm run check`, `npm run build`, dev server และ test ในเครื่อง
- เปิดหน้าเว็บในเครื่องเพื่อตรวจ UI รวมถึงอ่านข้อมูลสาธารณะใน `vehicle_positions` แบบอ่านอย่างเดียว

## ต้องได้คำสั่งจากเจ้าของ repo ในบทสนทนานั้นก่อน

คำอนุมัติเก่าใช้ซ้ำไม่ได้

- `git push` ทุกแบบ การ push เข้า `main` เท่ากับ deploy production
- deploy, เปลี่ยนการตั้งค่า Vercel, GitHub หรือ Supabase
- apply migration หรือแก้ข้อมูลในฐานข้อมูลที่ใช้ร่วมกัน
- ลบ branch, stash, tag หรือไฟล์ที่ไม่ได้สร้างเอง
- เพิ่มหรือถอด dependency, เปลี่ยนผู้ให้บริการภายนอก, หรือเพิ่มโดเมนใน CSP
- เปลี่ยนข้อความในหน้าเว็บ, เกณฑ์เวลา หรือเกณฑ์ระยะ ที่เจ้าของกำหนดไว้

## ห้ามทำเด็ดขาด

- พิมพ์, log, commit หรือส่ง secret ออกนอกเครื่อง (`.env*`, token ของคนขับ, service role key, TomTom key)
- ส่งตำแหน่งของผู้พักอาศัยออกจากเบราว์เซอร์
- ใช้ `--no-verify`, ปิดกฎ ESLint ทั้งไฟล์, ลดเกณฑ์ coverage หรือลบ test เพื่อให้ CI ผ่าน
- แสดง ETA จากพิกัดเก่า, อ้างว่าเส้นทางที่คำนวณคือเส้นทางจริงของคนขับ หรืออ้างความแม่นยำที่ GPS ให้ไม่ได้
- ใส่โลโก้ UNiGO เดิมกลับมา, ใส่การดึงเส้นทางซ้ำเป็นรอบ ๆ, หรือใส่ skeleton แทนสถานะ `ไม่มีสัญญาณ GPS`

## ก่อนบอกว่าเสร็จ

1. `npm run check` และ `npm run build` ผ่าน
2. งานที่เปลี่ยนหน้าจอ ต้องเปิด `/?demo=1` ดูทุก scenario ที่เกี่ยวข้อง
3. งานที่เปลี่ยนกฎ GPS, ETA หรือการยืนยันว่ารถถึง ต้องลองทำให้กฎผิดแล้วดูว่า test ล้มจริง
4. รายงานแยกให้ชัดว่าอะไรแค่แก้โค้ดในเครื่อง, อะไร build ผ่าน, อะไรตรวจกับ provider จริง, อะไร deploy แล้ว และอะไรทดสอบภาคสนามกับรถที่วิ่งจริงแล้ว
