# UniPlan Project Rules (`AGENTS.md`)

กฎต่อไปนี้เป็นข้อบังคับที่ Agent ต้องปฏิบัติตามทุกครั้งที่พัฒนา แก้ไข หรือดีพลอยโปรเจกต์ **UniPlan** (`e:\Calendar manage`)

---

## 1. ห้ามใช้เครื่องหมาย `:` (Colon) ในข้อความหน้าเว็บโดยเด็ดขาด
- **ห้ามแสดงเครื่องหมาย `:` ในข้อความบนหน้าเว็บ (UI Text)** ทุกตำแหน่ง เช่น หัวข้อ, ป้าย label, การ์ด, ตาราง, ป๊อปอัป, แจ้งเตือน, แถบนับถอยหลัง และข้อความอธิบาย
- ใช้การเว้นวรรค, เครื่องหมายจุด (`09.00 น.` สำหรับเวลาภาษาไทย), ขีดกลาง (`–` / `—`), จุดคั่น (`•`) หรือการแยกกล่อง/บรรทัดแทน
- *(ข้อยกเว้นเชิงเทคนิคเท่านั้น: syntax ของโค้ด เช่น CSS `color: ...`, HTML URL `https://...`, JavaScript object key และข้อมูลภายในที่ส่ง/รับกับ API ซึ่งไม่ได้แสดงเป็น `:` บนหน้าเว็บ)*

## 2. ห้ามใช้อีโมจิโดยเด็ดขาด — ใช้ไอคอนจาก Flaticon 100%
- **ห้ามใช้อีโมจิ** (`🔴`, `🎯`, `🔥`, `⚡`, `📅`, `✅` ฯลฯ) ในหน้าเว็บ UI ทุกจุดโดยเด็ดขาด
- ใช้ไอคอนจาก **[Flaticon UIcons](https://www.flaticon.com/)** (`uicons-regular-rounded` เวอร์ชัน `2.6.0` ที่โหลดใน `index.html`) 100% ด้วยรูปแบบ `<i class="fi fi-rr-..."></i>`
- ทุกคลาส `fi-rr-*` ที่นำมาใช้ต้องตรวจสอบว่ามีอยู่จริงใน Flaticon UIcons 2.6.0 CSS (0 invalid icons, 0 non-Flaticon icon libraries)

## 3. ห้ามตัดขอบตัวอักษรไทย (หัว-หาง / สระบน-ล่างต้องครบ)
- ใช้ฟอนต์ `Inter` คู่กับ `Noto Sans Thai` ทั้งแอป
- กำหนด `line-height` ให้เหมาะสมกับอักษรไทย 4 ระดับ (อย่างน้อย `1.45`–`1.65` สำหรับข้อความภาษาไทย, แท็ก, ปุ่ม, ช่อง input/select และตาราง)
- องค์ประกอบที่ใช้ `overflow: hidden` หรือ `text-overflow: ellipsis` ต้องมี `line-height >= 1.55`, `padding` บน-ล่างอย่างน้อย `1–2px` และ `flex-shrink: 0` (เมื่ออยู่ใน flex column) เพื่อไม่ให้ตัดสระบน วรรณยุกต์ หรือสระล่าง/หางอักษร

## 4. มือถือห้ามล้นจอ (0% Horizontal Overflow)
- ทุกหน้า (`Home`, `Tasks`, `Duty`, `Classes`, `Study`) และทุก Modal บนหน้าจอมือถือ (`360px`–`430px`) และ iPad ต้องไม่ล้นขอบแนวนอน (`scrollWidth <= innerWidth`)
- แถบ Bottom Dock, ฟิลเตอร์, การ์ด และปฏิทินรายเดือนต้องจัดวางให้พอดีความกว้างหน้าจอ และล็อกการเลื่อนพื้นหลังขณะเปิด Modal

## 5. ขั้นตอน Build และ Deploy ที่ต้องทำทุกครั้ง
- หลังแก้โค้ดทุกครั้ง ต้องรัน:
  1. `node build.js` เพื่ออัปเดตทั้ง `public/index.html` และ `docs/index.html`
  2. ตรวจสอบ syntax, ID ซ้ำ, inline handlers, Flaticon UIcons, อีโมจิ และเครื่องหมาย `:` บน UI
  3. อัปโหลดขึ้น Google Apps Script ด้วย `npx @google/clasp push -f`
  4. Commit และ **push ไปยังทั้ง branch `master` และ `main`** (`git push origin master` และ sync `main` แล้ว `git push origin main`) เพื่อให้ GitHub Pages (`https://dev2265-na.github.io/uniplan/`) อัปเดตทันที
- ห้าม commit Discord Webhook URL หรือความลับใด ๆ ลง Git
- ใช้ PowerShell syntax (`;` แทน `&&`)
