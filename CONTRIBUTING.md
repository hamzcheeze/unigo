# มาตรฐานการพัฒนา

เอกสารนี้ใช้กับทั้งคนและ AI กฎข้อไหนที่เครื่องมือบังคับได้ ให้ถือเครื่องมือเป็นหลัก ส่วนเอกสารนี้อธิบายเหตุผล

เอกสารที่เกี่ยวข้องคือ [โครงสร้างระบบ](docs/ARCHITECTURE.md), [ความปลอดภัย](docs/SECURITY.md) และ [กฎสำหรับ AI](AGENTS.md)

## เริ่มต้น

```sh
npm ci
cp .env.example .env.local   # ใส่ค่าจริงเอง ห้าม commit
git config core.hooksPath .githooks
npm run dev
```

`npm run check` รันทุกอย่างที่ CI ตรวจ ยกเว้น build และฐานข้อมูล

## Coding Standard

**รูปแบบโค้ด.** Prettier จัดให้ (`npm run format`) บรรทัดยาวไม่เกิน 120 ตัวอักษร ห้ามจัดเองให้ต่างจาก Prettier

**การตั้งชื่อ.** ESLint บังคับกฎ `@typescript-eslint/naming-convention`

| สิ่งที่ตั้งชื่อ                | รูปแบบ                              | ตัวอย่าง                       |
| ---------------------- | ---------------------------------- | ---------------------------- |
| ไฟล์                    | kebab-case                         | `pickup-route-cache.ts`      |
| hook                   | `use` + camelCase ในไฟล์ `use-*.ts` | `usePickup`                  |
| component, type, class | PascalCase                         | `VehicleMap`, `RouteOutcome` |
| ตัวแปรและฟังก์ชัน          | camelCase                          | `usableRoutePosition`        |
| ค่าคงที่ระดับ module       | UPPER_SNAKE_CASE                   | `MAX_ROUTE_ACCURACY_METERS`  |
| zod schema             | camelCase ลงท้าย `Schema`           | `positionSchema`             |
| field จากฐานข้อมูล       | snake_case ตาม column              | `captured_at`                |
| รหัส error ใน API       | snake_case                         | `vehicle_unavailable`        |

ค่าคงที่ที่มีหน่วยให้ใส่หน่วยในชื่อ เช่น `_MS`, `_METERS`, `_BYTES`

**Design pattern ที่ใช้ในโปรเจคนี้**

- ใช้ discriminated union กับ state machine แทน boolean หลายตัว เช่น `RouteSignal`, `ArrivalState`, `PickupRouteEntry`, `RouteOutcome` เพิ่มสถานะใหม่เป็น `kind` ใหม่ ไม่เพิ่ม flag
- ใช้ pure function สำหรับกฎ (`advanceRouteSignal`, `advanceArrival`) แล้วให้ hook เป็นแค่ตัวต่อเข้ากับ React
- ตรวจข้อมูลด้วย zod ที่ขอบระบบ ข้างในเชื่อ type
- เก็บกฎไว้ที่เดียว เช่น เกณฑ์ 50 m อยู่ใน `MAX_ROUTE_ACCURACY_METERS` ห้ามเขียนตัวเลขซ้ำ
- ใช้ตาราง lookup แทน if/else ยาว ๆ เช่น `STATUS_BY_ERROR`

**Clean code**

- ฟังก์ชันหนึ่งทำเรื่องเดียว ถ้าต้องไล่อ่านเกิน 3 ไฟล์เพื่อตอบคำถามเดียว ให้ลดชั้นลง
- ห้ามสร้าง wrapper หรือ layer ที่มีผู้เรียกแค่ตัวเดียวและไม่ได้ซ่อนอะไร
- ลบโค้ดที่ไม่ใช้ทันที ไม่ comment ทิ้งไว้
- comment เขียนเฉพาะเหตุผลที่โค้ดบอกเองไม่ได้
- `eslint-disable` ต้องระบุกฎที่ปิดและเหตุผลหลัง `--` ทุกครั้ง ถ้า directive ไม่จำเป็นแล้ว ESLint จะแจ้ง error
- `setState` ใน effect ใช้ได้เฉพาะ state machine ที่ต้องเดินหน้าทุกครั้งที่มีพิกัดหรือเวลาใหม่ งานที่เกิดจากผู้ใช้กดให้ทำใน event handler

**ข้อความในหน้าเว็บ** ใช้ภาษาไทยง่าย ๆ ห้ามแสดง ETA จากพิกัดเก่า ห้ามบอกว่าเส้นทางที่คำนวณคือเส้นทางจริงของคนขับ และห้ามอ้างความแม่นยำที่ GPS มือถือให้ไม่ได้

## Testing Standard

| ประเภท               | อยู่ที่ไหน                                                           | ใช้ทดสอบอะไร                                 |
| -------------------- | ---------------------------------------------------------------- | ------------------------------------------- |
| Unit                 | `tests/*.test.ts`                                                | pure function ใน `src/lib` และ `src/server` |
| Integration ของ API  | `tests/route.test.ts`, `traccar.test.ts`, `pickup-route.test.ts` | เรียก route handler จริงโดย stub `fetch`      |
| Integration ของ hook | `tests/*.test.tsx`                                               | render hook จริงใน jsdom ด้วย Testing Library |
| ฐานข้อมูล              | `tests/*.sql`, `tests/verify-postgres.sh`                        | migration, RLS และ RPC บน Postgres จริง      |
| หน้าจอ                | `/?demo=1` (เฉพาะ dev)                                           | ดูทุกสถานะของหน้าเว็บด้วยตา                      |
| ภาคสนาม              | `docs/PHYSICAL_VERIFICATION.md`                                  | รถวิ่งจริงกับ GPS จริง                           |

กฎ

- ทุก bug fix ต้องมี test ที่ล้มก่อนแก้ และผ่านหลังแก้
- ทุกพฤติกรรมใหม่ต้องมี test ที่เรียกโค้ดแบบที่ผู้ใช้เรียก และเทียบผลกับค่าที่เขียนไว้ตรง ๆ
- ห้ามเขียน test ที่ยังผ่านอยู่แม้ฟังก์ชันที่ทดสอบจะคืน `undefined` และห้าม assert แค่ว่ามีการเรียก mock
- ห้ามเรียก Supabase, TomTom หรือ GPS จริงใน `npm test`
- Coverage ขั้นต่ำที่ CI บังคับ (`npm run test:coverage`) คือ lines 85%, branches 90%, functions 85% ห้ามลดเกณฑ์ ถ้าเพิ่มโค้ดแล้ว coverage ตก ให้เพิ่ม test
- coverage สูงไม่ได้แปลว่าครบ การเปลี่ยนเรื่อง GPS, ETA หรือการยืนยันว่ารถถึง ต้องลองทำให้กฎผิดดูว่า test ล้มจริง

## Git & Review Policy

**Branch**

- `main` คือ production ทุก push เข้า `main` ทำให้ Vercel deploy อัตโนมัติ
- ห้ามทำงานบน `main` โดยตรง ให้แตก branch ชื่อ `<type>/<เรื่องสั้น ๆ>` เช่น `fix/silent-latch`, `feat/trip-timetable`, `chore/standards`
- branch ที่ merge แล้วให้ลบ

**Commit** ใช้ [Conventional Commits](https://www.conventionalcommits.org/)

```
<type>(<scope>): <สรุปสั้น ๆ แบบคำสั่ง>

<ทำไมต้องเปลี่ยน และตรวจสอบอย่างไร>
```

type ที่ใช้คือ `feat`, `fix`, `refactor`, `test`, `docs`, `style`, `build`, `ci`, `chore` หนึ่ง commit ทำเรื่องเดียว และต้องผ่าน pre-commit hook ถ้าแค่จัดรูปแบบโค้ด ให้แยก commit แล้วใส่ SHA ไว้ใน `.git-blame-ignore-revs`

**Push**

- push branch ของตัวเองได้ทุกเมื่อ
- ห้าม push เข้า `main` ตรง ๆ และห้าม force-push branch ที่คนอื่นใช้ด้วย
- ห้าม commit `.env*`, keystore, token หรือไฟล์ข้อมูลส่วนตัว

**Pull Request**

- เปิด PR เข้า `main` ทุกครั้ง CI ต้องเขียวครบทั้ง 3 job (`web`, `database`, `secrets`)
- คำอธิบาย PR ต้องบอกว่าผู้ใช้หรือคนดูแลโค้ดจะเห็นอะไรเปลี่ยน, ตรวจสอบอย่างไร (คำสั่ง, ภาพหน้าจอ, ผลภาคสนาม) และมี migration หรือ env ใหม่หรือไม่
- PR ที่เปลี่ยนหน้าจอต้องแนบภาพก่อนและหลัง
- PR ที่มี migration ต้องบอกว่า apply บนฐานข้อมูลจริงแล้วหรือยัง ห้าม apply ก่อน merge โดยไม่ได้รับอนุมัติ
- เจ้าของ repo เป็นคน review และ merge ใช้ squash merge หรือ rebase merge เพื่อให้ประวัติเป็นเส้นตรง

**ตั้งค่าบน GitHub** (เจ้าของ repo ต้องทำเอง) ใน Settings → Branches ให้ป้องกัน `main` ดังนี้

- require pull request
- require status checks `Format, lint, types, tests, build`, `Migrations and SQL tests` และ `Secret scan`
- block force push
