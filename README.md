# مسجّل بيانات نعاس السائق — Driver Drowsiness Data Recorder

تطبيق ويب للهاتف يسجّل جلسات المتطوعين وفق بروتوكول مشروع كشف نعاس السائق. يعمل كاملاً داخل المتصفح، ولا يرسل أي بيانات إلى الإنترنت.

## النشر على GitHub Pages / Deploy

1. أنشئ مستودعاً جديداً على GitHub (مثلاً `drowsiness-recorder`).
2. ارفع إليه ملفات هذا المجلد كما هي: `index.html` و`style.css` و`app.js` و`manifest.webmanifest` و`icon-192.png` و`icon-512.png`.
3. من **Settings ← Pages** اختر **Deploy from a branch**، ثم الفرع `main` والمجلد `/ (root)`، واحفظ.
4. بعد دقيقة يصبح الرابط: `https://USERNAME.github.io/drowsiness-recorder/`
5. ضع الرابط في دليل الطالب.

الكاميرا لا تعمل إلا من رابط يبدأ بـ `https`، وGitHub Pages يوفّر ذلك تلقائياً.

## ما يحفظه التطبيق / Output

لكل جلسة ملفان بالاسم نفسه:

| الملف | المحتوى |
| --- | --- |
| `P07_B.webm` (أو `.mp4` على iPhone) | فيديو الكاميرا الأمامية دون صوت، غير معكوس |
| `P07_B.json` | بيانات الجلسة، ومصفوفة `segments` فيها لكل مقطع: `label` و`kind` و`rep` و`start_ms` و`end_ms` |

- الأوقات بالملّي ثانية من بداية الفيديو، فتطابق `cv2.CAP_PROP_POS_MSEC` مباشرة.
- `kind`: `prep` (يقرأ التعليمة، يُستبعد) أو `action` (الحركة، وتصنيفها في `label`) أو `rest` (عينان مفتوحتان، `label = open_rest`).
- يُنصح بحذف أول 500 ملّي ثانية من كل مقطع `action` (`suggested_trim_ms`) لأن المتطوع يتأخر في الاستجابة.
- جلسة R (نعاس حقيقي): مقطع واحد `natural`، مع `kss_before` و`kss_after` و`markers_ms` (علامات المراقب).
- الجلسة الناقصة يحمل اسمها `_incomplete_HHMM`، وفيها `complete: false`.

## قراءة الملفين في Python / Reading in Python

```python
import json, cv2

meta = json.load(open("P07_B.json", encoding="utf-8"))
segs = [s for s in meta["segments"] if s["kind"] != "prep"]

def label_at(ms):
    for s in segs:
        if s["start_ms"] + (meta["suggested_trim_ms"] if s["kind"] == "action" else 0) <= ms < s["end_ms"]:
            return s["label"]
    return None  # prep or trimmed

cap = cv2.VideoCapture(meta["video_file"])
while True:
    ok, frame = cap.read()
    if not ok:
        break
    t = cap.get(cv2.CAP_PROP_POS_MSEC)
    lab = label_at(t)
    # ... احفظ الإطار مع تصنيفه / save the frame with its label
```

## الإعدادات / Settings

في أول `app.js`: مدة الاستعداد `PREP_SEC`، وجودة الفيديو `BITRATE`، والجملة المقروءة `SENTENCE`، وسيناريو الجلسة `SCRIPT` (يطابق جدول خطة المشروع).
