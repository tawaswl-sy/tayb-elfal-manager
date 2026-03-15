# مدير البلدية — دليل التثبيت والبناء

## 📋 المتطلبات

| البرنامج | الإصدار | الرابط |
|---------|---------|--------|
| Node.js | 18+ (يُفضَّل 22) | https://nodejs.org |
| npm | 8+ | مدمج مع Node.js |
| Git | أي إصدار | https://git-scm.com (اختياري) |

---

## 🚀 التشغيل المباشر (بدون Electron)

> للاستخدام الفوري كتطبيق ويب محلي — بدون أي تثبيت إضافي

```bat
cd municipality-dms
start.bat
```

أو مباشرة:
```bat
node server.js
```

سيفتح المتصفح تلقائياً على: `http://localhost:3000`

---

## 🖥️ تحويل إلى تطبيق سطح مكتب (Electron)

### الخطوة 1 — تثبيت المكتبات

```bat
cd municipality-dms
npm install
```

سيقوم npm بتثبيت:
- `electron` — إطار التطبيق
- `electron-builder` — أداة البناء والحزم
- `better-sqlite3` — قاعدة بيانات SQLite

> ⚠️ **ملاحظة:** `better-sqlite3` يحتاج مترجم C++.
> على Windows، شغّل هذا الأمر أولاً:
> ```bat
> npm install --global windows-build-tools
> ```
> أو ثبِّت "Visual Studio Build Tools" من:
> https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022

---

### الخطوة 2 — تثبيت مكتبات البريفيو (اختياري)

لمعاينة ملفات Word وExcel داخل التطبيق:

```bat
npm install mammoth xlsx
copy node_modules\mammoth\mammoth.browser.min.js lib\mammoth.browser.min.js
copy node_modules\xlsx\dist\xlsx.full.min.js lib\xlsx.full.min.js
```

---

### الخطوة 3 — تشغيل Electron (وضع التطوير)

```bat
npm start
```

أو بوضع المطور (مع DevTools):
```bat
npm run dev
```

---

### الخطوة 4 — بناء ملف التثبيت (.exe)

#### بناء مُثبِّت NSIS (64-bit)
```bat
npm run build
```
الملف الناتج: `dist\مدير-البلدية-Setup-2.0.0.exe`

#### بناء نسخة محمولة (Portable) — بدون تثبيت
```bat
npm run build
```
الملف الناتج: `dist\مدير-البلدية-portable-2.0.0.exe`

#### بناء نسخة 32-bit (للأجهزة القديمة)
```bat
npm run build:ia32
```

---

## 📦 هيكل الملفات بعد التثبيت

```
municipality-dms/
├── main.js              ← نقطة دخول Electron
├── server.js            ← الخادم المدمج
├── database.js          ← طبقة SQLite
├── migrate.js           ← هجرة JSON → SQLite
├── package.json         ← إعدادات المشروع
├── icon.png             ← أيقونة التطبيق (512×512)
├── icon.ico             ← أيقونة Windows
├── LICENSE.txt          ← ترخيص
│
├── build/               ← أصول البناء
│   ├── icon.ico
│   ├── icon.png
│   └── icon_*x*.png
│
├── lib/                 ← مكتبات JavaScript
│   ├── mammoth.browser.min.js  ← معاينة DOCX
│   └── xlsx.full.min.js        ← معاينة Excel
│
├── dashboard.html       ← الواجهة الرئيسية
├── employees.html       ← إدارة الموظفين
├── machinery.html       ← إدارة الآليات
├── activity.html        ← سجل النشاط
├── login.html           ← صفحة الدخول
├── setup.html           ← معالج الإعداد
│
└── dist/                ← ملفات البناء (تُنشأ تلقائياً)
    ├── مدير-البلدية-Setup-2.0.0.exe
    └── مدير-البلدية-portable-2.0.0.exe
```

---

## 💾 مواقع البيانات

عند التشغيل كـ Electron، تُحفظ البيانات في:

| نظام التشغيل | المسار |
|-------------|--------|
| Windows | `C:\Users\<اسم المستخدم>\AppData\Roaming\municipality-manager\` |
| Linux | `~/.config/municipality-manager/` |
| macOS | `~/Library/Application Support/municipality-manager/` |

البيانات المحفوظة:
- `municipality.db` — قاعدة بيانات SQLite (الموظفون، الآليات، الإعدادات)
- `مستندات_البلدية/` — جميع الوثائق المرفوعة
- `backups/` — النسخ الاحتياطية
- `machinery_photos/` — صور الآليات

---

## 🔄 هجرة البيانات

إذا كان لديك بيانات من الإصدار القديم (JSON files)، تتم الهجرة **تلقائياً** عند أول تشغيل.

للهجرة اليدوية:
```bat
node migrate.js
```

---

## 🔧 استكشاف الأخطاء

### خطأ: `better-sqlite3` لا يتثبت
```bat
npm install --global node-gyp
npm install --global windows-build-tools
npm install
```

### خطأ: `electron-builder` يفشل في البناء
```bat
npm install --global electron-rebuild
electron-rebuild
npm run build
```

### التطبيق لا يفتح بعد البناء
1. تحقق من `dist/` للملف الناتج
2. شغّل بصلاحيات المدير (Run as Administrator)
3. تأكد من أن Windows Defender لا يحجب الملف

### قاعدة البيانات تالفة
احذف `municipality.db` في مجلد البيانات وستُعاد الهجرة تلقائياً من JSON (إذا كانت موجودة)

---

## 📞 الدعم التقني

**تواصل لخدمات الإنترنت**
- حامد فرحان الحماده
- 📞 +963 987 512 721
- ✉️ tawaswl@outlook.com
- 📍 دير الزور — الحلوة — سوريا
