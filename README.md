# ระบบบันทึกรายรับ-รายจ่ายร้านค้า (Shop Ledger — Fast Vercel Edition)

เวอร์ชันปรับปรุงความเร็วและแก้บั๊กจาก Google Apps Script เดิม โดยแยกหน้าเว็บไปโฮสต์บน **Vercel** และเชื่อมกับ **Google Sheet เดิม** ผ่าน Apps Script JSON API (`apps-script/Code.gs`)

## สิ่งที่ปรับปรุงให้เร็วขึ้น & แก้บั๊กแล้ว

### ด้านความเร็ว
- เลิกใช้ **Tailwind Play CDN** (`cdn.tailwindcss.com`) เปลี่ยนเป็น **Vite + Tailwind CSS v4** แบบ static/minified ทำให้โหลดและเรนเดอร์หน้าแรกเร็วขึ้นมาก
- แยกออกจาก `IFRAME_SANDBOX` ของ Google Apps Script มาอยู่บน Vercel Edge CDN พร้อม cache header (`immutable` สำหรับ `/assets/*`)
- เพิ่ม `preconnect` สำหรับ Google Fonts (`Prompt`)
- **Pagination ในตาราง** แสดง 100 รายการล่าสุดก่อน พร้อมปุ่ม *"โหลดเพิ่มเติม"* ไม่หน่วงแม้มีหลายพันรายการ
- **Debounced `localStorage` cache** และ **Offline Queue** บันทึกหน้าร้านได้ทันทีแม้เน็ตหลุด และจะซิงค์ขึ้น Sheet อัตโนมัติเมื่อกลับมาออนไลน์
- หลังบ้าน **`apps-script/Code.gs`** เพิ่ม `CacheService` (30 วินาที) สำหรับอ่านข้อมูลเร็วขึ้น, `LockService` กันข้อมูลชนกัน, และตรวจเช็ค `id` ซ้ำ (idempotent)

### ด้านความถูกต้องและความปลอดภัย
- **แก้บั๊ก Timezone:** เปลี่ยนตัวกรอง *"วันนี้"* / *"เดือนนี้"* จาก `toISOString()` (UTC) เป็นเวลาท้องถิ่น (ไทย UTC+7) แก้ปัญหารายการช่วง 00:00–06:59 น. หาย
- **แก้ช่องโหว่ XSS:** Escape ข้อความทุกช่องก่อน render และเปลี่ยนจาก inline `onclick="..."` เป็น event delegation (`data-delete-id`)
- **แก้ ID ชนกัน:** ใช้ `crypto.randomUUID()` แทน `Date.now()`
- **แก้ Race Condition ตอนลบ:** ลบ/ยกเลิกเฉพาะรายการนั้นๆ ไม่คืนค่าทับ array ทั้งก้อน
- **คิดยอดเป็นหน่วยสตางค์ (Integer):** ป้องกันความคลาดเคลื่อนของทศนิยม floating-point
- **ตรวจสอบค่า `isFinite(amount) && amount > 0`:** ป้องกันค่า `Infinity` หรือค่าติดลบ

---

## วิธีติดตั้งและ Deploy

### ขั้นตอนที่ 1: อัปเดต Google Apps Script (`apps-script/Code.gs`)
1. เปิดโปรเจกต์ Google Apps Script ที่ผูกกับ Google Sheet เดิมของคุณ
2. นำโค้ดจากไฟล์ [`apps-script/Code.gs`](./apps-script/Code.gs) ไปวางแทน `Code.gs` เดิมแล้วกด **Save**
   - *(หมายเหตุ: คงลำดับคอลัมน์เดิม `id, date, type, category, title, amount` ไว้)*
3. กด **Deploy → Manage deployments → Edit → Version: New version → Deploy**
   - ตรวจสอบว่าตั้งค่าเป็น **Execute as: Me** และ **Who has access: Anyone**
4. คัดลอก Web App URL (ลงท้ายด้วย `/exec`)

### ขั้นตอนที่ 2: Deploy บน Vercel
1. เข้า [vercel.com/new](https://vercel.com/new) และเลือก Import Repository นี้ (`bentocmu-wq/shop-ledger`)
2. เพิ่ม Environment Variable:
   - Name: `VITE_GAS_API_URL`
   - Value: `https://script.google.com/macros/s/.../exec` (URL จากขั้นตอนที่ 1)
3. กด **Deploy**

*(หรือสามารถ deploy ได้เลยแล้วกดปุ่ม **⚙️ ตั้งค่า** บนหน้าเว็บเพื่อกรอก Web App URL ทีหลังก็ได้เช่นกัน)*

---

## การพัฒนาและทดสอบในเครื่อง

```bash
npm install
npm test        # รัน unit tests ตรวจ timezone, XSS, float math, sync merge
npm run build   # สร้าง production bundle ใน dist/
npm run dev     # เปิด dev server
```
