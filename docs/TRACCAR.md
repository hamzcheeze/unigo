# ใช้ Traccar Client แทนแอปคนขับ

คนขับติดตั้ง Traccar Client ฟรีจาก Google Play หรือ App Store แอปส่งพิกัดไปที่ `/api/traccar/<token>` ของเว็บนี้โดยตรง ไม่ต้องมีเซิร์ฟเวอร์ Traccar

## ที่อยู่ปลายทางของแต่ละคัน

```
https://unio3.vercel.app/api/traccar/<token ของคันนั้น>
```

token คือค่าเดียวกับใน `DRIVER_TOKENS_JSON` ของคันนั้น ไม่ต้องเพิ่ม env ใหม่ Traccar Client ใส่ header เองไม่ได้ token จึงอยู่ใน path แทน bearer header ผลคือ token จะไปปรากฏใน access log ของ Vercel และในหน้าตั้งค่าของแอป ถ้า token รั่วให้เปลี่ยนค่าใน `DRIVER_TOKENS_JSON` แล้ว deploy ใหม่

Device identifier ในแอปต้องเป็น `SHUTTLE-01`, `SHUTTLE-02` หรือ `SHUTTLE-03` และต้องตรงกับเจ้าของ token ถ้าไม่ตรง เซิร์ฟเวอร์ตอบ 403

## ตั้งค่าด้วย QR

แอปสแกน QR ได้จากหน้าตั้งค่า ถ้าเป็นลิงก์ https แอปใช้ origin รวมกับ path เป็น Server URL แล้วนำ query ไปเป็นค่าตั้งค่า ให้สร้าง QR จากลิงก์นี้คันละอัน และอย่าส่ง QR นี้ในกลุ่มแชต

```
https://unio3.vercel.app/api/traccar/<token>?id=SHUTTLE-01&accuracy=highest&distance=0&interval=1&angle=0&heartbeat=0&stop_detection=false&buffer=false&wakelock=true
```

- `accuracy=highest` เปิด GPS ตลอด บน iOS ต้องตั้งค่านี้ interval จึงจะมีผล
- `distance=0` และ `interval=1` ขอพิกัดตามเวลา ตัวเลขนี้เป็นแค่คำขอ เราไม่รู้ค่าต่ำสุดที่แอปยอม และบน iOS ระบบเป็นคนตัดสิน
- `stop_detection=false` บังคับให้แอปอยู่สถานะกำลังเคลื่อนที่ตลอด ถ้าเปิดไว้ แอปจะหยุดส่งตอนรถจอดรอ แล้วหน้าเว็บจะขึ้นว่าพิกัดเก่าหลังผ่านไป 10 วินาที
- `buffer=false` ไม่เก็บพิกัดตอนเน็ตหลุดแล้วส่งย้อนหลัง พิกัดที่เก่ากว่า 15 วินาทีใช้แสดงเป็นตำแหน่งสดไม่ได้อยู่แล้ว
- `wakelock=true` ใช้ได้เฉพาะ Android ช่วยตอนล็อกจอ

ต้องเปิดสิทธิ์ตำแหน่งแบบ "ตลอดเวลา" และปิดการประหยัดแบตเตอรี่ของแอปนี้ ดูวิธีของแต่ละยี่ห้อได้ที่ https://dontkillmyapp.com

## สิ่งที่ endpoint รับ

- รับทั้ง GET และ POST แบบ query string, form และ JSON ใช้ชื่อฟิลด์ตามโปรโตคอล OsmAnd ของ Traccar คือ `id`, `lat`, `lon`, `location`, `timestamp`, `speed`, `bearing`, `heading`, `accuracy`, `valid` ส่วน JSON ใช้ `device_id` และ `location.coords`
- speed ที่มาทาง query หรือ form ถือว่าเป็น knots ตามแบบ Traccar แล้วแปลงเป็น m/s ส่วน speed ใน JSON ถือว่าเป็น m/s ยังไม่ได้ยืนยันกับแอปจริงว่าส่งหน่วยไหน
- ถ้าไม่มี timestamp จะไม่รับ เพราะต้องใช้เวลาที่จับพิกัดจริง ไม่ใช่เวลาที่เซิร์ฟเวอร์ได้รับ
- พิกัดที่เก่า เป็นพิกัดปลอม (mock) หรือมาผิดลำดับจะไม่ถูกบันทึก แต่เซิร์ฟเวอร์ยังตอบ 200 พร้อม `accepted: false` เพื่อไม่ให้คิวในเครื่องค้าง
- token ผิดตอบ 401 รหัสรถไม่ตรงตอบ 403 ข้อมูลเสียตอบ 400 ฐานข้อมูลล่มตอบ 503

ฐานข้อมูลใช้ฟังก์ชัน `ingest_position` เดิม ไม่มี migration ใหม่ แต่ละคันมี session_id คงที่ 1 ค่าต่อวันตามเวลากรุงเทพ และใช้ `capturedAtMs` เป็น sequence

ห้ามใช้แอป Android เดิมกับคันเดียวกันในวันเดียวกัน เพราะเมื่อแอปเดิมส่งพิกัดเข้ามา session ของ Traccar วันนั้นจะถูกปิด แล้วพิกัดจาก Traccar ของคันนั้นจะถูกปฏิเสธจนถึงเที่ยงคืน

## ยังต้องทดสอบกับเครื่องจริง

- Traccar Client รุ่นปัจจุบันต้องใช้ Android 7.0 (API 24) ขึ้นไป และ iOS 15 ขึ้นไป
- ต้องดูว่าแอปส่ง request หน้าตาแบบไหน ทั้ง method, query, form หรือ JSON และหน่วยของ speed
- ต้องดูว่าแอปส่งบ่อยแค่ไหนตอนจอดรอและตอนล็อกจอ ทั้งบน Android และ iOS
- ต้องดูว่าแอปต่อท้าย URL ด้วย `/` หรือเปล่า ถ้าใช่ Next.js จะ redirect
