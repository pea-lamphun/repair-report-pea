# ระบบแจ้งซ่อม — PEA ลำพูน

ระบบแจ้งซ่อม/แจ้งข้อเสนอแนะปรับปรุงสถานที่ทำงาน ของ PEA ลำพูน (กฟจ.ลำพูน และ กฟส.ในสังกัดทุกแห่ง) แยกออกมาจากระบบ Unsafe Report โดยใช้ขั้นตอนเดิม

- ใช้งาน: https://pea-lamphun.github.io/repair-report-pea/
- ฟอร์มแจ้งเรื่อง (ลิงก์ของ QR Code): https://pea-lamphun.github.io/repair-report-pea/?page=report

## ขั้นตอน

แจ้งเรื่อง → Admin มอบหมายหน่วยงาน → หัวหน้าหน่วยงานตอบรับ (ทำได้ทันที / ขอหารือผู้บริหาร) → แนบรูปหลังการแก้ไข → Admin อนุมัติปิดงาน หรือตีกลับ

## ข้อมูล

- Firebase project `unsafe-report` (ตัวเดียวกับ Unsafe Report) เก็บเรื่องแจ้งซ่อมที่ `repairs/`
- ใช้ร่วมกับ Unsafe Report: `empLookup`, `empPeople`, `config/adminEmails`, `config/unitPasswordHash`
- รหัสหัวหน้าหน่วยงาน (ใช้ร่วมกัน 2 ระบบ): ตรวจที่ `unitKeys/<SHA-256 ของรหัส> = true` — คนทั่วไปถามได้ทีละช่อง แต่ดูรายการไม่ได้ จึงไม่เห็นค่ารหัส · เปลี่ยนรหัสที่หน้า Admin ระบบแจ้งซ่อม → ปุ่ม “รหัสหัวหน้าหน่วยงาน” (เขียน `unitKeys` และ `config/unitPasswordHash` พร้อมกัน)
- LINE แยกจาก Unsafe Report โดยสิ้นเชิง: LINE OA ของระบบแจ้งซ่อมเอง ผู้ใช้ลงทะเบียนในแชต เก็บที่ `repairLineUsers/` (อ่าน/แก้ได้เฉพาะ Admin)

## LINE webhook (`line-webhook/`)

Vercel Serverless Function — deploy เป็นโปรเจกต์ `repair-report-pea-line-webhook` (Root Directory = `line-webhook`)

Environment Variables ที่ต้องตั้งใน Vercel:

| ชื่อ | ได้จาก |
|---|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE Developers → Messaging API → Channel access token (long-lived) |
| `LINE_CHANNEL_SECRET` | LINE Developers → Basic settings → Channel secret |
| `FIREBASE_DB_SECRET` | Firebase → Project settings → Service accounts → Database secrets |

Webhook URL สำหรับ LINE: `https://repair-report-pea-line-webhook.vercel.app/api/webhook`

ในแชต LINE: พิมพ์ “ลงทะเบียน” เลือกหน่วยงาน · เลือก “Admin” แล้วให้ Admin กดยืนยันในหน้าเว็บ (เมนู LINE Users — Admin เดิมได้รับแจ้งใน LINE) · หัวหน้าหน่วยงานใช้ได้ทันที · กฟส.S เลือก “ผจก. (ทุกแผนก)” ได้ · “สถานะ” · “ยกเลิก”
