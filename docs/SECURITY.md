# มาตรฐานความปลอดภัยและความเป็นส่วนตัว

## Secret และ credential

| ค่า                                                                 | อยู่ที่ไหน                                       | ใครเห็น                             |
| ------------------------------------------------------------------ | -------------------------------------------- | ---------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `.env.local`, Vercel                         | ทุกเบราว์เซอร์ อ่านได้อย่างเดียวเพราะ RLS |
| `SUPABASE_SERVICE_ROLE_KEY`                                        | `.env.local`, Vercel                         | server เท่านั้น                       |
| `DRIVER_TOKENS_JSON`                                               | `.env.local`, Vercel, แอป Traccar ในมือถือคนขับ | server และคนขับคันนั้น                 |
| `TOMTOM_API_KEY`                                                   | `.env.local`, Vercel                         | server เท่านั้น                       |

กฎ

- ห้าม commit `.env*` ยกเว้น `.env.example` ซึ่ง `.gitignore` บังคับไว้แล้ว
- อ่าน env ได้แค่ใน `src/server/config.ts` และ `src/lib/public-config.ts` ESLint บังคับกฎนี้
- ห้ามใส่ secret ใน log, ข้อความ error, URL ของ issue หรือ PR และห้ามวางในแชตกับ AI
- CI สแกน secret ด้วย gitleaks ทุก push

## ความเสี่ยงที่รู้อยู่แล้ว

- **Token ของ Traccar อยู่ใน URL.** Traccar Client ตั้ง header เองไม่ได้ token จึงไปอยู่ใน access log ของ Vercel ถ้าสงสัยว่ารั่ว ให้เปลี่ยนค่าใน `DRIVER_TOKENS_JSON` แล้ว deploy ใหม่ จากนั้นตั้ง URL ใหม่ในแอปของคนขับ token หนึ่งตัวส่งพิกัดได้แค่รถคันเดียว และอ่านข้อมูลอะไรไม่ได้
- **`/api/route` เรียก TomTom ที่มีค่าใช้จ่าย.** จำกัดด้วย cache 30 วินาทีต่อคู่รถกับจุดขึ้นรถ (มี 6 คู่) ต่อ instance และจะคำนวณเฉพาะเมื่อรถมี GPS สดในพื้นที่ให้บริการ

## ช่องโหว่และการป้องกัน

- ข้อมูลจากภายนอกทุกทาง (request body, query, Traccar, Supabase, TomTom) ต้องผ่าน zod ที่ขอบระบบก่อนใช้ จำกัดขนาด body ไว้ที่ 8 KB และ response ของ provider ไว้ที่ 2 MB
- เทียบ token ด้วย SHA-256 และ `timingSafeEqual` เสมอ
- `src/proxy.ts` ใส่ Content-Security-Policy พร้อม nonce ใหม่ทุก request ส่วน `next.config.ts` ใส่ `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` และ `Permissions-Policy`
- ถ้าเพิ่มโดเมนภายนอกใหม่ ต้องแก้ `src/server/content-security-policy.ts` และเทสต์ของมัน
- CI รัน `npm audit --audit-level=high` ทุก push

## ความเป็นส่วนตัว

- **ตำแหน่งรถเป็นข้อมูลสาธารณะ.** ใครเปิดหน้าเว็บก็เห็นตำแหน่งล่าสุดของรถทั้ง 3 คัน ตาราง `vehicle_positions` เปิดให้ anon อ่านได้ ห้ามเพิ่มข้อมูลของคนขับ เช่น ชื่อหรือเบอร์โทร ลงในตารางนี้
- **ตำแหน่งของผู้พักอาศัยไม่ออกจากเบราว์เซอร์.** ใช้หาจุดขึ้นรถที่ใกล้ที่สุดในเครื่อง ส่วน `/api/route` รับแค่รหัสรถกับรหัสจุดขึ้นรถ ขอตำแหน่งเฉพาะตอนผู้ใช้กดปุ่ม `จุดขึ้นรถใกล้ฉัน`
- ไม่มีบัญชีผู้ใช้ ไม่มี cookie ติดตาม และไม่มี analytics
- หน้าเว็บตั้ง `robots: noindex`

## รายงานปัญหาความปลอดภัย

แจ้งเจ้าของ repo โดยตรง ห้ามเปิด issue สาธารณะที่มีรายละเอียดการโจมตีหรือ secret
