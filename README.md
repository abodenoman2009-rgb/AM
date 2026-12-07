# ستوديو صدى (Sada Studio)

تطبيق ويب متكامل (Full-Stack) باللغة العربية (RTL) لإضافة المؤثرات الصوتية ومعالجة ملفات الصوت والفيديو، مع معاينة فورية عبر Web Audio API ومعالجة وتصدير احترافيين على الخادم باستخدام FFmpeg.

## البنية والمجلدات
- `client/`: واجهة React + TypeScript + Vite + Tailwind CSS v4 (معاينة فورية، موجة صوتية، مشغّل فيديو مدمج، 30 تأثيراً جاهزاً، موازن 5 نطاقات، مقارنة فورية، تراجع/إعادة).
- `server/`: خادم Express + TypeScript مع `multer` و`fluent-ffmpeg` و`ffmpeg-static` و`ffprobe-static` و`helmet` و`cors` و`express-rate-limit` و`zod`.
- `shared/`: نموذج الإعدادات الموحّد (Zod + TypeScript) وملف التأثيرات الجاهزة `presets.json`.

---

## التشغيل المحلي

### المتطلبات
- Node.js 20 أو أحدث
- (اختياري) تثبيت `ffmpeg` على النظام لدعم كافة الفلاتر، أو الاعتماد على `ffmpeg-static` المدمج.

### الخطوات
1. ثبّت الحزم:
   ```bash
   npm install
   ```
2. أنشئ ملف البيئة:
   ```bash
   cp .env.example .env
   ```
3. شغّل بيئة التطوير (الخادم + الواجهة معاً على المنفذ 3000):
   ```bash
   npm run dev
   ```
   أو شغّل الخادم والواجهة في عمليتين منفصلتين (`5173` للواجهة و`3000` للخادم):
   ```bash
   npm run dev:split
   ```
4. افتح المتصفح على `http://localhost:3000`.

### الأوامر المتاحة
- `npm run build` — بناء الواجهة للإنتاج داخل `client/dist`.
- `npm start` — تشغيل خادم الإنتاج الذي يخدم الـ API وملفات الواجهة المبنية معاً.
- `npm test` — تشغيل اختبارات Vitest لبناء سلسلة الفلاتر والتحقق من الإعدادات.
- `npm run lint` — فحص أنواع TypeScript.

---

## التشغيل عبر Docker

```bash
docker compose up --build
```
سيعمل التطبيق على `http://localhost:3000` مع وجود `ffmpeg` المثبّت داخل صورة `node:20-slim`.

---

## النشر على Render أو Railway أو VPS

### النشر على Render / Railway (باستخدام `Dockerfile`)
1. ارفع المشروع إلى مستودع GitHub.
2. أنشئ خدمة ويب جديدة (**Web Service**) واختر **Docker** كبيئة تشغيل.
3. عيّن متغيرات البيئة التالية:
   - `PORT=3000`
   - `NODE_ENV=production`
   - `MAX_DURATION_SECONDS=60`
   - `MAX_FILE_MB=100`
   - `MAX_CONCURRENT_JOBS=2`
   - `JOB_TIMEOUT_SECONDS=120`
   - `CORS_ORIGINS=https://your-domain.onrender.com`
4. اضبط مسار فحص الصحة (**Health Check Path**) على `/api/health`.

### النشر على خادم VPS (Ubuntu / Debian)
```bash
sudo apt update && sudo apt install -y ffmpeg docker.io docker-compose-v2
git clone <REPO_URL> sada-studio && cd sada-studio
cp .env.example .env
# عدّل CORS_ORIGINS في .env ليطابق نطاقك
docker compose up -d --build
```
ثم ضع Nginx أو Caddy أمام المنفذ `3000` لتفعيل HTTPS وزيادة `client_max_body_size 110M;`.
