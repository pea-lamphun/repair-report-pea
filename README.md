# ระบบแจ้งซ่อม — PEA ลำพูน

ระบบแจ้งซ่อม/แจ้งข้อเสนอแนะปรับปรุงสถานที่ทำงาน ของ กฟจ.ลำพูน แยกออกมาจากระบบ Unsafe Report โดยใช้ขั้นตอนเดิม

- ใช้งาน: https://pea-lamphun.github.io/repair-report-pea/
- ฟอร์มแจ้งเรื่อง (ลิงก์ของ QR Code): https://pea-lamphun.github.io/repair-report-pea/?page=report

## ขั้นตอน

แจ้งเรื่อง → จป.วิชาชีพ มอบหมายหน่วยงาน → หัวหน้าหน่วยงานตอบรับ (ทำได้ทันที / ขอหารือผู้บริหาร) → แนบรูปหลังการแก้ไข → จป.วิชาชีพ อนุมัติปิดงาน หรือตีกลับ

## ข้อมูล

- Firebase project `unsafe-report` (ตัวเดียวกับ Unsafe Report) เก็บเรื่องแจ้งซ่อมที่ `repairs/`
- ใช้ร่วมกับ Unsafe Report: `empLookup`, `empPeople`, `lineUsers`, `config/adminEmails`, `config/unitPasswordHash`
- แจ้งเตือน LINE ผ่าน webhook ตัวเดียวกับ Unsafe Report
