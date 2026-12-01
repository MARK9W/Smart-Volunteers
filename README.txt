MARK.SATHINGPHRA แอปมือถือ (PWA)  เวอร์ชัน sheets7-20261201-r81-quiet-refresh

ขั้นที่ 1  เตรียมเซิร์ฟเวอร์ (Apps Script)
 1. วาง Code.gs, Index.html, Appbundle.gs เวอร์ชัน r81 แล้ว Deploy > Manage deployments > แก้ไข > New version
 2. ตั้งค่า Execute as: Me  และ Who has access: Anyone
 3. คัดลอกลิงก์ Web App (ลงท้าย /exec) ทดสอบโดยเปิด  ลิงก์/exec?ping=1  ต้องเห็น {"ok":true,...}

ขั้นที่ 2  ใส่ลิงก์
 เปิดไฟล์ config.js ด้วย Notepad แล้ววางลิงก์ เช่น
   API_URL: 'https://script.google.com/macros/s/xxxxxxxx/exec'

ขั้นที่ 3  นำขึ้นเว็บ (ต้องเป็น https) เลือกอย่างใดอย่างหนึ่ง
 ก) Netlify Drop: เข้า https://app.netlify.com/drop สมัคร/เข้าสู่ระบบ แล้วลากโฟลเดอร์นี้ไปวาง
 ข) GitHub Pages: สร้าง repository แบบ Public > Add file > Upload files (ลากไฟล์ทั้งหมดรวมโฟลเดอร์ icons)
    > Settings > Pages > Deploy from a branch > main / (root)

ขั้นที่ 4  ติดตั้งบนมือถือ (ส่งลิงก์เว็บจากขั้นที่ 3 ให้ผู้ใช้)
 Android (Chrome): กดปุ่ม "ติดตั้ง" หรือเมนู ⋮ > ติดตั้งแอป / เพิ่มลงในหน้าจอหลัก
 iPhone (Safari): ปุ่มแชร์ > เพิ่มไปยังหน้าจอโฮม
 ถ้าเปิดจาก LINE ให้เลือก "เปิดในเบราว์เซอร์" ก่อน
 ครั้งแรกให้อนุญาตการใช้ตำแหน่ง (GPS) และกล้อง

การอัปเดตในอนาคต
 หน้าแอปบนเว็บนี้แยกจาก Apps Script ถ้าแก้หน้าจอหรือฟังก์ชัน ต้องอัปโหลดชุดไฟล์ใหม่ด้วย
 (เก็บลิงก์ใน config.js ไว้ และเก็บโฟลเดอร์ icons ไว้ในชุดเดียวกัน) ใช้งานต้องมีอินเทอร์เน็ต
 ไฟล์ที่ต้องเป็นเวอร์ชันเดียวกัน: index.html, app.js, sw.js (r81) และฝั่ง Apps Script (Code.gs, Index.html, Appbundle.gs r81)
 หลังอัปโหลดชุดใหม่ ให้ปิดแอปแล้วเปิดใหม่ 2 ครั้ง เพื่อให้ Service Worker รุ่นใหม่ทำงาน
