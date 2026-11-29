# โครงสร้างระบบ

ระบบมี 3 ส่วน มือถือคนขับส่งพิกัดเข้ามา server เก็บพิกัดล่าสุดใน Supabase และหน้าเว็บของลูกบ้านรับพิกัดแบบ realtime แล้วคำนวณ ETA ในเบราว์เซอร์

```
Traccar Client ──HTTPS──> /api/traccar/<token> ─┐
แอป Android เดิม ─HTTPS──> /api/positions ───────┼─> ingest_position (RPC) ─> vehicle_positions
                                                 │                               │
เบราว์เซอร์ลูกบ้าน <──────── Supabase Realtime ──────────────────────────────────┘
      │
      └──POST {vehicleId, stopId}──> /api/route ──> TomTom Routing (cache 30 วินาที)
```

## Layer

| Layer             | โฟลเดอร์          | หน้าที่                                                                          | import ได้จาก                  |
| ----------------- | ---------------- | ----------------------------------------------------------------------------- | ----------------------------- |
| Route และ page    | `src/app`        | รับ HTTP แปลง request เป็น input ที่ตรวจแล้ว เรียก service แล้วแปลงผลเป็น status code | `lib`, `server`, `components` |
| Service ฝั่ง server | `src/server`     | อ่าน config, ตรวจ token, คุยกับ Supabase และ TomTom                              | `lib`                         |
| Domain            | `src/lib`        | กฎของระบบเป็น pure function เช่น ความสดของ GPS, จุดขึ้นรถ, ETA, การยืนยันว่ารถถึง      | `lib` เท่านั้น                   |
| View              | `src/components` | React component และ hook ฝั่งเบราว์เซอร์                                          | `lib`                         |

กฎเหล่านี้ ESLint บังคับใน `eslint.config.mjs`

- `src/lib` ห้าม import React, Next.js, Supabase, Leaflet, `node:*`, `src/server` และ `src/components`
- `src/components` ห้าม import `src/server`
- อ่าน `process.env` ได้แค่ใน `src/server/config.ts` (server) และ `src/lib/public-config.ts` (ค่า `NEXT_PUBLIC_`) ยกเว้น `NODE_ENV`

## การเรียกใช้ service

- route handler เป็นชั้นบาง ๆ ลำดับคือ อ่าน body ด้วย `readRequestJson` หรือ `readRequestText`, ตรวจด้วย zod, ขอ config จาก `ingestionConfig()` หรือ `routingConfig()`, เรียก service แล้วตอบด้วย `jsonReply`
- service คืนผลเป็น discriminated union ของ domain เช่น `RouteOutcome` และไม่รู้จัก HTTP status ตาราง `STATUS_BY_ERROR` ใน route handler เป็นตัวแปลงผลเป็น status
- config อ่านค่าใหม่ทุกครั้งที่ถูกเรียก test จึงตั้ง `process.env` ก่อนเรียก handler ได้
- ตรวจข้อมูลที่ขอบระบบครั้งเดียว ข้างในให้เชื่อ type

## โมดูลหลัก

| ไฟล์                                               | เป็นเจ้าของเรื่อง                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `src/lib/domain.ts`                               | schema ของพิกัด, `freshness`, `usableRoutePosition` (สด, คันเดียวกัน, ความแม่นยำไม่เกิน 50 m) |
| `src/lib/pickups.ts`                              | จุดขึ้นรถ, พื้นที่ให้บริการ, schema ของเส้นทาง                                                  |
| `src/lib/route-signal.ts`                         | state machine ที่รอให้ GPS นิ่งก่อนโหลดเส้นทาง และ latch ของสถานะ `ไม่มีสัญญาณ GPS`             |
| `src/lib/pickup-route-cache.ts`                   | cache เส้นทางต่อคู่รถกับจุดขึ้นรถ และนโยบาย retry                                             |
| `src/lib/route-estimate.ts`, `remaining-route.ts` | ETA และระยะทางที่เหลือ                                                                   |
| `src/lib/pickup-arrival.ts`                       | state machine ที่ยืนยันว่ารถถึงแล้ว และตั้งเวลา reload                                         |
| `src/server/ingestion.ts`, `traccar.ts`           | ตรวจ token ของคนขับ, กฎเวลาของพิกัด, แปลงข้อมูลจาก Traccar                                 |
| `src/server/road-routing.ts`                      | อ่าน snapshot ของรถ, เรียก TomTom, cache และรวม request ซ้ำ                              |
| `src/components/use-vehicle-positions.ts`         | Supabase Realtime หรือ USB stream แยก state ตาม session ของการเชื่อมต่อ                   |
| `src/components/use-pickup.ts`                    | รวมการเลือกจุดขึ้นรถ, GPS signal, route cache, ETA และสถานะไม่มี GPS                        |

## ฐานข้อมูล

- migration อยู่ใน `supabase/migrations/` ทุกไฟล์ที่ apply บนฐานข้อมูลจริงแล้วต้องอยู่ใน `main`
- เขียนตำแหน่งได้ทางเดียวคือ RPC `ingest_position` ด้วย service role ส่วน anon อ่าน `vehicle_positions` ได้อย่างเดียว
- `tests/verify-postgres.sh` ใช้ทดสอบ migration ทุกไฟล์กับ Postgres เปล่า CI รันให้ทุก push
