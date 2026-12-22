/* مسجّل بيانات نعاس السائق — Driver Drowsiness Data Recorder
 * يعمل كاملاً داخل المتصفح: لا يرسل أي بيانات إلى الإنترنت.
 * Runs fully in the browser; nothing is uploaded.
 */
'use strict';

const APP_VERSION = '1.0';
const PREP_SEC = 5;            // فترة الاستعداد قبل كل مقطع / prep before each segment
const R_MAX_SEC = 15 * 60;     // أقصى مدة لجلسة النعاس الحقيقي / max real-drowsiness session
const BITRATE = 2500000;       // ~2.5 Mbps
const BITRATE_R = 1200000;     // جلسة طويلة بجودة أقل / longer session, lower bitrate

const SENTENCE = 'انطلقت الرحلة من الرمادي في الصباح الباكر، والطريق طويل والجو مشمس. على السائق أن يتوقف للراحة كل ساعتين.';

// سيناريو الجلسة — يطابق جدول خطة المشروع / Session script — matches the plan's table
const SCRIPT = [
  { label: 'calibration', name: 'معايرة',        how: 'انظر إلى الكاميرا وعيناك مفتوحتان، دون حركة.',                          reps: 1, act: 10, text: 'انظر إلى الكاميرا' },
  { label: 'normal',      name: 'طبيعي',         how: 'انظر حولك وارمش كعادتك، كأنك تقود.',                                    reps: 1, act: 30, text: 'انظر حولك وارمش كعادتك' },
  { label: 'closed',      name: 'إغلاق قصير',    how: 'عند الصفارة العالية أغمض عينيك، وعند الصفارتين افتحهما.',              reps: 5, act: 2,  rest: 3, text: 'أغمض عينيك' },
  { label: 'microsleep',  name: 'إغلاق طويل',    how: 'أغمض عينيك كأنك تغفو، ولا تفتحهما حتى تسمع الصفارتين.',               reps: 3, act: 4,  rest: 3, text: 'أغمض عينيك كأنك تغفو' },
  { label: 'heavy_eyes',  name: 'عينان ثقيلتان', how: 'أرخِ جفنيك كأنك متعب جداً، دون أن تغمضهما تماماً.',                    reps: 1, act: 15, text: 'أرخِ جفنيك كأنك متعب' },
  { label: 'yawn',        name: 'تثاؤب',          how: 'تثاءب تثاؤباً كاملاً عند كل صفارة عالية.',                              reps: 3, act: 5,  rest: 3, text: 'تثاءب الآن' },
  { label: 'talking',     name: 'كلام',           how: 'اقرأ الجملة بصوت مسموع، وأعدها حتى نهاية الوقت.',                       reps: 1, act: 20, text: SENTENCE, long: true },
  { label: 'smile',       name: 'ابتسامة وضحك',  how: 'ابتسم ثم اضحك بشكل طبيعي.',                                              reps: 1, act: 10, text: 'ابتسم ثم اضحك' },
  { label: 'head_drop',   name: 'سقوط الرأس',    how: 'عند الصفارة العالية أسقط رأسك للأمام ببطء، وعند الصفارتين ارفعه.',      reps: 3, act: 3,  rest: 3, text: 'أسقط رأسك للأمام' },
  { label: 'look_away',   name: 'التفات',         how: 'انظر إلى يسارك نحو المرآة الجانبية، وعُد عند الصفارتين.',               reps: 3, act: 2,  rest: 3, text: 'انظر إلى يسارك' },
];

// نسخة قصيرة للتدريب / short practice version
const PRACTICE = SCRIPT.map(s => ({ ...s, reps: 1, act: Math.min(s.act, s.long ? 6 : (s.rest ? s.act : 4)), rest: s.rest ? 2 : undefined }));

const COND = {
  A: { name: 'day',        ar: 'إضاءة نهارية، دون نظارة' },
  B: { name: 'low_light',  ar: 'إضاءة ضعيفة أو ليلية' },
  C: { name: 'glasses',    ar: 'بنظارة' },
  R: { name: 'real_drowsy', ar: 'نعاس حقيقي أمام حاسوب' },
};
const NEXT_COND = { A: 'B', B: 'C', C: null, R: null };

const KSS = [
  'يقظ للغاية', 'يقظ جداً', 'يقظ', 'يقظ إلى حدٍّ ما', 'لا يقظ ولا نعسان',
  'بعض علامات النعاس', 'نعسان، دون جهد للبقاء مستيقظاً', 'نعسان، أبذل بعض الجهد للبقاء مستيقظاً',
  'نعسان جداً، أقاوم النوم بصعوبة',
];

// ---------------------------------------------------------------- helpers
const $ = id => document.getElementById(id);
const views = ['setup', 'check', 'kss', 'rec', 'done'];
function show(v) {
  views.forEach(n => { $('v-' + n).hidden = n !== v; });
  window.scrollTo(0, 0);
}
const pad = n => String(n).padStart(2, '0');
const fmtTime = s => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
const fmtMB = b => (b / 1048576).toFixed(1) + ' MB';

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};

// ---------------------------------------------------------------- state
const S = {
  pid: '', cond: 'A', glasses: 'none', place: 'car', recorder: '', practice: false,
  stream: null, recorder_: null, chunks: [], mime: '', ext: 'webm',
  t0: 0, t0Wall: '', timeline: [], segments: [], markers: [],
  kssBefore: null, kssAfter: null, kssStage: 'before',
  blob: null, json: null, base: '', aborted: false, abortReason: '',
  saved: { video: false, json: false }, logIndex: -1,
  raf: 0, tick: 0, wake: null, checkTimer: 0, faceDet: null, faceBusy: false,
};

// ---------------------------------------------------------------- audio cues
let AC = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(freq, start, dur, vol) {
  const ac = audio(); if (!ac) return;
  const t = ac.currentTime + start;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.015);
  g.gain.setValueAtTime(vol, t + dur - 0.04);
  g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
const cueGo = () => tone(1050, 0, 0.32, 0.9);                                 // صفارة عالية / high beep
const cueBack = () => { tone(520, 0, 0.17, 0.9); tone(520, 0.27, 0.17, 0.9); }; // صفارتان منخفضتان / two low beeps
const cueTick = () => tone(760, 0, 0.05, 0.25);
const cueEnd = () => { tone(660, 0, 0.15, 0.7); tone(880, 0.18, 0.15, 0.7); tone(1100, 0.36, 0.3, 0.7); };

// ---------------------------------------------------------------- wake lock
async function keepAwake() {
  try { if ('wakeLock' in navigator && !S.wake) { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } } catch (e) { /* not supported */ }
}
function releaseAwake() { try { if (S.wake) S.wake.release(); } catch (e) { } S.wake = null; }

// ---------------------------------------------------------------- log
function readLog() { return store.get('ddrec-log', []); }
function writeLog(l) { store.set('ddrec-log', l.slice(-300)); }
function renderLog() {
  const log = readLog().filter(e => !e.practice);
  const list = $('log-list'); list.innerHTML = '';
  const people = new Set(log.filter(e => e.complete && e.cond !== 'R').map(e => e.pid));
  const full = [...people].filter(p => ['A', 'B', 'C'].every(c => log.some(e => e.pid === p && e.cond === c && e.complete && e.saved)));
  $('log-summary').textContent = log.length
    ? `${log.length} جلسة · ${people.size} متطوع · أكمل الظروف الثلاثة: ${full.length}`
    : 'لا توجد جلسات بعد.';
  log.slice().reverse().slice(0, 40).forEach(e => {
    const li = document.createElement('li');
    const st = !e.complete ? '<span class="st bad">غير مكتملة</span>' : e.saved ? '<span class="st ok">محفوظة ✓</span>' : '<span class="st bad">لم تُحفظ</span>';
    li.innerHTML = `<span class="tag">${e.base}</span><span>${st} <span class="st">${new Date(e.date).toLocaleDateString('en-GB')}</span></span>`;
    list.appendChild(li);
  });
}

// ---------------------------------------------------------------- setup
function normPid(v) {
  v = (v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^\d{1,2}$/.test(v)) v = 'P' + pad(+v);
  const m = v.match(/^P(\d{1,2})$/);
  return m ? 'P' + pad(+m[1]) : null;
}
function syncSetup() {
  const cond = document.querySelector('input[name=cond]:checked').value;
  $('w-glasses').hidden = cond !== 'C';
  const car = document.querySelector('input[name=place][value=car]');
  car.disabled = cond === 'R';
  if (cond === 'R') document.querySelector('input[name=place][value=desk]').checked = true;
}
document.querySelectorAll('input[name=cond]').forEach(i => i.addEventListener('change', syncSetup));

$('f-setup').addEventListener('submit', e => {
  e.preventDefault();
  let ok = true;
  const practice = $('s-practice').checked;
  const pid = practice ? 'TEST' : normPid($('s-pid').value);
  $('e-pid').textContent = pid ? '' : 'اكتب الرمز بالشكل P07 (حرف P ثم رقمان).';
  if (!pid) ok = false; else if (!practice) $('s-pid').value = pid;
  const rec = $('s-recorder').value.trim();
  $('e-recorder').textContent = rec ? '' : 'اكتب اسمك.';
  if (!rec) ok = false;
  const consent = $('s-consent').checked;
  $('e-consent').textContent = consent || practice ? '' : 'لا تسجّل أي متطوع قبل توقيع استمارة الموافقة.';
  if (!consent && !practice) ok = false;
  if (!ok) return;
  S.pid = pid; S.practice = practice; S.recorder = rec;
  S.cond = document.querySelector('input[name=cond]:checked').value;
  S.glasses = S.cond === 'C' ? document.querySelector('input[name=glasses]:checked').value : 'none';
  S.place = document.querySelector('input[name=place]:checked').value;
  store.set('ddrec-recorder', rec);
  store.set('ddrec-place', S.place);
  openCheck();
});

// ---------------------------------------------------------------- camera
async function startCamera() {
  if (S.stream && S.stream.active) return S.stream;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('nocam');
  S.stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
  });
  return S.stream;
}
function stopCamera() {
  if (S.stream) S.stream.getTracks().forEach(t => t.stop());
  S.stream = null;
  $('c-video').srcObject = null; $('r-video').srcObject = null;
}
function trackInfo() {
  const t = S.stream && S.stream.getVideoTracks()[0];
  const st = t && t.getSettings ? t.getSettings() : {};
  return { width: st.width || 0, height: st.height || 0, fps: st.frameRate ? Math.round(st.frameRate) : 0, label: t ? t.label : '' };
}

async function openCheck() {
  show('check');
  $('c-title').textContent = S.practice ? 'وضع التجربة' : `${S.pid} · الظرف ${S.cond} (${COND[S.cond].ar}${S.cond === 'C' ? (S.glasses === 'sun' ? ' شمسية' : ' طبية') : ''})`;
  $('b-start').disabled = true; $('c-warn').hidden = true;
  $('c-msg').textContent = 'جارٍ تشغيل الكاميرا…';
  try {
    await startCamera();
    const v = $('c-video'); v.srcObject = S.stream; await v.play().catch(() => { });
    $('c-msg').textContent = '';
    $('b-start').disabled = false;
    keepAwake();
    startChecks();
  } catch (err) {
    $('c-msg').textContent = '';
    const w = $('c-warn'); w.hidden = false;
    w.textContent = (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError'))
      ? 'لم يُسمح باستخدام الكاميرا. اضغط رمز القفل بجانب الرابط، واسمح بالكاميرا، ثم أعد تحميل الصفحة.'
      : 'تعذّر تشغيل الكاميرا. افتح الرابط في Chrome، وتأكد أن تطبيقاً آخر لا يستخدم الكاميرا.';
  }
}

// فحص الإضاءة والوجه / light and face checks
const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48;
const cx = cv.getContext('2d', { willReadFrequently: true });
function setChip(id, cls, text) { const c = $(id); c.className = 'chip ' + cls; c.querySelector('span').textContent = text; }
function startChecks() {
  clearInterval(S.checkTimer);
  if ('FaceDetector' in window && !S.faceDet) {
    try { S.faceDet = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }); } catch (e) { S.faceDet = false; }
  }
  $('k-face').hidden = !S.faceDet;
  S.checkTimer = setInterval(runChecks, 500);
}
function stopChecks() { clearInterval(S.checkTimer); S.checkTimer = 0; }
function runChecks() {
  const v = $('c-video');
  if (!v.videoWidth) return;
  const ti = trackInfo();
  setChip('k-res', ti.height >= 480 ? 'ok' : 'warn', `${ti.width}×${ti.height}${ti.fps ? ' · ' + ti.fps + ' fps' : ''}`);
  cx.drawImage(v, 0, 0, 64, 48);
  const d = cx.getImageData(0, 0, 64, 48).data;
  let all = 0, cen = 0, edg = 0, nc = 0, ne = 0;
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
    const i = (y * 64 + x) * 4, l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    all += l;
    if (x > 16 && x < 48 && y > 10 && y < 38) { cen += l; nc++; } else if (x < 8 || x > 55 || y < 6) { edg += l; ne++; }
  }
  all /= 3072; cen /= nc; edg /= ne;
  const low = S.cond === 'B';
  if (all < (low ? 22 : 55)) setChip('k-light', 'bad', low ? 'مظلمة جداً: الوجه لا يظهر' : 'مظلمة: زد الإضاءة');
  else if (low && all > 115) setChip('k-light', 'warn', 'قوية على الظرف B');
  else if (all > 215) setChip('k-light', 'warn', 'ساطعة جداً');
  else setChip('k-light', 'ok', low ? 'مناسبة للإضاءة الضعيفة' : 'مناسبة');
  if (edg - cen > 45 && edg > 140) setChip('k-back', 'bad', 'ضوء خلف المتطوع: غيّر الاتجاه');
  else setChip('k-back', 'ok', 'لا يوجد');
  if (S.faceDet && !S.faceBusy) {
    S.faceBusy = true;
    S.faceDet.detect(v).then(f => {
      if (!f.length) setChip('k-face', 'bad', 'غير ظاهر');
      else {
        const r = f[0].boundingBox.width / v.videoWidth;
        if (r < 0.2) setChip('k-face', 'warn', 'بعيد: قرّب الهاتف');
        else if (r > 0.62) setChip('k-face', 'warn', 'قريب: أبعد الهاتف');
        else setChip('k-face', 'ok', 'ظاهر ✓');
      }
    }).catch(() => { S.faceDet = false; $('k-face').hidden = true; }).finally(() => { S.faceBusy = false; });
  }
}

$('b-sounds').addEventListener('click', () => {
  audio(); cueGo(); setTimeout(cueBack, 1100);
});
document.querySelectorAll('[data-go=setup]').forEach(b => b.addEventListener('click', () => {
  stopChecks(); stopCamera(); releaseAwake(); renderLog(); show('setup');
}));

$('b-start').addEventListener('click', () => {
  audio(); // يفعّل الصوت بلمسة المستخدم / unlock audio on user gesture
  stopChecks();
  if (S.cond === 'R') { openKss('before'); return; }
  startRecording();
});

// ---------------------------------------------------------------- KSS
function openKss(stage) {
  S.kssStage = stage;
  $('kss-title').textContent = stage === 'before' ? 'قبل التسجيل: كيف تشعر الآن؟' : 'بعد التسجيل: كيف تشعر الآن؟';
  const box = $('kss-list'); box.innerHTML = '';
  KSS.forEach((t, i) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<b>${i + 1}</b><span>${t}</span>`;
    b.addEventListener('click', () => {
      if (stage === 'before') { S.kssBefore = i + 1; startRecording(); }
      else { S.kssAfter = i + 1; finalize(); }
    });
    box.appendChild(b);
  });
  show('kss');
}

// ---------------------------------------------------------------- recording
function pickMime() {
  const c = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'];
  if (!window.MediaRecorder) return null;
  for (const m of c) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { } }
  return '';
}
function buildTimeline(script) {
  const tl = [];
  script.forEach((s, si) => {
    tl.push({ kind: 'prep', si, rep: 0, dur: S.practice ? 3 : PREP_SEC });
    for (let r = 1; r <= s.reps; r++) {
      tl.push({ kind: 'action', si, rep: r, dur: s.act });
      if (s.rest) tl.push({ kind: 'rest', si, rep: r, dur: s.rest });
    }
  });
  let t = 0; tl.forEach(st => { st.at = t; t += st.dur; });
  return { steps: tl, total: t };
}

async function startRecording() {
  try { await startCamera(); } catch (e) { openCheck(); return; }
  S.trackInfoAtStart = trackInfo(); // معلومات الكاميرا لملف الأوقات / camera info for the JSON
  const mime = pickMime();
  if (mime === null) { alert('هذا المتصفح لا يدعم التسجيل. افتح الرابط في Google Chrome.'); return; }
  S.mime = mime; S.ext = /mp4/.test(mime) ? 'mp4' : 'webm';
  S.chunks = []; S.segments = []; S.markers = []; S.blob = null; S.json = null;
  S.aborted = false; S.abortReason = ''; S.saved = { video: false, json: false };
  if (S.cond !== 'R') S.kssBefore = S.kssAfter = null;

  const script = S.practice ? PRACTICE : SCRIPT;
  S.script = script;
  S.plan = S.cond === 'R' ? null : buildTimeline(script);

  show('rec');
  const rv = $('r-video'); rv.srcObject = S.stream; rv.play().catch(() => { });
  $('b-mark').hidden = S.cond !== 'R';
  $('b-stop').textContent = S.cond === 'R' ? 'إنهاء الجلسة' : 'إيقاف';
  panel(S.cond === 'R' ? 'free' : 'prep', 'جارٍ البدء…', '', '', '');
  keepAwake();

  let rec;
  try {
    rec = new MediaRecorder(S.stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: S.cond === 'R' ? BITRATE_R : BITRATE });
  } catch (e) {
    try { rec = new MediaRecorder(S.stream); S.mime = rec.mimeType || ''; S.ext = /mp4/.test(S.mime) ? 'mp4' : 'webm'; }
    catch (e2) { alert('تعذّر بدء التسجيل على هذا الهاتف.'); show('check'); return; }
  }
  S.recorder_ = rec;
  rec.ondataavailable = ev => { if (ev.data && ev.data.size) S.chunks.push(ev.data); };
  rec.onstart = () => {
    S.t0 = performance.now(); S.t0Wall = new Date().toISOString();
    S.cur = -1;
    loop();
    S.tick = setInterval(loop, 100); // احتياط إذا توقف requestAnimationFrame / fallback timer
  };
  rec.onstop = () => onRecorderStop();
  rec.start(1000);
}

function panel(kind, kicker, main, how, count, long) {
  const p = $('r-panel'); p.className = 'panel ' + kind;
  $('r-kicker').textContent = kicker; $('r-main').textContent = main;
  $('r-main').classList.toggle('long', !!long);
  $('r-how').textContent = how; $('r-count').textContent = count;
}

function loop() {
  if (!S.recorder_ || S.recorder_.state !== 'recording') return;
  const el = (performance.now() - S.t0) / 1000;
  $('r-time').textContent = fmtTime(el);
  if (S.cond === 'R') {
    $('r-prog').textContent = `الحد الأقصى ${fmtTime(R_MAX_SEC)}`;
    if (S.cur !== 0) {
      S.cur = 0;
      panel('free', 'جلسة نعاس حقيقي', 'تصرّف بشكل طبيعي', 'اقرأ أو اعمل أمام الحاسوب كعادتك. يُمنع التسجيل أثناء قيادة السيارة.', '');
    }
    $('r-count').textContent = fmtTime(el);
    $('r-bar').style.width = Math.min(100, el / R_MAX_SEC * 100) + '%';
    if (el >= R_MAX_SEC) stopRecording(false);
    if (!S.raf) S.raf = requestAnimationFrame(() => { S.raf = 0; loop(); });
    return;
  }
  const { steps, total } = S.plan;
  let i = S.cur < 0 ? 0 : S.cur;
  while (i < steps.length && el >= steps[i].at + steps[i].dur) i++;
  if (i >= steps.length) { closeStep(el); cueEnd(); stopRecording(false); return; }
  if (i !== S.cur) enterStep(i, el);
  const st = steps[i], left = st.at + st.dur - el;
  const n = Math.ceil(left);
  if (st.kind === 'prep' && n !== S.lastTick && n <= 3 && n > 0) { S.lastTick = n; cueTick(); }
  $('r-count').textContent = n > 0 ? n : '';
  $('r-bar').style.width = Math.max(0, Math.min(100, (1 - left / st.dur) * 100)) + '%';
  const seg = S.script[st.si];
  $('r-prog').textContent = `المقطع ${st.si + 1} / ${S.script.length}${seg.reps > 1 && st.rep ? ` · ${st.rep}/${seg.reps}` : ''} · ${fmtTime(Math.max(0, total - el))} متبقٍ`;
  if (!S.raf) S.raf = requestAnimationFrame(() => { S.raf = 0; loop(); });
}

function closeStep(el) {
  const open = S.segments[S.segments.length - 1];
  if (open && open.end_ms == null) open.end_ms = Math.round(el * 1000);
}
function enterStep(i, el) {
  closeStep(el);
  S.cur = i; S.lastTick = null;
  const st = S.plan.steps[i], seg = S.script[st.si];
  const label = st.kind === 'action' ? seg.label : st.kind === 'rest' ? 'open_rest' : 'prep';
  S.segments.push({
    i: S.segments.length, segment: st.si + 1, label, kind: st.kind, rep: st.rep,
    planned_s: st.dur, start_ms: Math.round(el * 1000), end_ms: null,
  });
  if (st.kind === 'prep') {
    panel('prep', `استعد · التالي: ${seg.name}`, seg.long ? 'اقرأ الجملة بصوت مسموع' : seg.text, seg.how, '');
  } else if (st.kind === 'action') {
    cueGo();
    panel('action', seg.name + (seg.reps > 1 ? ` (${st.rep} من ${seg.reps})` : ''), seg.text, '', '', seg.long);
  } else {
    cueBack();
    panel('rest', 'استرح', seg.label === 'head_drop' ? 'ارفع رأسك وانظر أمامك' : 'افتح عينيك وانظر أمامك', '', '');
  }
}

function stopRecording(aborted, reason) {
  if (!S.recorder_ || S.recorder_.state === 'inactive') return;
  const el = (performance.now() - S.t0) / 1000;
  if (S.cond === 'R') {
    S.segments = [{ i: 0, segment: 1, label: 'natural', kind: 'action', rep: 1, start_ms: 0, end_ms: Math.round(el * 1000) }];
  } else {
    closeStep(el);
  }
  S.duration = el;
  S.aborted = !!aborted; S.abortReason = reason || '';
  clearInterval(S.tick); S.tick = 0;
  if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0;
  try { S.recorder_.stop(); } catch (e) { onRecorderStop(); }
}

function onRecorderStop() {
  if (!S.recorder_) return;
  S.recorder_ = null;
  S.blob = new Blob(S.chunks, { type: (S.mime || 'video/webm').split(';')[0] });
  S.chunks = [];
  stopCamera();
  if (S.cond === 'R' && !S.aborted) { openKss('after'); return; }
  finalize();
}

$('b-stop').addEventListener('click', () => {
  if (S.cond === 'R') {
    if (confirm('إنهاء جلسة النعاس الحقيقي الآن؟')) stopRecording(false);
    return;
  }
  if (confirm('إيقاف الجلسة قبل نهايتها؟ ستُحفظ ناقصة ويجب إعادتها.')) stopRecording(true, 'stopped_by_user');
});
$('b-mark').addEventListener('click', () => {
  if (!S.recorder_) return;
  const ms = Math.round(performance.now() - S.t0);
  S.markers.push(ms);
  const p = $('r-panel'); p.classList.remove('flash'); void p.offsetWidth; p.classList.add('flash');
  $('r-kicker').textContent = `علامة ${S.markers.length} عند ${fmtTime(ms / 1000)}`;
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && S.recorder_ && S.recorder_.state === 'recording') {
    stopRecording(true, 'page_hidden');
  } else if (!document.hidden && !$('v-check').hidden) {
    keepAwake();
  }
});

// ---------------------------------------------------------------- finalize & save
function finalize() {
  releaseAwake();
  const log = readLog();
  if (S.practice) {
    const d = new Date();
    S.base = `TEST_${S.cond}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  } else {
    if (S.aborted) {
      const d = new Date();
      S.base = `${S.pid}_${S.cond}_incomplete_${pad(d.getHours())}${pad(d.getMinutes())}`;
    } else {
      const prev = log.filter(e => e.pid === S.pid && e.cond === S.cond && e.complete).length;
      S.base = `${S.pid}_${S.cond}${prev ? '_' + (prev + 1) : ''}`;
    }
  }
  const ti = S.trackInfoAtStart || {};
  S.json = {
    app: 'driver-drowsiness-recorder', version: APP_VERSION,
    participant: S.pid, condition: S.cond, condition_name: COND[S.cond].name,
    glasses: S.glasses, place: S.place, recorder: S.recorder,
    consent_confirmed: !S.practice, practice: S.practice,
    started_at: S.t0Wall, duration_ms: Math.round((S.duration || 0) * 1000),
    complete: !S.aborted, abort_reason: S.abortReason || null,
    video_file: `${S.base}.${S.ext}`, video_mime: S.blob ? S.blob.type : '', video_bytes: S.blob ? S.blob.size : 0,
    camera: ti, mirrored: false,
    time_origin: 'ms from the recorder start event (first chunk of the video)',
    suggested_trim_ms: 500,
    labels: {
      prep: 'reading the next instruction (exclude)', open_rest: 'eyes open, looking ahead',
      calibration: 'eyes open, still (first 10 s for personal EAR calibration)',
    },
    kss_before: S.kssBefore, kss_after: S.kssAfter, markers_ms: S.markers,
    segments: S.segments,
    user_agent: navigator.userAgent,
  };
  const entry = { pid: S.pid, cond: S.cond, base: S.base, date: new Date().toISOString(), complete: !S.aborted, saved: false, practice: S.practice };
  log.push(entry); writeLog(log); S.logIndex = log.length - 1;
  renderDone();
}

function renderDone() {
  show('done');
  $('d-title').textContent = S.aborted ? 'توقّف التسجيل قبل اكتماله' : 'اكتمل التسجيل ✓';
  $('d-sub').textContent = S.practice ? 'وضع التجربة' : `${S.pid} · الظرف ${S.cond}`;
  const w = $('d-warn');
  w.hidden = !S.aborted;
  w.textContent = S.abortReason === 'page_hidden'
    ? 'انقطع التسجيل لأن الشاشة انطفأت أو خرجت من الصفحة. احفظ الملفين إن شئت، ثم أعد الجلسة كاملة.'
    : 'الجلسة ناقصة. أعدها كاملة بعد الحفظ.';
  const rows = [
    ['الفيديو', `<span class="ltr">${S.json.video_file}</span>`],
    ['الأوقات', `<span class="ltr">${S.base}.json</span>`],
    ['المدة', fmtTime(S.duration || 0)],
    ['الحجم', `<span class="ltr">${fmtMB(S.blob ? S.blob.size : 0)}</span>`],
    ['المقاطع', S.cond === 'R' ? `جلسة حرة · ${S.markers.length} علامة · KSS ${S.kssBefore ?? '—'} ← ${S.kssAfter ?? '—'}` : `${new Set(S.segments.filter(s => s.kind === 'action').map(s => s.segment)).size} من ${S.script.length}`],
  ];
  $('d-sum').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  ['b-save-video', 'b-save-json'].forEach(id => $(id).classList.remove('done'));
  $('b-save-video').textContent = '1. حفظ الفيديو';
  $('b-save-json').textContent = '2. حفظ ملف الأوقات';
  const files = shareFiles();
  $('b-share').hidden = !(files && navigator.canShare && safeCanShare(files));
  const nx = !S.aborted && !S.practice ? NEXT_COND[S.cond] : null;
  const btn = $('b-next');
  if (S.aborted || S.practice) { btn.textContent = 'إعادة الجلسة نفسها'; btn.dataset.cond = S.cond; }
  else if (nx) { btn.textContent = `التالي: الظرف ${nx} (${COND[nx].ar}) للمتطوع نفسه`; btn.dataset.cond = nx; }
  else { btn.textContent = 'انتهى هذا المتطوع ✓ (رجوع)'; btn.dataset.cond = ''; }
}

function jsonBlob() { return new Blob([JSON.stringify(S.json, null, 2)], { type: 'application/json' }); }
function shareFiles() {
  try {
    return [new File([S.blob], S.json.video_file, { type: S.blob.type || 'video/webm' }), new File([jsonBlob()], `${S.base}.json`, { type: 'application/json' })];
  } catch (e) { return null; }
}
function safeCanShare(files) { try { return navigator.canShare({ files }); } catch (e) { return false; } }

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function markSaved(kind) {
  S.saved[kind] = true;
  const b = $(kind === 'video' ? 'b-save-video' : 'b-save-json');
  b.classList.add('done'); b.textContent = (kind === 'video' ? '1. الفيديو' : '2. ملف الأوقات') + ' — تم الحفظ ✓';
  if (S.saved.video && S.saved.json) {
    const log = readLog();
    if (log[S.logIndex] && log[S.logIndex].base === S.base) { log[S.logIndex].saved = true; writeLog(log); }
  }
}
$('b-save-video').addEventListener('click', () => { if (S.blob) { download(S.blob, S.json.video_file); markSaved('video'); } });
$('b-save-json').addEventListener('click', () => { if (S.json) { download(jsonBlob(), `${S.base}.json`); markSaved('json'); } });
$('b-share').addEventListener('click', async () => {
  const files = shareFiles(); if (!files) return;
  try {
    await navigator.share({ files, title: S.base });
    markSaved('video'); markSaved('json');
  } catch (e) { /* أُلغيت المشاركة / share cancelled */ }
});

function unsaved() { return S.blob && !(S.saved.video && S.saved.json); }
function leaveDone(cb) {
  if (unsaved() && !confirm('لم تحفظ الملفين بعد. سيضيع هذا التسجيل. هل تريد المتابعة؟')) return;
  S.blob = null; S.json = null;
  cb();
}
$('b-next').addEventListener('click', () => leaveDone(() => {
  const c = $('b-next').dataset.cond;
  if (!c) { renderLog(); show('setup'); return; }
  S.cond = c;
  document.querySelector(`input[name=cond][value=${c}]`).checked = true;
  if (c === 'C') { syncSetup(); renderLog(); show('setup'); $('w-glasses').scrollIntoView({ block: 'center' }); return; }
  openCheck();
}));
$('b-new').addEventListener('click', () => leaveDone(() => {
  $('s-pid').value = ''; $('s-consent').checked = false;
  document.querySelector('input[name=cond][value=A]').checked = true; syncSetup();
  renderLog(); show('setup');
}));
window.addEventListener('beforeunload', e => {
  if (unsaved() || (S.recorder_ && S.recorder_.state === 'recording')) { e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------- init
(function init() {
  $('s-recorder').value = store.get('ddrec-recorder', '');
  const pl = store.get('ddrec-place', 'car');
  const r = document.querySelector(`input[name=place][value=${pl === 'desk' ? 'desk' : 'car'}]`); if (r) r.checked = true;
  syncSetup(); renderLog(); show('setup');
  if (!window.isSecureContext) {
    const f = document.querySelector('#v-setup .foot');
    f.textContent = 'تنبيه: الكاميرا لا تعمل إلا من رابط يبدأ بـ https.'; f.style.color = '#b3261e';
  }
})();
