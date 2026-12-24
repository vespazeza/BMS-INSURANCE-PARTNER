# เชื่อมระบบลงทะเบียน/วิดีโอกับฐานข้อมูลจริง (Docker)

## Intent / Why
Prototype 5 หน้า (.dc.html) ที่มีอยู่เป็น mock ล้วน ข้อมูลหายเมื่อรีเฟรช ต้องใช้งานจริงพรุ่งนี้
(คนลงทะเบียน แอดมินอัปโหลดวิดีโอ คนลงทะเบียนดู/โหลดวิดีโอ แอดมินตรวจสอบรายชื่อ/สถิติการโหลด)

## Goals
- ฟอร์มลงทะเบียน (Main) บันทึกลง DB จริง
- แอดมินอัปโหลดวิดีโอ (AdminVideos) → ไฟล์เก็บจริง, เผยแพร่/ซ่อน/ลบได้จริง
- ผู้ลงทะเบียนที่ยืนยันอีเมลแล้วดู/โหลดวิดีโอได้จริง (Videos) และระบบบันทึกว่าใครโหลดวิดีโอไหนเมื่อไร
- แอดมินดูรายชื่อผู้สมัครจริง + สถานะโหลดวิดีโอ (AdminPeople), ค้นหาได้
- แอดมินดูสรุปภาพรวมจริง: ยอดรวม, โหลดแล้ว/ยังไม่โหลด, กราฟรายวัน, อันดับวิดีโอที่ถูกโหลด, ลงทะเบียนล่าสุด (AdminSummary)
- รันทั้งระบบด้วย `docker compose up` คำสั่งเดียว

## Non-goals (รอบนี้)
- ไม่มีระบบ auth/login สำหรับแอดมิน (หน้าแอดมินเข้าผ่าน URL ตรง ๆ เหมือนเดิม — เพิ่มทีหลังได้ถ้าจำเป็น)
- ไม่ทำ public hosting/โดเมน/HTTPS (ใช้ในเครื่อง/เครือข่ายงานพรุ่งนี้)
- ไม่ทำ CSV export จริง (ปุ่มเดิมเก็บเป็น mock message ต่อไป)
- ไม่เปลี่ยนดีไซน์/เลย์เอาต์หน้าเดิม

## Constraints
- ต้องเสร็จและรันได้ภายในวันนี้/พรุ่งนี้
- หน้า `.dc.html` เดิมต้องยังเปิดผ่าน `x-dc` runtime (react.js/react-dom.js/support.js) ได้เหมือนเดิม

## Approach (ตกลงแล้ว)
Node.js (Express) + PostgreSQL, รันด้วย Docker Compose 2 service:
- `app`: Express — เสิร์ฟไฟล์ static เดิมทั้งหมด + REST API, เก็บไฟล์วิดีโอที่อัปโหลดบน volume
- `db`: Postgres 16, มี volume สำหรับข้อมูลถาวร

ทางเลือกที่ไม่ใช้: SQLite (เร็วกว่าตั้งนิดหน่อยแต่ผู้ใช้ระบุอยากได้ตาราง+Docker ชัดเจน, Postgres รองรับ concurrent เขียนจากหลายคนลงทะเบียนพร้อมกันได้ดีกว่า)

## Data model
- `registrants(id, name, company, role, email unique, phone, consent, created_at)`
- `videos(id, title, filename, size_bytes, is_live, created_at)`
- `video_events(id, registrant_email, video_id, event text check in ('view','download'), created_at)`

## API (ย่อ)
- `POST /api/register` — สร้างผู้ลงทะเบียน (กันอีเมลซ้ำ)
- `GET /api/videos` — วิดีโอที่เผยแพร่แล้ว (หน้า Videos ใช้)
- `POST /api/unlock` — ยืนยันอีเมลมีอยู่ใน registrants ไหม
- `GET /api/videos/:id/file?email=` — stream ไฟล์ + บันทึก video_events(download) ถ้า email ลงทะเบียนแล้ว
- `GET /api/admin/videos` / `POST /api/admin/videos` (multipart upload) / `PATCH /api/admin/videos/:id` (toggle live) / `DELETE /api/admin/videos/:id`
- `GET /api/admin/registrants?q=` — รายชื่อ + สถานะโหลด
- `GET /api/admin/summary?days=7|14` — สถิติรวม

## Left to the builder
- โครงสร้างไฟล์ Express (routes/db ไฟล์เดียวหรือแยกไฟล์) — เลือกให้เร็วที่สุด
- การ validate รายละเอียดย่อย (เบอร์โทร/อีเมล) อิงตาม regex เดิมในหน้า Main.dc.html
- ชื่อไฟล์ env vars ของ Postgres ฯลฯ
