'use strict';
/* ============================================================
   سلامت من — لایهٔ برنامه (App extension layer)
   Adds: native reminders, app lock, trackers, calendar/search,
   vitals, labs, visits, documents wallet, emergency card, body
   map, year-in-pixels, experiments, doctor report + QR, quick
   voice/photo entry, med inventory & periods, clip upgrades.
   Everything stays local. No network. No interpretation.
   ============================================================ */
const XSUB = ['more','calendar','trackers','vitals','labs','visits','docs','emergency','bodymap','pixels','experiments','report'];
const XSUB_TITLES = {more:'بیشتر',calendar:'تقویم و جستجو',trackers:'ثبت‌های دلخواه من',vitals:'نشانه‌های حیاتی',labs:'آزمایش‌ها',visits:'ویزیت‌ها',docs:'کیف مدارک پزشکی',emergency:'کارت اضطراری',bodymap:'نقشهٔ بدن',pixels:'سال من',experiments:'آزمایش‌های شخصی',report:'گزارش پزشک'};
let xCurrentSub = null;
const xFaNum = n => new Intl.NumberFormat('fa-IR').format(n);
const faNum1 = n => new Intl.NumberFormat('fa-IR',{maximumFractionDigits:1}).format(n);
const MOODS = ['','خیلی بد','بد','معمولی','خوب','خیلی خوب'];
const MOOD_COLORS = ['','#a34d3f','#d08a4e','#e3cf8f','#7fb08a','#2f8374'];
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const Cap = () => window.Capacitor || null;
function capPlugin(name){ try{ return window.Capacitor?.Plugins?.[name] || null; }catch(e){ return null; } }
let SalamatNative = null;
try{ if(window.Capacitor?.registerPlugin) SalamatNative = window.Capacitor.registerPlugin('SalamatNative'); }catch(e){}

/* ---------- state normalisation (backward compatible) ---------- */
function xNormalize(){
  const arr = k => { if(!Array.isArray(state[k])) state[k] = []; };
  ['trackers','trackerLogs','vitals','labs','visits','documents','quickNotes','experiments'].forEach(arr);
  if(!state.emergency || typeof state.emergency !== 'object') state.emergency = {allergies:'',conditions:'',medsSummary:'',bloodType:'',contactName:'',contactPhone:'',note:''};
  if(!state.settings2 || typeof state.settings2 !== 'object') state.settings2 = {lastBackupAt:null};
  if(!state.healthImport || typeof state.healthImport !== 'object') state.healthImport = {steps:{},sleep:{}};
  for(const m of state.meds){
    if(!Array.isArray(m.periods)) m.periods = (m.start || m.end || m.dose) ? [{start:m.start||'',end:m.end||'',dose:m.dose||'',note:''}] : [];
    if(m.stock === undefined) m.stock = null;         // تعداد قرص مانده (عدد یا null)
    if(m.perDose === undefined) m.perDose = 1;        // قرص در هر نوبت
  }
  for(const c of state.clips){ if(c.status === undefined) c.status = 'فقط دیدم'; if(c.source === undefined) c.source=''; if(c.summary === undefined) c.summary=''; if(c.tags === undefined) c.tags=''; }
}
xNormalize();

/* ---------- extension media store (photos / PDFs / audio) ---------- */
const XDB = 'salamat-ext-media-v1'; let xDBPromise = null;
function xOpenDB(){
  if(!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB پشتیبانی نمی‌شود.'));
  if(!xDBPromise) xDBPromise = new Promise((res,rej)=>{ const r = indexedDB.open(XDB,1);
    r.onupgradeneeded = ()=>{ if(!r.result.objectStoreNames.contains('files')) r.result.createObjectStore('files'); };
    r.onsuccess = ()=>res(r.result); r.onerror = ()=>rej(r.error||new Error('خطای فضای فایل‌ها')); });
  return xDBPromise;
}
async function xSaveMedia(id, blob){ const db = await xOpenDB(); return new Promise((res,rej)=>{ const tx = db.transaction('files','readwrite'); tx.objectStore('files').put(blob,id); tx.oncomplete = res; tx.onerror = ()=>rej(tx.error); }); }
async function xGetMedia(id){ const db = await xOpenDB(); return new Promise((res,rej)=>{ const q = db.transaction('files','readonly').objectStore('files').get(id); q.onsuccess = ()=>res(q.result||null); q.onerror = ()=>rej(q.error); }); }
async function xDelMedia(id){ try{ const db = await xOpenDB(); return new Promise((res)=>{ const tx = db.transaction('files','readwrite'); tx.objectStore('files').delete(id); tx.oncomplete = res; tx.onerror = res; }); }catch(e){} }
const xUrlCache = new Map();
async function xMediaURL(id){ if(xUrlCache.has(id)) return xUrlCache.get(id); const b = await xGetMedia(id); if(!b) return ''; const u = URL.createObjectURL(b); xUrlCache.set(id,u); return u; }
async function fileToMedia(file){ const id = uuid(); await xSaveMedia(id, file); return {mediaId:id, mime:file.type||'', fileName:file.name||''}; }

/* ---------- download → native share (so backup/CSV work inside the app) ---------- */
const baseDownload = window.download;
window.download = function(blob, name){
  if(isNative()){
    (async()=>{ try{
      const FS = capPlugin('Filesystem'), SH = capPlugin('Share');
      if(!FS || !SH) throw new Error('no fs');
      const b64 = await new Promise((res,rej)=>{ const r = new FileReader(); r.onload = ()=>res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
      const w = await FS.writeFile({path:name, data:b64, directory:'CACHE'});
      await SH.share({title:name, url:w.uri, dialogTitle:'ذخیره یا ارسال فایل'});
    }catch(e){ baseDownload(blob, name); } })();
    return;
  }
  baseDownload(blob, name);
};

/* ---------- backup bookkeeping + reminder ---------- */
const baseExportJSON = window.exportJSON;
window.exportJSON = function(){ baseExportJSON(); state.settings2.lastBackupAt = new Date().toISOString(); save(); setTimeout(()=>xRenderHomeExt(), 60); };

/* ---------- navigation for sub-views ---------- */
icons.more = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>';
if(!pages.some(p=>p[0]==='more')) pages.push(['more','بیشتر']);
/* ---------- 1.0.3: merged «ثبت و علائم» page state (app AND website) ----------
   xLogTab is which half of the merged page is showing: 'entries' | 'symptoms'.
   Declared at top level so the inline pill onclick (xSetLogTab) can reach it. */
let xLogTab = 'entries';
function xApplyLogTab(){
  const en = document.getElementById('view-entries'), sy = document.getElementById('view-symptoms');
  if(en) en.classList.toggle('hidden', xLogTab !== 'entries');
  if(sy) sy.classList.toggle('hidden', xLogTab !== 'symptoms');
  document.querySelectorAll('#x-log-tabs .x-tab').forEach(b=>b.classList.toggle('active', b.dataset.logtab === xLogTab));
}
function xSetLogTab(tab){ xLogTab = tab; xApplyLogTab(); }
const baseNavigate = window.navigate;
window.navigate = function(key){
  /* 1.0.3: anything heading for «ثبت‌ها» or «علائم» lands on the merged
     page instead, with the matching inner tab preselected. */
  if(key === 'entries' || key === 'symptoms'){ xLogTab = key; key = 'log'; }
  if(XSUB.includes(key) && key !== 'more'){
    xCurrentSub = key; activePage = 'more';
    document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active', v.id === 'view-'+key));
    document.getElementById('breadcrumb').textContent = XSUB_TITLES[key] || key;
    renderNav(); xRenderSub(key); window.scrollTo({top:0, behavior:'smooth'});
    return;
  }
  xCurrentSub = (key === 'more') ? 'more' : null;
  baseNavigate(key);
  if(key === 'log') xApplyLogTab();
};
/* ---------- 1.0.2 (APP ONLY): «پروژه» leaves the navs ----------
   On the website nothing changes (7 base tabs + بیشتر, پروژه included).
   In the native app: strip پروژه from both navs and بیشتر from the bottom bar.
   The پروژه view itself is untouched and stays reachable from a quiet row on
   «امروز» (see xMountHome); the بیشتر hub stays in the sidebar and gets the
   same kind of row on «امروز» so no section is stranded on phone widths.
   In the app the bottom bar then holds 6 buttons (before the 1.0.3 merge
   below): امروز، ثبت‌ها، علائم، کلیپ‌ها، داروها، تنظیمات. */
if(isNative()){
  document.documentElement.classList.add('x-native');
  const baseRenderNav = window.renderNav;
  window.renderNav = function(){
    baseRenderNav();
    document.querySelectorAll('#mobileNav [data-page="project"], #mobileNav [data-page="more"], #sideNav [data-page="project"]').forEach(b=>b.remove());
  };
}
/* ---------- 1.0.3: «ثبت‌ها» + «علائم» merge into ONE nav button (app + web) --
   `pages` loses the two separate entries and gains ['log','ثبت و علائم'] at
   the old entries slot, so both navs render the single merged button (the
   sidebar gets the same merge — nothing is stranded there either). The two
   existing view sections are moved, untouched, into a new #view-log page
   under a small pill switcher (ثبت‌ها | علائم); they lose their .view class
   so base navigate() only ever activates #view-log, and xApplyLogTab()
   shows the selected half. navigate('entries'|'symptoms') is remapped to
   the merged page in the wrapper above, so every existing link/flow (e.g.
   «همهٔ ثبت‌ها ←» on امروز) lands with the right inner tab preselected.
   Bottom bar: the APP ends up with exactly 5 buttons (امروز، ثبت و علائم،
   کلیپ‌ها، داروها، تنظیمات — پروژه/بیشتر stripped above), the WEBSITE with
   7 (پروژه and بیشتر stay). ext.css gives each its column count. */
icons.log = icons.entries;
{
  const xEi = pages.findIndex(p=>p[0]==='entries');
  for(let i=pages.length-1;i>=0;i--){ if(pages[i][0]==='entries' || pages[i][0]==='symptoms') pages.splice(i,1); }
  if(xEi >= 0 && !pages.some(p=>p[0]==='log')) pages.splice(Math.min(xEi, pages.length), 0, ['log','ثبت و علائم']);
  /* merged page: wrap the two existing sections under a pill switcher */
  const en = document.getElementById('view-entries'), sy = document.getElementById('view-symptoms');
  if(en && sy && !document.getElementById('view-log')){
    const wrap = document.createElement('section');
    wrap.className = 'view'; wrap.id = 'view-log'; wrap.setAttribute('aria-label','ثبت و علائم');
    wrap.innerHTML = `<div class="x-tabs" id="x-log-tabs" role="tablist"><button class="x-tab" data-logtab="entries" onclick="xSetLogTab('entries')">ثبت‌ها</button><button class="x-tab" data-logtab="symptoms" onclick="xSetLogTab('symptoms')">علائم</button></div>`;
    en.parentElement.insertBefore(wrap, en);
    for(const sec of [en, sy]){ sec.classList.remove('view'); sec.classList.add('x-log-panel'); wrap.appendChild(sec); }
    xApplyLogTab();
  }
}
function xRenderSub(key){
  ({calendar:xRenderCalendar, trackers:xRenderTrackers, vitals:xRenderVitals, labs:xRenderLabs,
    visits:xRenderVisits, docs:xRenderDocs, emergency:xRenderEmergency, bodymap:xRenderBodyMap,
    pixels:xRenderPixels, experiments:xRenderExperiments, report:xInitReport})[key]?.();
}

/* ---------- renderAll hook ---------- */
const baseRenderAllX = window.renderAll;
window.renderAll = function(){
  baseRenderAllX(); xNormalize();
  xRenderHomeExt(); xRenderMedsExt(); xRenderSettingsExt();
  if(xCurrentSub && XSUB.includes(xCurrentSub) && xCurrentSub !== 'more') xRenderSub(xCurrentSub);
};

/* ---------- submitForm hook for x- modes ---------- */
const prevSubmitForm = window.submitForm;
window.submitForm = function(ev){
  if(typeof formMode === 'string' && formMode.startsWith('x-')){ ev.preventDefault(); xSubmit(ev); return; }
  const wasMed = formMode === 'med';
  const r = prevSubmitForm(ev);
  if(wasMed){ xNormalize(); save(); setTimeout(()=>{ xSyncNativeReminders(); xRenderMedsExt(); }, 80); }
  return r;
};
function xSubmit(ev){
  const fd = new FormData(ev.target); const o = Object.fromEntries(fd.entries()); const now = new Date().toISOString();
  const done = msg => { save(); closeModal(); window.renderAll(); if(xCurrentSub) xRenderSub(xCurrentSub); toast(msg); };
  if(formMode === 'x-tracker'){
    const t = {name:(o.name||'').trim(), kind:o.kind, min:Number(o.min)||0, max:Number(o.max)||10, unit:(o.unit||'').trim()};
    if(!t.name){ toast('نام ردیاب را بنویس.'); return; }
    if(editingId){ Object.assign(state.trackers.find(x=>x.id===editingId)||{}, t, {updatedAt:now}); }
    else state.trackers.push({id:uuid(), ...t, archived:false, createdAt:now});
    done('ردیاب ذخیره شد.');
  } else if(formMode === 'x-vital'){
    const v = {id:editingId||uuid(), date:o.date||todayKey(), time:o.time||'', type:xVitalTab, note:(o.note||'').trim(), createdAt:now};
    if(xVitalTab==='bp'){ v.sys = Number(o.sys)||null; v.dia = Number(o.dia)||null; v.pulse = Number(o.pulse)||null; if(!v.sys||!v.dia){ toast('فشار بالا و پایین را وارد کن.'); return; } }
    else if(xVitalTab==='sugar'){ v.value = Number(o.value)||null; v.context = o.context||''; if(!v.value){ toast('مقدار قند را وارد کن.'); return; } }
    else { v.value = Number(o.value)||null; if(!v.value){ toast('وزن را وارد کن.'); return; } }
    if(editingId){ const old = state.vitals.find(x=>x.id===editingId); if(old) Object.assign(old, v); }
    else state.vitals.push(v);
    done('ثبت شد.');
  } else if(formMode === 'x-lab'){
    const l = {id:editingId||uuid(), date:o.date||todayKey(), test:(o.test||'').trim(), value:(o.value||'').trim(), unit:(o.unit||'').trim(), refText:(o.refText||'').trim(), refLow:o.refLow===''?null:Number(o.refLow), refHigh:o.refHigh===''?null:Number(o.refHigh), labName:(o.labName||'').trim(), tags:(o.tags||'').trim(), note:(o.note||'').trim(), createdAt:now};
    if(!l.test || l.value===''){ toast('نام آزمایش و مقدارش را وارد کن.'); return; }
    if(editingId){ const old = state.labs.find(x=>x.id===editingId); if(old) Object.assign(old, l); } else state.labs.push(l);
    done('نتیجهٔ آزمایش ذخیره شد.');
  } else if(formMode === 'x-visit'){
    const fileInput = ev.target.querySelector('input[name="attach"]');
    const finish = async (atts)=>{
      const v = {id:editingId||uuid(), date:o.date||todayKey(), doctor:(o.doctor||'').trim(), place:(o.place||'').trim(), reason:(o.reason||'').trim(), said:(o.said||'').trim(), followUp:(o.followUp||'').trim(), tags:(o.tags||'').trim(), attachments:atts, createdAt:now};
      if(editingId){ const old = state.visits.find(x=>x.id===editingId); if(old){ v.attachments = [...(old.attachments||[]), ...atts]; Object.assign(old, v); } }
      else state.visits.push(v);
      done('ویزیت ذخیره شد.');
    };
    const files = fileInput?.files ? [...fileInput.files] : [];
    if(files.length){ Promise.all(files.map(f=>fileToMedia(f))).then(finish).catch(()=>toast('ذخیرهٔ پیوست ممکن نشد.')); }
    else finish([]);
    return; // async path calls done itself
  } else if(formMode === 'x-doc'){
    const fileInput = ev.target.querySelector('input[name="file"]');
    const f = fileInput?.files?.[0];
    const finish = async (media)=>{
      const d = {id:editingId||uuid(), date:o.date||todayKey(), type:o.type, title:(o.title||'').trim()||o.type, note:(o.note||'').trim(), tags:(o.tags||'').trim(), ...(media||{}), createdAt:now};
      if(editingId){ const old = state.documents.find(x=>x.id===editingId); if(old){ if(media && old.mediaId) xDelMedia(old.mediaId); Object.assign(old, d); } }
      else { if(!media){ toast('یک فایل (عکس یا PDF) انتخاب کن.'); return; } state.documents.push(d); }
      done('مدرک ذخیره شد.');
    };
    if(f) fileToMedia(f).then(finish).catch(()=>toast('ذخیرهٔ فایل ممکن نشد.')); else finish(null);
    return;
  } else if(formMode === 'x-period'){
    const med = state.meds.find(x=>x.id===xPeriodMedId); if(!med){ closeModal(); return; }
    med.periods = Array.isArray(med.periods) ? med.periods : [];
    const p = {start:o.start||'', end:o.end||'', dose:(o.dose||'').trim(), note:(o.note||'').trim()};
    if(editingId){ const old = med.periods.find(x=>x._pid===editingId); if(old) Object.assign(old, p); }
    else med.periods.push({_pid:uuid(), ...p});
    med.periods.sort((a,b)=>(a.start||'').localeCompare(b.start||''));
    const last = med.periods[med.periods.length-1];
    if(last){ med.start = last.start; med.end = last.end; if(last.dose) med.dose = last.dose; }
    done('دوره ذخیره شد.');
  } else if(formMode === 'x-stock'){
    const med = state.meds.find(x=>x.id===editingId); if(!med){ closeModal(); return; }
    med.stock = o.stock === '' ? null : Math.max(0, Math.floor(Number(o.stock)||0));
    med.perDose = Math.max(1, Number(o.perDose)||1);
    done('موجودی ذخیره شد.');
  } else if(formMode === 'x-emergency'){
    state.emergency = {allergies:(o.allergies||'').trim(), conditions:(o.conditions||'').trim(), medsSummary:(o.medsSummary||'').trim(), bloodType:o.bloodType||'', contactName:(o.contactName||'').trim(), contactPhone:(o.contactPhone||'').trim(), note:(o.note||'').trim()};
    done('کارت اضطراری ذخیره شد.');
  } else if(formMode === 'x-experiment'){
    const e = {id:editingId||uuid(), name:(o.name||'').trim()||'آزمایش شخصی', factorType:o.factorType, factorId:o.factorId, measure:o.measure, from:o.from||'', to:o.to||todayKey(), createdAt:now};
    if(editingId){ const old = state.experiments.find(x=>x.id===editingId); if(old) Object.assign(old, e); } else state.experiments.push(e);
    done('آزمایش ذخیره شد.');
  }
}

/* ---------- logDose hook: inventory decrement ---------- */
const prevLogDose = window.logDose;
window.logDose = function(id, time=null, status='taken'){
  const chosen = time || validReminderTimes(state.meds.find(x=>x.id===id)?.reminderTimes)[0] || 'manual';
  const hadTaken = state.doseLogs.some(x=>x.medId===id && x.date===todayKey() && (x.plannedTime||'manual')===chosen && x.status==='taken');
  prevLogDose(id, time, status);
  if(status==='taken' && !hadTaken){
    const med = state.meds.find(x=>x.id===id);
    if(med && med.stock !== null && med.stock !== undefined){ med.stock = Math.max(0, med.stock - (med.perDose||1)); save(); }
  }
  setTimeout(()=>xRenderMedsExt(), 40);
};
function xMedDaysLeft(m){
  if(m.stock === null || m.stock === undefined) return null;
  const perDay = Math.max(1, validReminderTimes(m.reminderTimes).length || 1) * (m.perDose||1);
  return Math.floor(m.stock / perDay);
}

/* ============================================================
   HOME extras: banners, trackers quick-log, combined chart, quick entry
   ============================================================ */
let xHomeMounted = false;
function xMountHome(){
  if(xHomeMounted) return; xHomeMounted = true;
  const home = document.getElementById('view-home'); if(!home) return;
  const anchor = home.querySelector('.grid-2') || home.firstElementChild;
  const wrap = document.createElement('div'); wrap.id = 'x-home-ext';
  wrap.innerHTML = `
    <div id="x-home-banners"></div>
    <article class="card" style="margin-bottom:18px"><div class="card-head"><div><div class="card-title">ثبت دلخواه امروز</div><div class="card-hint">ردیاب‌هایی که خودت ساخته‌ای</div></div><button class="btn btn-soft x-mini-btn" onclick="navigate('trackers')">مدیریت</button></div><div id="x-home-trackers"></div></article>
    <article class="card" style="margin-bottom:18px"><div class="card-head"><div><div class="card-title">روند ۳۰ روز گذشته</div><div class="card-hint">خواب، انرژی و حال عمومی روی هم</div></div></div><div id="x-home-chart"></div></article>
    <article class="card" style="margin-bottom:18px"><div class="card-head"><div><div class="card-title">ثبت سریع +</div><div class="card-hint">عکس یا یادداشت صوتی، همان لحظه در دفترت</div></div></div>
      <div class="x-quick-row">
        <button class="btn btn-soft" onclick="document.getElementById('x-quick-photo').click()">📷 عکس سریع</button>
        <input class="hidden" id="x-quick-photo" type="file" accept="image/*" capture="environment" onchange="xQuickPhoto(event)">
        <button class="btn btn-soft" id="x-rec-btn" onclick="xToggleRecord()">🎙️ یادداشت صوتی</button>
        <button class="btn btn-soft hidden" id="x-stt-btn" onclick="xSpeechNote()">🗣️ گفتار به متن</button>
      </div>
      <div id="x-quick-list" style="margin-top:8px"></div>
    </article>`;
  anchor.parentElement.insertBefore(wrap, anchor);
  if(isNative()){
    /* 1.0.2 (app only): پروژه and the بیشتر hub left the bottom bar — quiet entry rows here */
    const rows = document.createElement('div'); rows.className = 'x-link-rows';
    rows.innerHTML = `
    <button class="x-link-row" id="x-project-row" onclick="navigate('project')"><span class="x-link-row-main"><strong>پروژه سلامت</strong><small>پرسش‌ها و یافته‌ها برای پزشک</small></span><span class="x-link-row-arrow">←</span></button>
    <button class="x-link-row" id="x-more-row" onclick="navigate('more')"><span class="x-link-row-main"><strong>بیشتر</strong><small>تقویم، نشانه‌های حیاتی، آزمایش‌ها، ویزیت‌ها و…</small></span><span class="x-link-row-arrow">←</span></button>`;
    wrap.appendChild(rows);
  }
  if('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) document.getElementById('x-stt-btn')?.classList.remove('hidden');
}
function xRenderHomeExt(){
  xMountHome();
  /* banners */
  const b = document.getElementById('x-home-banners'); if(!b) return;
  let html = '';
  const hasData = state.daily.length || state.meds.length || state.symptoms.length;
  const last = state.settings2.lastBackupAt ? new Date(state.settings2.lastBackupAt) : null;
  const snoozed = localStorage.getItem('salamat-backup-snooze');
  const snoozeOk = snoozed && (Date.now() - new Date(snoozed).getTime()) < 7*864e5;
  if(hasData && !snoozeOk && (!last || (Date.now() - last.getTime()) > 30*864e5)){
    html += `<div class="x-banner"><strong>💾 نسخهٔ پشتیبان</strong><p>${last ? 'از آخرین پشتیبان‌گیری‌ات بیش از یک ماه گذشته.' : 'هنوز نسخهٔ پشتیبان نگرفته‌ای.'} اطلاعاتت فقط روی همین دستگاه است؛ یک فایل پشتیبان بگیر و جای امنی نگهش دار.</p><button class="btn btn-primary x-mini-btn" onclick="exportJSON()">دریافت پشتیبان</button><button class="btn btn-outline x-mini-btn" onclick="localStorage.setItem('salamat-backup-snooze', new Date().toISOString()); xRenderHomeExt();">بعداً</button></div>`;
  }
  const low = state.meds.filter(m=>!m.archived && xMedDaysLeft(m) !== null && xMedDaysLeft(m) <= 7);
  if(low.length) html += `<div class="x-banner"><strong>💊 موجودی رو به اتمام</strong><p>${low.map(m=>escapeHTML(m.name)+' (حدود '+xFaNum(xMedDaysLeft(m))+' روز)').join('، ')}</p><button class="btn btn-soft x-mini-btn" onclick="navigate('meds')">دیدن داروها</button></div>`;
  b.innerHTML = html;
  /* today's trackers */
  const tt = document.getElementById('x-home-trackers');
  if(tt) tt.innerHTML = xTrackerControlsHTML(todayKey()) || '<div class="empty-inline">هنوز ردیابی نساخته‌ای. <button class="link-btn" onclick="navigate(\'trackers\')">ساختن اولین ردیاب ←</button></div>';
  /* combined chart */
  const ch = document.getElementById('x-home-chart');
  if(ch) ch.innerHTML = xCombinedChart(30);
  /* quick notes (today) */
  const ql = document.getElementById('x-quick-list');
  if(ql){ const items = state.quickNotes.filter(q=>q.date===todayKey()); ql.innerHTML = items.map(q=>xQuickNoteRowHTML(q)).join(''); items.forEach(q=>xHydrateMedia(q)); }
}
function xQuickNoteRowHTML(q){
  return `<div class="x-audio-row"><span>${q.kind==='photo'?'🖼️':'🎙️'}</span><small>${escapeHTML(q.note|| (q.kind==='photo'?'عکس سریع':'یادداشت صوتی'))} · ${fmtDate(q.date)}</small><span id="x-qn-${q.id}" style="flex:1"></span><button class="btn btn-outline x-mini-btn" onclick="xDeleteQuickNote('${q.id}')">حذف</button></div>`;
}
async function xHydrateMedia(q){
  const slot = document.getElementById('x-qn-'+q.id); if(!slot || slot.dataset.done) return; slot.dataset.done = '1';
  const url = await xMediaURL(q.mediaId); if(!url) return;
  slot.innerHTML = q.kind==='photo' ? `<img src="${url}" style="height:44px;border-radius:8px;vertical-align:middle">` : `<audio controls src="${url}"></audio>`;
}
window.xQuickPhoto = async function(ev){
  const f = ev.target.files?.[0]; ev.target.value = ''; if(!f) return;
  try{ const m = await fileToMedia(f); state.quickNotes.push({id:uuid(), date:todayKey(), kind:'photo', mediaId:m.mediaId, mime:m.mime, note:'عکس سریع', createdAt:new Date().toISOString()}); save(); xRenderHomeExt(); toast('عکس ذخیره شد.'); }
  catch(e){ toast('ذخیرهٔ عکس ممکن نشد.'); }
};
window.xDeleteQuickNote = async function(id){
  const q = state.quickNotes.find(x=>x.id===id); if(!q || !confirm('این ثبت سریع حذف شود؟')) return;
  if(q.mediaId) await xDelMedia(q.mediaId);
  state.quickNotes = state.quickNotes.filter(x=>x.id!==id); save(); xRenderHomeExt(); if(xCurrentSub==='calendar') xRenderCalendar();
};
let xRecorder = null, xRecChunks = [];
window.xToggleRecord = async function(){
  const btn = document.getElementById('x-rec-btn');
  if(xRecorder && xRecorder.state === 'recording'){ xRecorder.stop(); return; }
  if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined'){ toast('ضبط صدا در این دستگاه پشتیبانی نمی‌شود.'); return; }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({audio:true});
    xRecChunks = []; xRecorder = new MediaRecorder(stream);
    xRecorder.ondataavailable = e => { if(e.data.size) xRecChunks.push(e.data); };
    xRecorder.onstop = async ()=>{ stream.getTracks().forEach(t=>t.stop()); btn.textContent = '🎙️ یادداشت صوتی';
      const blob = new Blob(xRecChunks, {type:xRecorder.mimeType||'audio/webm'});
      try{ const id = uuid(); await xSaveMedia(id, blob); state.quickNotes.push({id:uuid(), date:todayKey(), kind:'audio', mediaId:id, mime:blob.type, note:'یادداشت صوتی', createdAt:new Date().toISOString()}); save(); xRenderHomeExt(); toast('یادداشت صوتی ذخیره شد.'); }catch(e){ toast('ذخیرهٔ صدا ممکن نشد.'); } };
    xRecorder.start(); btn.textContent = '⏹️ پایان ضبط';
  }catch(e){ toast('اجازهٔ میکروفون داده نشد.'); }
};
window.xSpeechNote = function(){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!SR){ toast('گفتار به متن روی این دستگاه در دسترس نیست.'); return; }
  const r = new SR(); r.lang = 'fa-IR'; r.interimResults = false;
  toast('در حال گوش‌دادن… صحبت کن.');
  r.onresult = e => { const text = e.results[0][0].transcript || ''; if(!text) return;
    const dk = todayKey(); let d = state.daily.find(x=>x.date===dk);
    if(d){ d.note = ((d.note||'') + ' ' + text).trim(); } else state.daily.push({id:uuid(), date:dk, mood:0, energy:0, note:text, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString()});
    save(); window.renderAll(); toast('متن به یادداشت امروز اضافه شد.'); };
  r.onerror = ()=>toast('گفتار به متن انجام نشد؛ شاید موتور آفلاین روی دستگاه نیست.');
  try{ r.start(); }catch(e){ toast('گفتار به متن شروع نشد.'); }
};

/* ---------- SVG line chart helper ---------- */
function xLineChart(series, opts={}){
  const W = 640, H = 190, P = 26;
  const all = series.flatMap(s=>s.points);
  if(!all.length) return '<div class="empty-inline">هنوز داده‌ای برای نمودار نیست.</div>';
  const xs = [...new Set(all.map(p=>p.x))].sort();
  const xIdx = d => xs.indexOf(d);
  let out = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  for(const s of series){
    const vals = s.points.map(p=>p.y); const mn = s.min ?? Math.min(...vals), mx = s.max ?? Math.max(...vals);
    const X = d => P + (xs.length<=1 ? (W-2*P)/2 : (xIdx(d)/(xs.length-1))*(W-2*P));
    const Y = v => H - P - ((v-mn)/((mx-mn)||1))*(H-2*P);
    const pts = s.points.map(p=>`${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
    out += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
    out += s.points.map(p=>`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="3" fill="${s.color}"><title>${escapeHTML(s.label)} · ${fmtDate(p.x)} · ${faNum1(p.y)}</title></circle>`).join('');
  }
  if(xs.length){ out += `<text x="${P}" y="${H-6}" font-size="10" fill="#7c8b87">${escapeHTML(fmtDate(xs[0]))}</text><text x="${W-P}" y="${H-6}" font-size="10" fill="#7c8b87" text-anchor="end">${escapeHTML(fmtDate(xs[xs.length-1]))}</text>`; }
  out += '</svg>';
  const legend = series.map(s=>`<span><i class="x-dot" style="background:${s.color}"></i> ${escapeHTML(s.label)}${s.rangeNote ? ' ('+escapeHTML(s.rangeNote)+')' : ''}</span>`).join(' ');
  return `<div class="x-chart-box">${out}</div><div class="trend-legend">${legend}</div>`;
}
function xCombinedChart(days){
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - (days-1));
  const ck = todayKey(cutoff);
  const rows = state.daily.filter(d=>d.date >= ck).sort((a,b)=>a.date.localeCompare(b.date));
  if(!rows.length) return '<div class="empty-inline">در ۳۰ روز گذشته ثبت روزانه‌ای نیست.</div>';
  return xLineChart([
    {label:'خواب (ساعت)', color:'#2f8374', points:rows.filter(d=>Number(d.sleep)>0).map(d=>({x:d.date, y:Number(d.sleep)})), min:0, max:12, rangeNote:'۰ تا ۱۲ ساعت'},
    {label:'انرژی (از ۵)', color:'#b99155', points:rows.filter(d=>Number(d.energy)>0).map(d=>({x:d.date, y:Number(d.energy)})), min:0, max:5, rangeNote:'۰ تا ۵'},
    {label:'حال عمومی (از ۵)', color:'#c47b69', points:rows.filter(d=>Number(d.mood)>0).map(d=>({x:d.date, y:Number(d.mood)})), min:0, max:5, rangeNote:'۰ تا ۵'},
  ]);
}

/* ============================================================
   MEDS extras: inventory, periods, dose history
   ============================================================ */
let xPeriodMedId = null;
function xMountMeds(){
  const view = document.getElementById('view-meds'); if(!view || document.getElementById('x-med-history')) return;
  const card = document.createElement('article'); card.className = 'card'; card.id = 'x-med-history'; card.style.marginBottom = '18px';
  card.innerHTML = `<div class="card-head"><div><div class="card-title">سوابق نوبت‌ها</div><div class="card-hint">۱۴ روز گذشته؛ «ثبت نشده» یعنی برای آن نوبت چیزی ثبت نکرده‌ای</div></div></div><div id="x-med-history-body"></div>`;
  const listCard = document.getElementById('medList')?.closest('.card') || document.getElementById('medList');
  if(listCard) view.insertBefore(card, listCard); else view.appendChild(card);
}
function xRenderMedsExt(){
  xMountMeds();
  const hb = document.getElementById('x-med-history-body');
  if(hb){
    const rows = [];
    for(let i=0;i<14;i++){ const d = new Date(); d.setDate(d.getDate()-i); const dk = todayKey(d);
      for(const m of state.meds.filter(x=>!x.archived)){
        const times = validReminderTimes(m.reminderTimes); if(!times.length) continue;
        for(const t of times){ const log = state.doseLogs.find(x=>x.medId===m.id && x.date===dk && (x.plannedTime||'manual')===t);
          rows.push({dk, t, name:m.name, st: log ? (log.status==='missed'?'جا افتاد':'مصرف شد') : 'ثبت نشده'}); }
      }
    }
    hb.innerHTML = rows.length ? `<div class="x-timeline">${rows.slice(0,40).map(r=>`<div class="x-tl-row"><span class="x-tl-ico">💊</span><div><strong>${escapeHTML(r.name)} · ساعت ${escapeHTML(r.t)}</strong><small>${fmtDate(r.dk)} — ${r.st==='مصرف شد'?'<span class="x-ok">مصرف شد</span>':r.st==='جا افتاد'?'<span class="x-warn">جا افتاد</span>':'ثبت نشده'}</small></div></div>`).join('')}</div>` : '<div class="empty-inline">برای هیچ دارویی ساعت یادآوری ثبت نشده است.</div>';
  }
  /* per-card footers */
  const cards = document.querySelectorAll('#medList .med-card');
  const meds = state.meds.filter(x=>!x.archived);
  cards.forEach((card, i)=>{
    const m = meds[i]; if(!m) return;
    card.querySelector('.x-med-ext')?.remove();
    const days = xMedDaysLeft(m);
    const lastP = (m.periods||[])[(m.periods||[]).length-1];
    const div = document.createElement('div'); div.className = 'x-med-ext';
    div.innerHTML = `
      <div class="x-rowline">📦 موجودی: ${m.stock===null||m.stock===undefined ? 'ثبت نشده' : '<b>'+xFaNum(m.stock)+' عدد</b> · حدود '+xFaNum(days)+' روز'} ${days!==null && days<=7 ? '<span class="x-warn">رو به اتمام</span>' : ''}<button class="btn btn-outline x-mini-btn" onclick="xOpenStockForm('${m.id}')">ویرایش موجودی</button></div>
      <div class="x-rowline">🗓️ دوره‌ها: ${lastP ? 'از '+escapeHTML(lastP.start?fmtDate(lastP.start):'—')+(lastP.end?' تا '+escapeHTML(fmtDate(lastP.end)):' (ادامه دارد)')+' · '+xFaNum((m.periods||[]).length)+' دوره' : 'دوره‌ای ثبت نشده'}<button class="btn btn-outline x-mini-btn" onclick="xOpenPeriods('${m.id}')">مدیریت دوره‌ها</button></div>`;
    card.appendChild(div);
  });
}
window.xOpenStockForm = function(id){
  const m = state.meds.find(x=>x.id===id); if(!m) return;
  const f = `<div class="field"><label for="xs-stock">تعداد قرص/کپسول مانده (خالی = ثبت نشده)</label><input id="xs-stock" name="stock" type="number" min="0" step="1" value="${m.stock??''}"></div>
  <div class="field"><label for="xs-perdose">در هر نوبت چند عدد مصرف می‌کنی؟</label><input id="xs-perdose" name="perDose" type="number" min="1" step="1" value="${m.perDose||1}"></div>
  <p class="field-hint">با هر «مصرف شد»، موجودی به همین تعداد کم می‌شود. این فقط شمارش موجودی خودت است.</p>`;
  openModal('موجودی '+m.name, 'فقط برای اینکه بدانی کی رو به اتمام است.', f, 'x-stock', id);
};
window.xOpenPeriods = function(id){
  xPeriodMedId = id;
  const m = state.meds.find(x=>x.id===id); if(!m) return;
  const rows = (m.periods||[]).map(p=>`<div class="x-list-row"><div class="x-list-main"><strong>${escapeHTML(p.dose||m.dose||'بدون مقدار')}</strong><small>${p.start?fmtDate(p.start):'—'} ${p.end?'تا '+fmtDate(p.end):'· ادامه دارد'}${p.note?' · '+escapeHTML(p.note):''}</small></div><button class="btn btn-outline x-mini-btn" onclick="xOpenPeriodForm('${p._pid||''}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xDeletePeriod('${p._pid||''}')">حذف</button></div>`).join('');
  const host = document.getElementById('x-period-host'); if(host){ host.innerHTML = `<article class="card" style="margin-bottom:18px"><div class="card-head"><div><div class="card-title">دوره‌های «${escapeHTML(m.name)}»</div><div class="card-hint">دوره‌های قبلی پاک نمی‌شوند؛ شروع/توقف/شروع دوباره را همین‌جا نگه دار</div></div><button class="btn btn-outline x-mini-btn" onclick="document.getElementById('x-period-host').innerHTML=''">بستن</button></div>${rows||'<div class="empty-inline">دوره‌ای ثبت نشده است.</div>'}<div style="margin-top:10px"><button class="btn btn-primary x-mini-btn" onclick="xOpenPeriodForm('')">+ دورهٔ تازه</button></div></article>`; host.scrollIntoView({behavior:'smooth', block:'start'}); }
};
window.xOpenPeriodForm = function(pid){
  const m = state.meds.find(x=>x.id===xPeriodMedId); if(!m) return;
  const p = pid ? (m.periods||[]).find(x=>x._pid===pid) : null;
  const f = `<div class="field"><label for="xp-start">شروع دوره</label><input id="xp-start" name="start" type="date" value="${p?.start||todayKey()}"></div>
  <div class="field"><label for="xp-end">پایان دوره (خالی = ادامه دارد)</label><input id="xp-end" name="end" type="date" value="${p?.end||''}"></div>
  <div class="field full"><label for="xp-dose">مقدار در این دوره (همان‌طور که آن موقع بود)</label><input id="xp-dose" name="dose" maxlength="60" value="${escapeHTML(p?.dose||m.dose||'')}"></div>
  <div class="field full"><label for="xp-note">یادداشت (مثلاً: توقف به تصمیم خودم)</label><input id="xp-note" name="note" maxlength="200" value="${escapeHTML(p?.note||'')}"></div>`;
  openModal(p?'ویرایش دوره':'دورهٔ تازه', m.name, f, 'x-period', pid||null);
};
window.xDeletePeriod = function(pid){
  const m = state.meds.find(x=>x.id===xPeriodMedId); if(!m || !pid || !confirm('این دوره حذف شود؟')) return;
  m.periods = (m.periods||[]).filter(p=>p._pid!==pid); save(); xOpenPeriods(m.id); window.renderAll();
};
/* period host mount (top of meds view) */
(function(){ const v = document.getElementById('view-meds'); if(v && !document.getElementById('x-period-host')){ const d = document.createElement('div'); d.id = 'x-period-host'; v.insertBefore(d, v.children[1]||null); } })();

/* ============================================================
   Native medication reminders (Capacitor LocalNotifications)
   ============================================================ */
let xNotifSeq = 2000; const xNotifIds = [];
async function xSyncNativeReminders(){
  const LN = capPlugin('LocalNotifications'); if(!LN || !isNative()) return;
  try{
    const perm = await LN.checkPermissions();
    if(perm.display !== 'granted') return;
    await LN.registerActionTypes({types:[{id:'MED_DOSE', actions:[{id:'taken', title:'خوردم', foreground:true},{id:'later', title:'بعداً'}]}]});
    if(xNotifIds.length){ try{ await LN.cancel({notifications: xNotifIds.map(id=>({id}))}); }catch(e){} xNotifIds.length = 0; }
    const notifs = [];
    for(const m of state.meds.filter(x=>!x.archived)){
      for(const t of validReminderTimes(m.reminderTimes)){
        const [h, mi] = t.split(':').map(Number);
        const id = xNotifSeq++;
        xNotifIds.push(id);
        notifs.push({id, title:'یادآوری سلامت من', body:'نوبت «'+m.name+'»'+(m.dose ? ' · '+m.dose : ''), schedule:{on:{hour:h, minute:mi}, every:'day'}, actionTypeId:'MED_DOSE', extra:{medId:m.id, time:t}});
      }
    }
    if(notifs.length) await LN.schedule({notifications: notifs});
  }catch(e){ /* browser fallback reminders remain active */ }
}
async function xInitNativeReminders(){
  const LN = capPlugin('LocalNotifications'); if(!LN || !isNative()) return;
  try{
    LN.addListener('localNotificationActionPerformed', e=>{
      if(e.actionId === 'taken'){ const ex = e.notification?.extra || {}; if(ex.medId) window.logDose(ex.medId, ex.time || null, 'taken'); }
    });
  }catch(e){}
  xSyncNativeReminders();
}
window.xEnableNativeReminders = async function(){
  const LN = capPlugin('LocalNotifications');
  if(!LN || !isNative()){ toast('در نسخهٔ برنامه، یادآوری‌ها با بسته بودن برنامه هم کار می‌کنند.'); return; }
  const p = await LN.requestPermissions();
  if(p.display === 'granted'){ await xSyncNativeReminders(); toast('یادآوری‌های دارو فعال شد؛ با بسته بودن برنامه هم می‌آیند.'); }
  else toast('اجازهٔ اعلان داده نشد.');
  xRenderSettingsExt(true);
};

/* ============================================================
   Settings extras + app lock (PIN + biometric)
   ============================================================ */
const XLOCK_KEY = 'salamat-lock-v1';
const xLockGet = () => { try{ return JSON.parse(localStorage.getItem(XLOCK_KEY)||'null'); }catch(e){ return null; } };
const xLockSet = v => { if(v) localStorage.setItem(XLOCK_KEY, JSON.stringify(v)); else localStorage.removeItem(XLOCK_KEY); };
async function xHashPin(pin, salt){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt+':'+pin));
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function xRenderSettingsExt(force){
  const grid = document.querySelector('#view-settings .settings-grid'); if(!grid) return;
  if(!document.getElementById('x-settings-cards')){
    const wrap = document.createElement('div'); wrap.id = 'x-settings-cards'; wrap.style.display = 'contents';
    wrap.innerHTML = `
    <article class="settings-card"><h3>قفل برنامه</h3><p id="x-lock-status">برای دفتر سلامتت یک رمز بگذار؛ با اثر انگشت/چهره هم باز می‌شود (اگر دستگاهت داشته باشد).</p><div class="settings-buttons"><button class="btn btn-primary" onclick="xOpenLockSetup()">تنظیم رمز</button><button class="btn btn-outline" onclick="xRemoveLock()">برداشتن قفل</button><button class="btn btn-outline" onclick="xLockNow()">قفل‌کردن اکنون</button></div></article>
    <article class="settings-card"><h3>یادآوری واقعی دارو</h3><p id="x-native-rem-status">در نسخهٔ برنامه (اندروید/آیفون)، یادآوری دارو سر ساعت می‌آید حتی اگر برنامه بسته باشد و دکمهٔ «خوردم» دارد.</p><div class="settings-buttons"><button class="btn btn-primary" onclick="xEnableNativeReminders()">فعال‌کردن یادآوری دارو</button></div></article>
    <article class="settings-card"><h3>آخرین پشتیبان</h3><p id="x-backup-status"></p><div class="settings-buttons"><button class="btn btn-outline" onclick="exportJSON()">دریافت پشتیبان اکنون</button></div></article>`;
    grid.appendChild(wrap);
  }
  const bs = document.getElementById('x-backup-status');
  if(bs) bs.textContent = state.settings2.lastBackupAt ? 'آخرین پشتیبان: '+fmtDate(String(state.settings2.lastBackupAt).slice(0,10)) : 'هنوز پشتیبانی گرفته نشده است.';
  const ls = document.getElementById('x-lock-status');
  if(ls) ls.textContent = xLockGet() ? 'قفل برنامه فعال است.' : 'قفل برنامه خاموش است؛ یک رمز برایش بگذار.';
}
window.xOpenLockSetup = function(){
  const f = `<div class="field full"><label for="xl-pin">رمز (۴ تا ۸ رقم)</label><input id="xl-pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required></div>
  <div class="field full"><label for="xl-pin2">تکرار رمز</label><input id="xl-pin2" name="pin2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required></div>`;
  openModal('تنظیم قفل برنامه', 'رمز فقط روی همین دستگاه نگه داشته می‌شود (به‌صورت درهم‌شده).', f, 'x-locksetup', null);
};
window.xRemoveLock = function(){ if(!xLockGet()){ toast('قفلی تنظیم نشده است.'); return; } if(!confirm('قفل برنامه برداشته شود؟')) return; xLockSet(null); xRenderSettingsExt(true); toast('قفل برداشته شد.'); };
window.xLockNow = function(){ if(!xLockGet()){ toast('اول یک رمز تنظیم کن.'); return; } xShowLock(); };
/* x-locksetup handled outside xSubmit (needs async hashing) */
const prevSubmit2 = window.submitForm;
window.submitForm = function(ev){
  if(formMode === 'x-locksetup'){
    ev.preventDefault();
    const fd = new FormData(ev.target); const pin = String(fd.get('pin')||''), pin2 = String(fd.get('pin2')||'');
    if(!/^\d{4,8}$/.test(pin)){ toast('رمز باید ۴ تا ۸ رقم باشد.'); return; }
    if(pin !== pin2){ toast('دو رمز یکی نیستند.'); return; }
    const salt = uuid();
    xHashPin(pin, salt).then(hash=>{ xLockSet({hash, salt}); save(); closeModal(); xRenderSettingsExt(true); toast('قفل برنامه فعال شد.'); });
    return;
  }
  return prevSubmit2(ev);
};
function xShowLock(){
  if(document.getElementById('x-lock')) return;
  const lock = xLockGet(); if(!lock) return;
  const div = document.createElement('div'); div.className = 'x-lock'; div.id = 'x-lock';
  div.innerHTML = `<div class="x-lock-card"><div style="font-size:34px">🔒</div><h2>سلامت من قفل است</h2><p>رمزت را وارد کن. اطلاعاتت فقط روی همین دستگاه است.</p>
    <input id="x-lock-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off">
    <div style="margin-top:14px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><button class="btn btn-primary" onclick="xTryUnlock()">بازکردن</button><button class="btn btn-outline hidden" id="x-lock-bio" onclick="xBioUnlock()">اثر انگشت / چهره</button></div>
    <p id="x-lock-err" style="color:#a34d3f"></p></div>`;
  document.body.appendChild(div);
  setTimeout(()=>document.getElementById('x-lock-pin')?.focus(), 60);
  document.getElementById('x-lock-pin')?.addEventListener('keydown', e=>{ if(e.key==='Enter') xTryUnlock(); });
  if(SalamatNative?.biometricAvailable){ SalamatNative.biometricAvailable().then(r=>{ if(r?.available) document.getElementById('x-lock-bio')?.classList.remove('hidden'); }).catch(()=>{}); }
}
window.xTryUnlock = async function(){
  const lock = xLockGet(); if(!lock) return;
  const pin = document.getElementById('x-lock-pin')?.value || '';
  const h = await xHashPin(pin, lock.salt);
  if(h === lock.hash){ document.getElementById('x-lock')?.remove(); toast('خوش برگشتی 🌿'); }
  else { const e = document.getElementById('x-lock-err'); if(e) e.textContent = 'رمز درست نیست؛ دوباره تلاش کن.'; }
};
window.xBioUnlock = async function(){
  if(!SalamatNative?.biometricAuthenticate) return;
  try{ const r = await SalamatNative.biometricAuthenticate({reason:'بازکردن سلامت من'}); if(r?.authenticated) document.getElementById('x-lock')?.remove(); }catch(e){}
};

/* ============================================================
   TRACKERS
   ============================================================ */
function xTrackerLog(date, trackerId){ return state.trackerLogs.find(l=>l.date===date && l.trackerId===trackerId); }
function xSetTrackerLog(date, trackerId, value){
  const old = xTrackerLog(date, trackerId);
  if(old){ if(value === null || value === undefined || value === '') state.trackerLogs = state.trackerLogs.filter(l=>l!==old); else old.value = value; }
  else if(value !== null && value !== undefined && value !== '') state.trackerLogs.push({id:uuid(), date, trackerId, value, createdAt:new Date().toISOString()});
  save();
}
function xTrackerControlsHTML(date){
  const ts = state.trackers.filter(t=>!t.archived);
  if(!ts.length) return '';
  return ts.map(t=>{
    const log = xTrackerLog(date, t.id); const v = log?.value;
    let ctl = '';
    if(t.kind === 'bool') ctl = `<button class="x-bool-btn ${v===true?'on-yes':''}" onclick="xLogTracker('${date}','${t.id}',true)">بله</button><button class="x-bool-btn ${v===false?'on-no':''}" onclick="xLogTracker('${date}','${t.id}',false)">نه</button>`;
    else if(t.kind === 'slider') ctl = `<input type="range" min="${t.min}" max="${t.max}" step="1" value="${v??t.min}" onchange="xLogTracker('${date}','${t.id}',Number(this.value))"><b style="color:var(--teal)">${v===undefined?'—':xFaNum(v)}</b><small style="color:var(--muted)">${escapeHTML(t.unit||'')}</small>`;
    else ctl = `<span class="x-count-ctl"><button onclick="xLogTracker('${date}','${t.id}',Math.max(0,${Number(v)||0}-1))">−</button><b>${xFaNum(Number(v)||0)}</b><button onclick="xLogTracker('${date}','${t.id}',${Number(v)||0}+1)">+</button></span><small style="color:var(--muted)">${escapeHTML(t.unit||'')}</small>`;
    return `<div class="x-tracker-row"><span class="x-tracker-name">${escapeHTML(t.name)}</span>${ctl}</div>`;
  }).join('');
}
window.xLogTracker = function(date, id, value){ xSetTrackerLog(date, id, value); xRenderHomeExt(); if(xCurrentSub==='trackers') xRenderTrackers(); if(xCurrentSub==='calendar') xRenderCalendar(); };
window.xOpenTrackerForm = function(id=null){
  const t = id ? state.trackers.find(x=>x.id===id) : null;
  const f = `<div class="field full"><label for="xt-name">نام ردیاب (با کلمهٔ خودت)</label><input id="xt-name" name="name" maxlength="60" required placeholder="مثلاً: کمردرد، قهوه، حال معده" value="${escapeHTML(t?.name||'')}"></div>
  <div class="field"><label for="xt-kind">نوع</label><select id="xt-kind" name="kind"><option value="bool" ${t?.kind==='bool'?'selected':''}>بله / نه</option><option value="slider" ${t?.kind==='slider'?'selected':''}>درجه‌ای (لغزنده)</option><option value="count" ${t?.kind==='count'?'selected':''}>عددی (شمارشی)</option></select></div>
  <div class="field"><label for="xt-unit">واحد (اختیاری)</label><input id="xt-unit" name="unit" maxlength="20" placeholder="مثلاً: لیوان، بار، از ۱۰" value="${escapeHTML(t?.unit||'')}"></div>
  <div class="field"><label for="xt-min">کمترین درجه</label><input id="xt-min" name="min" type="number" value="${t?.min??0}"></div>
  <div class="field"><label for="xt-max">بیشترین درجه</label><input id="xt-max" name="max" type="number" value="${t?.max??10}"></div>`;
  openModal(t?'ویرایش ردیاب':'ردیاب تازه', 'فقط چیزی را بساز که خودت دوست داری دنبال کنی.', f, 'x-tracker', id);
};
window.xArchiveTracker = function(id){ const t = state.trackers.find(x=>x.id===id); if(!t) return; t.archived = !t.archived; save(); xRenderTrackers(); xRenderHomeExt(); };
function xRenderTrackers(){
  const hint = document.getElementById('x-tracker-today-hint'); if(hint) hint.textContent = fmtDate(todayKey());
  const today = document.getElementById('x-tracker-today');
  if(today) today.innerHTML = xTrackerControlsHTML(todayKey()) || '<div class="empty-inline">هنوز ردیابی نساخته‌ای.</div>';
  const list = document.getElementById('x-tracker-list'); if(!list) return;
  list.innerHTML = state.trackers.length ? state.trackers.map(t=>`<div class="x-list-row"><div class="x-list-main"><strong>${escapeHTML(t.name)} ${t.archived?'<small>(بایگانی)</small>':''}</strong><small>${t.kind==='bool'?'بله/نه':t.kind==='slider'?'درجه‌ای '+xFaNum(t.min)+' تا '+xFaNum(t.max):'عددی'}${t.unit?' · '+escapeHTML(t.unit):''} · ${xFaNum(state.trackerLogs.filter(l=>l.trackerId===t.id).length)} ثبت</small></div><button class="btn btn-outline x-mini-btn" onclick="xOpenTrackerForm('${t.id}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xArchiveTracker('${t.id}')">${t.archived?'فعال‌کردن':'بایگانی'}</button></div>`).join('') : '<div class="empty-inline">ردیابی وجود ندارد.</div>';
}

/* ============================================================
   CALENDAR + SEARCH + TAGS
   ============================================================ */
let xCalCursor = new Date(); xCalCursor.setDate(1);
let xCalSel = todayKey();
const XTYPE = {daily:['📓','ثبت روزانه'], symptom:['🤒','علامت'], pain:['📍','درد'], sensitivity:['🌿','حساسیت'], dose:['💊','نوبت دارو'], tracker:['🧩','ردیاب دلخواه'], vital:['🩺','نشانهٔ حیاتی'], lab:['🧪','آزمایش'], visit:['👨‍⚕️','ویزیت'], clip:['🎬','کلیپ'], quick:['⚡','ثبت سریع'], doc:['🗂️','مدرک']};
function xDayItems(date){
  const out = [];
  const d = state.daily.find(x=>x.date===date);
  if(d) out.push({type:'daily', title:'حال: '+(MOODS[d.mood]||'—')+(d.energy?' · انرژی '+d.energy+' از ۵':'')+(d.sleep?' · خواب '+d.sleep+' ساعت':''), sub:d.note||d.activity||'', ref:d});
  for(const s of state.symptoms.filter(x=>x.date===date)) out.push({type:'symptom', title:s.name||'علامت', sub:(s.note||'')+(s.severity?' · شدت '+s.severity+' از ۱۰':''), ref:s});
  for(const s of state.pains.filter(x=>x.date===date)) out.push({type:'pain', title:s.name||'درد', sub:(s.location?'محل: '+s.location+' · ':'')+(s.note||''), ref:s});
  for(const s of state.sensitivities.filter(x=>x.date===date)) out.push({type:'sensitivity', title:s.name||'حساسیت', sub:s.note||'', ref:s});
  for(const l of state.doseLogs.filter(x=>x.date===date)){ const m = state.meds.find(x=>x.id===l.medId); out.push({type:'dose', title:(m?.name||'دارو')+' · '+(l.plannedTime||'دستی'), sub:l.status==='missed'?'جا افتاد':'مصرف شد', ref:l}); }
  for(const l of state.trackerLogs.filter(x=>x.date===date)){ const t = state.trackers.find(x=>x.id===l.trackerId); out.push({type:'tracker', title:(t?.name||'ردیاب'), sub:'مقدار: '+(l.value===true?'بله':l.value===false?'نه':faNum1(Number(l.value)))+(t?.unit?' '+t.unit:''), ref:l}); }
  for(const v of state.vitals.filter(x=>x.date===date)) out.push({type:'vital', title: v.type==='bp' ? 'فشار خون '+xFaNum(v.sys)+'/'+xFaNum(v.dia) : v.type==='sugar' ? 'قند خون '+xFaNum(v.value) : 'وزن '+faNum1(v.value)+' کیلو', sub:v.note||v.context||'', ref:v});
  for(const l of state.labs.filter(x=>x.date===date)) out.push({type:'lab', title:l.test+': '+l.value+' '+l.unit, sub:l.note||'', ref:l});
  for(const v of state.visits.filter(x=>x.date===date)) out.push({type:'visit', title:'ویزیت '+(v.doctor||''), sub:v.said||v.reason||'', ref:v});
  for(const c of state.clips.filter(x=>String(x.createdAt||'').slice(0,10)===date)) out.push({type:'clip', title:c.title||'کلیپ', sub:c.summary||c.notes||'', ref:c});
  for(const q of state.quickNotes.filter(x=>x.date===date)) out.push({type:'quick', title:q.kind==='photo'?'عکس سریع':'یادداشت صوتی', sub:q.note||'', ref:q});
  for(const dc of state.documents.filter(x=>x.date===date)) out.push({type:'doc', title:dc.title, sub:dc.type, ref:dc});
  if(state.healthImport.steps[date]) out.push({type:'tracker', title:'قدم‌های امروز (از گوشی)', sub:xFaNum(state.healthImport.steps[date])+' قدم', ref:null});
  return out;
}
function xAllDatesWithItems(){
  const s = new Set();
  const add = (arr, f) => arr.forEach(x=>{ const d = f(x); if(d) s.add(d); });
  add(state.daily, x=>x.date); add(state.symptoms, x=>x.date); add(state.pains, x=>x.date); add(state.sensitivities, x=>x.date);
  add(state.doseLogs, x=>x.date); add(state.trackerLogs, x=>x.date); add(state.vitals, x=>x.date); add(state.labs, x=>x.date);
  add(state.visits, x=>x.date); add(state.documents, x=>x.date); add(state.quickNotes, x=>x.date);
  add(state.clips, x=>String(x.createdAt||'').slice(0,10));
  Object.keys(state.healthImport.steps||{}).forEach(d=>s.add(d));
  return s;
}
window.xCalMove = function(n){ xCalCursor.setMonth(xCalCursor.getMonth()+n); xRenderCalendar(); };
function xRenderCalendar(){
  const title = document.getElementById('x-cal-title'); if(!title) return;
  const y = xCalCursor.getFullYear(), mo = xCalCursor.getMonth();
  title.textContent = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {month:'long', year:'numeric'}).format(new Date(y, mo, 15));
  const first = new Date(y, mo, 1); const startDay = (first.getDay()+1)%7; // شنبه=۰
  const dim = new Date(y, mo+1, 0).getDate(); const prevDim = new Date(y, mo, 0).getDate();
  const withItems = xAllDatesWithItems();
  const dows = ['ش','ی','د','س','چ','پ','ج'];
  let html = dows.map(d=>`<div class="x-cal-dow">${d}</div>`).join('');
  const jalaliDay = d => new Intl.DateTimeFormat('fa-IR-u-ca-persian', {day:'numeric'}).format(d);
  for(let i=0;i<42;i++){
    const dayNum = i - startDay + 1; let d, dim2 = false;
    if(dayNum < 1){ d = new Date(y, mo-1, prevDim+dayNum); dim2 = true; }
    else if(dayNum > dim){ d = new Date(y, mo+1, dayNum-dim); dim2 = true; }
    else d = new Date(y, mo, dayNum);
    const dk = todayKey(d);
    html += `<button class="x-cal-cell ${dim2?'dim':''} ${dk===todayKey()?'today':''} ${dk===xCalSel?'sel':''}" ${dim2?'disabled':''} onclick="xCalSelect('${dk}')">${jalaliDay(d)}${withItems.has(dk)?'<span class="x-dot"></span>':''}</button>`;
    if(i>=35 && dayNum >= dim) break;
  }
  document.getElementById('x-cal-grid').innerHTML = html;
  xRenderDayDetail();
  xFillTagFilter();
}
window.xCalSelect = function(dk){ xCalSel = dk; xRenderCalendar(); };
function xRenderDayDetail(){
  const t = document.getElementById('x-day-title'); if(!t) return;
  t.textContent = fmtDate(xCalSel, {weekday:'long', day:'numeric', month:'long', year:'numeric'});
  const items = xDayItems(xCalSel);
  const body = document.getElementById('x-day-body');
  body.innerHTML = items.length ? `<div class="x-timeline">${items.map(it=>`<div class="x-tl-row"><span class="x-tl-ico">${XTYPE[it.type][0]}</span><div><strong>${escapeHTML(it.title)}</strong>${it.sub?`<p>${escapeHTML(it.sub)}</p>`:''}<small>${XTYPE[it.type][1]}</small></div></div>`).join('')}</div>` : '<div class="empty-inline">برای این روز ثبتی نیست.</div>';
}
function xAllTags(){
  const s = new Set();
  const eat = str => String(str||'').split(/[,،]/).map(x=>x.trim()).filter(Boolean).forEach(x=>s.add(x));
  state.visits.forEach(v=>eat(v.tags)); state.documents.forEach(v=>eat(v.tags)); state.labs.forEach(v=>eat(v.tags)); state.clips.forEach(v=>eat(v.tags));
  return [...s].sort();
}
function xFillTagFilter(){
  const sel = document.getElementById('x-search-tag'); if(!sel) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="">همهٔ برچسب‌ها</option>' + xAllTags().map(t=>`<option ${t===cur?'selected':''}>${escapeHTML(t)}</option>`).join('');
}
window.xRenderSearch = function(){
  const q = (document.getElementById('x-search-input')?.value || '').trim().toLowerCase();
  const tag = document.getElementById('x-search-tag')?.value || '';
  const box = document.getElementById('x-search-results'); if(!box) return;
  if(!q && !tag){ box.innerHTML = ''; return; }
  const dates = new Set();
  const from = new Date(); from.setFullYear(from.getFullYear()-3);
  for(let d = new Date(); d >= from; d.setDate(d.getDate()-1)) dates.add(todayKey(d));
  const hits = [];
  for(const dk of dates){
    for(const it of xDayItems(dk)){
      const hay = (JSON.stringify(it.ref||{}) + ' ' + it.title + ' ' + it.sub).toLowerCase();
      const tagOk = !tag || String(it.ref?.tags||'').split(/[,،]/).map(x=>x.trim()).includes(tag);
      if(tagOk && (!q || hay.includes(q))) hits.push({dk, it});
      if(hits.length >= 60) break;
    }
    if(hits.length >= 60) break;
  }
  box.innerHTML = hits.length ? hits.map(h=>`<div class="x-result-row" onclick="xCalSel='${h.dk}';xCalCursor=new Date('${h.dk}T12:00:00');xCalCursor.setDate(1);xRenderCalendar();document.getElementById('x-day-title').scrollIntoView({behavior:'smooth'})"><span class="x-result-type">${XTYPE[h.it.type][1]}</span><div><strong>${escapeHTML(h.it.title)}</strong><small>${fmtDate(h.dk)}${h.it.sub?' · '+escapeHTML(h.it.sub):''}</small>${h.it.ref?.tags?`<div>${String(h.it.ref.tags).split(/[,،]/).map(t=>`<span class="x-tagchip">#${escapeHTML(t.trim())}</span>`).join('')}</div>`:''}</div></div>`).join('') : '<div class="empty-inline">چیزی پیدا نشد.</div>';
};

/* ============================================================
   VITALS
   ============================================================ */
let xVitalTab = 'bp';
window.xSetVitalTab = function(t){ xVitalTab = t; xRenderVitals(); };
window.xOpenVitalForm = function(id=null){
  const v = id ? state.vitals.find(x=>x.id===id) : null; const type = v?.type || xVitalTab;
  let specific = '';
  if(type==='bp') specific = `<div class="field"><label for="xv-sys">فشار بالا (سیستول)</label><input id="xv-sys" name="sys" type="number" min="40" max="300" required value="${v?.sys??''}"></div><div class="field"><label for="xv-dia">فشار پایین (دیاستول)</label><input id="xv-dia" name="dia" type="number" min="20" max="200" required value="${v?.dia??''}"></div><div class="field"><label for="xv-pulse">نبض (اختیاری)</label><input id="xv-pulse" name="pulse" type="number" min="20" max="250" value="${v?.pulse??''}"></div>`;
  else if(type==='sugar') specific = `<div class="field"><label for="xv-value">قند خون (mg/dL)</label><input id="xv-value" name="value" type="number" min="10" max="900" required value="${v?.value??''}"></div><div class="field"><label for="xv-context">وضعیت (همان‌طور که خودت می‌دانی)</label><select id="xv-context" name="context"><option value="">نامشخص</option><option ${v?.context==='ناشتا'?'selected':''}>ناشتا</option><option ${v?.context==='بعد از غذا'?'selected':''}>بعد از غذا</option><option ${v?.context==='قبل از غذا'?'selected':''}>قبل از غذا</option></select></div>`;
  else specific = `<div class="field"><label for="xv-value">وزن (کیلوگرم)</label><input id="xv-value" name="value" type="number" min="1" max="500" step="0.1" required value="${v?.value??''}"></div>`;
  const f = `<div class="field"><label for="xv-date">تاریخ</label><input id="xv-date" name="date" type="date" required value="${v?.date||todayKey()}"></div><div class="field"><label for="xv-time">ساعت (اختیاری)</label><input id="xv-time" name="time" type="time" value="${v?.time||''}"></div>${specific}<div class="field full"><label for="xv-note">یادداشت</label><input id="xv-note" name="note" maxlength="200" value="${escapeHTML(v?.note||'')}"></div>`;
  const names = {bp:'فشار خون', sugar:'قند خون', weight:'وزن'};
  xVitalTab = type;
  openModal((v?'ویرایش ':'ثبت ')+names[type], 'فقط ثبت می‌شود؛ برنامه تفسیر نمی‌کند.', f, 'x-vital', id);
};
function xRenderVitals(){
  document.querySelectorAll('[data-vtab]').forEach(b=>b.classList.toggle('active', b.dataset.vtab===xVitalTab));
  const names = {bp:'فشار خون', sugar:'قند خون', weight:'وزن'};
  const ct = document.getElementById('x-vital-chart-title'); if(ct) ct.textContent = 'روند '+names[xVitalTab];
  const rows = state.vitals.filter(v=>v.type===xVitalTab).sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
  const chart = document.getElementById('x-vital-chart');
  if(chart){
    if(xVitalTab==='bp') chart.innerHTML = xLineChart([{label:'بالا', color:'#c47b69', points:rows.map(v=>({x:v.date, y:v.sys}))},{label:'پایین', color:'#2f8374', points:rows.map(v=>({x:v.date, y:v.dia}))}]);
    else chart.innerHTML = xLineChart([{label:names[xVitalTab], color:'#2f8374', points:rows.map(v=>({x:v.date, y:Number(v.value)}))}]);
  }
  const list = document.getElementById('x-vital-list');
  if(list) list.innerHTML = rows.length ? [...rows].reverse().slice(0,40).map(v=>`<div class="x-list-row"><div class="x-list-main"><strong>${v.type==='bp' ? xFaNum(v.sys)+'/'+xFaNum(v.dia)+(v.pulse?' · نبض '+xFaNum(v.pulse):'') : v.type==='sugar' ? xFaNum(v.value)+' mg/dL'+(v.context?' · '+escapeHTML(v.context):'') : faNum1(v.value)+' کیلوگرم'}</strong><small>${fmtDate(v.date)}${v.time?' · '+escapeHTML(v.time):''}${v.note?' · '+escapeHTML(v.note):''}</small></div><button class="btn btn-outline x-mini-btn" onclick="xOpenVitalForm('${v.id}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xDeleteSimple('vitals','${v.id}',xRenderVitals)">حذف</button></div>`).join('') : '<div class="empty-inline">هنوز ثبتی نیست.</div>';
}
window.xDeleteSimple = function(coll, id, after){ if(!confirm('این ثبت حذف شود؟')) return; state[coll] = state[coll].filter(x=>x.id!==id); save(); window.renderAll(); if(xCurrentSub) xRenderSub(xCurrentSub); if(after) after(); };

/* ============================================================
   LABS
   ============================================================ */
window.xOpenLabForm = function(id=null){
  const l = id ? state.labs.find(x=>x.id===id) : null;
  const tests = [...new Set(state.labs.map(x=>x.test))];
  const f = `<div class="field"><label for="xlb-date">تاریخ آزمایش</label><input id="xlb-date" name="date" type="date" required value="${l?.date||todayKey()}"></div>
  <div class="field"><label for="xlb-test">نام آزمایش</label><input id="xlb-test" name="test" list="x-lab-names" maxlength="60" required placeholder="مثلاً: HbA1c یا ویتامین D" value="${escapeHTML(l?.test||'')}"><datalist id="x-lab-names">${tests.map(t=>`<option value="${escapeHTML(t)}">`).join('')}</datalist></div>
  <div class="field"><label for="xlb-value">مقدار (همان‌طور که روی برگه است)</label><input id="xlb-value" name="value" maxlength="30" required value="${escapeHTML(l?.value||'')}"></div>
  <div class="field"><label for="xlb-unit">واحد</label><input id="xlb-unit" name="unit" maxlength="20" placeholder="مثلاً: mg/dL یا %" value="${escapeHTML(l?.unit||'')}"></div>
  <div class="field full"><label for="xlb-ref">بازهٔ مرجع روی برگه (عیناً کپی کن)</label><input id="xlb-ref" name="refText" maxlength="80" placeholder="مثلاً: 70 - 99" value="${escapeHTML(l?.refText||'')}"></div>
  <div class="field"><label for="xlb-reflow">حد پایین بازه (عدد، برای نوار نمودار)</label><input id="xlb-reflow" name="refLow" type="number" step="any" value="${l?.refLow??''}"></div>
  <div class="field"><label for="xlb-refhigh">حد بالای بازه (عدد)</label><input id="xlb-refhigh" name="refHigh" type="number" step="any" value="${l?.refHigh??''}"></div>
  <div class="field"><label for="xlb-lab">نام آزمایشگاه (اختیاری)</label><input id="xlb-lab" name="labName" maxlength="60" value="${escapeHTML(l?.labName||'')}"></div>
  <div class="field"><label for="xlb-tags">برچسب‌ها (با ویرگول)</label><input id="xlb-tags" name="tags" maxlength="80" value="${escapeHTML(l?.tags||'')}"></div>
  <div class="field full"><label for="xlb-note">یادداشت</label><input id="xlb-note" name="note" maxlength="200" value="${escapeHTML(l?.note||'')}"></div>`;
  openModal(l?'ویرایش نتیجهٔ آزمایش':'نتیجهٔ آزمایش تازه', 'عین برگهٔ آزمایش وارد کن؛ برنامه طبیعی/غیرطبیعی اعلام نمی‌کند.', f, 'x-lab', id);
};
function xRenderLabs(){
  const pick = document.getElementById('x-lab-pick');
  const tests = [...new Set(state.labs.map(x=>x.test))].sort();
  if(pick){ const cur = pick.value; pick.innerHTML = '<option value="">یک آزمایش را انتخاب کن…</option>' + tests.map(t=>`<option ${t===cur?'selected':''}>${escapeHTML(t)}</option>`).join(''); }
  const chart = document.getElementById('x-lab-chart');
  if(chart){
    const name = pick?.value || '';
    const rows = state.labs.filter(l=>l.test===name && !isNaN(Number(l.value))).sort((a,b)=>a.date.localeCompare(b.date));
    if(name && rows.length){
      const ref = rows[rows.length-1];
      let band = '';
      chart.innerHTML = xLineChart([{label:name, color:'#2f8374', points:rows.map(l=>({x:l.date, y:Number(l.value)}))}]) + ((ref.refLow!==null && ref.refLow!==undefined && ref.refHigh!==null && ref.refHigh!==undefined) ? `<p class="field-hint">بازهٔ مرجعی که خودت از روی برگه وارد کرده‌ای: ${faNum1(ref.refLow)} تا ${faNum1(ref.refHigh)} ${escapeHTML(ref.unit||'')} — برنامه دربارهٔ آن قضاوت نمی‌کند.</p>` : '');
    } else chart.innerHTML = name ? '<div class="empty-inline">برای این آزمایش مقدار عددی ثبت نشده است.</div>' : '';
  }
  const list = document.getElementById('x-lab-list');
  if(list) list.innerHTML = state.labs.length ? [...state.labs].sort((a,b)=>b.date.localeCompare(a.date)).map(l=>`<div class="x-list-row"><div class="x-list-main"><strong>${escapeHTML(l.test)}: ${escapeHTML(l.value)} ${escapeHTML(l.unit||'')}</strong><small>${fmtDate(l.date)}${l.refText?' · بازهٔ روی برگه: '+escapeHTML(l.refText):''}${l.labName?' · '+escapeHTML(l.labName):''}${l.note?' · '+escapeHTML(l.note):''}</small>${l.tags?`<div>${String(l.tags).split(/[,،]/).map(t=>`<span class="x-tagchip">#${escapeHTML(t.trim())}</span>`).join('')}</div>`:''}</div><button class="btn btn-outline x-mini-btn" onclick="xOpenLabForm('${l.id}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xDeleteSimple('labs','${l.id}',xRenderLabs)">حذف</button></div>`).join('') : '<div class="empty-inline">هنوز نتیجه‌ای ثبت نشده است.</div>';
}

/* ============================================================
   VISITS with attachments
   ============================================================ */
window.xOpenVisitForm = function(id=null){
  const v = id ? state.visits.find(x=>x.id===id) : null;
  const f = `<div class="field"><label for="xvs-date">تاریخ ویزیت</label><input id="xvs-date" name="date" type="date" required value="${v?.date||todayKey()}"></div>
  <div class="field"><label for="xvs-doctor">پزشک</label><input id="xvs-doctor" name="doctor" maxlength="80" placeholder="نام و تخصص" value="${escapeHTML(v?.doctor||'')}"></div>
  <div class="field"><label for="xvs-place">محل</label><input id="xvs-place" name="place" maxlength="80" placeholder="مطب، کلینیک، بیمارستان" value="${escapeHTML(v?.place||'')}"></div>
  <div class="field"><label for="xvs-tags">برچسب‌ها (با ویرگول)</label><input id="xvs-tags" name="tags" maxlength="80" value="${escapeHTML(v?.tags||'')}"></div>
  <div class="field full"><label for="xvs-reason">دلیل مراجعه</label><input id="xvs-reason" name="reason" maxlength="200" value="${escapeHTML(v?.reason||'')}"></div>
  <div class="field full"><label for="xvs-said">پزشک چه گفت / چه نوشت</label><textarea id="xvs-said" name="said" maxlength="1200" placeholder="همان‌طور که گفته یا روی نسخه نوشته شده">${escapeHTML(v?.said||'')}</textarea></div>
  <div class="field full"><label for="xvs-follow">پیگیری بعدی</label><input id="xvs-follow" name="followUp" maxlength="300" placeholder="مثلاً: آزمایش ماه بعد، ویزیت دوباره در…" value="${escapeHTML(v?.followUp||'')}"></div>
  <div class="field full"><label for="xvs-attach">پیوست: عکس نسخه یا مدرک (چند فایل ممکن است)</label><input id="xvs-attach" name="attach" type="file" accept="image/*,.pdf" multiple><span class="field-hint">فایل‌ها فقط روی همین دستگاه می‌مانند.</span></div>`;
  openModal(v?'ویرایش ویزیت':'ویزیت تازه', 'نتیجه و گفتهٔ پزشک را همان‌طور که بوده ثبت کن.', f, 'x-visit', id);
};
async function xAttachThumbsHTML(item){
  if(!item.attachments?.length) return '';
  const parts = [];
  for(const a of item.attachments){ if(String(a.mime||'').startsWith('image/')){ const u = await xMediaURL(a.mediaId); if(u) parts.push(`<img src="${u}" alt="پیوست">`); } else parts.push(`<a href="#" onclick="xOpenMedia('${a.mediaId}');return false">📄 ${escapeHTML(a.fileName||'فایل')}</a>`); }
  return parts.length ? `<div class="x-attach-thumbs">${parts.join('')}</div>` : '';
}
window.xOpenMedia = async function(id){ const u = await xMediaURL(id); if(u) window.open(u, '_blank'); else toast('فایل پیدا نشد.'); };
async function xRenderVisits(){
  const list = document.getElementById('x-visit-list'); if(!list) return;
  const rows = [...state.visits].sort((a,b)=>b.date.localeCompare(a.date));
  list.innerHTML = rows.length ? '' : '<div class="empty-inline">هنوز ویزیتی ثبت نشده است.</div>';
  for(const v of rows){
    const div = document.createElement('div'); div.className = 'x-list-row';
    div.innerHTML = `<div class="x-list-main"><strong>${escapeHTML(v.doctor||'ویزیت')} · ${fmtDate(v.date)}</strong><small>${v.place?escapeHTML(v.place)+' · ':''}${v.reason?escapeHTML(v.reason):''}</small>${v.said?`<p>🩺 ${escapeHTML(v.said)}</p>`:''}${v.followUp?`<p>↪️ پیگیری: ${escapeHTML(v.followUp)}</p>`:''}${v.tags?`<div>${String(v.tags).split(/[,،]/).map(t=>`<span class="x-tagchip">#${escapeHTML(t.trim())}</span>`).join('')}</div>`:''}<span class="x-attach-slot"></span></div><button class="btn btn-outline x-mini-btn" onclick="xOpenVisitForm('${v.id}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xDeleteVisit('${v.id}')">حذف</button>`;
    list.appendChild(div);
    const slot = div.querySelector('.x-attach-slot'); if(slot) slot.innerHTML = await xAttachThumbsHTML(v);
  }
}
window.xDeleteVisit = async function(id){
  const v = state.visits.find(x=>x.id===id); if(!v || !confirm('این ویزیت و پیوست‌هایش حذف شوند؟')) return;
  for(const a of (v.attachments||[])) await xDelMedia(a.mediaId);
  state.visits = state.visits.filter(x=>x.id!==id); save(); xRenderVisits();
};

/* ============================================================
   DOCUMENT WALLET
   ============================================================ */
window.xOpenDocForm = function(id=null){
  const d = id ? state.documents.find(x=>x.id===id) : null;
  const types = ['آزمایش','نسخه','واکسن','بیمه','تصویربرداری','سایر'];
  const f = `<div class="field"><label for="xdc-type">نوع مدرک</label><select id="xdc-type" name="type">${types.map(t=>`<option ${d?.type===t?'selected':''}>${t}</option>`).join('')}</select></div>
  <div class="field"><label for="xdc-date">تاریخ مدرک</label><input id="xdc-date" name="date" type="date" required value="${d?.date||todayKey()}"></div>
  <div class="field full"><label for="xdc-title">عنوان</label><input id="xdc-title" name="title" maxlength="100" placeholder="مثلاً: آزمایش خون آبان" value="${escapeHTML(d?.title||'')}"></div>
  <div class="field"><label for="xdc-tags">برچسب‌ها (با ویرگول)</label><input id="xdc-tags" name="tags" maxlength="80" value="${escapeHTML(d?.tags||'')}"></div>
  <div class="field"><label for="xdc-note">یادداشت</label><input id="xdc-note" name="note" maxlength="200" value="${escapeHTML(d?.note||'')}"></div>
  <div class="field full"><label for="xdc-file">فایل (عکس یا PDF)${d?' — خالی بگذار تا همان فایل قبلی بماند':''}</label><input id="xdc-file" name="file" type="file" accept="image/*,.pdf"><span class="field-hint">فقط روی همین دستگاه ذخیره می‌شود.</span></div>`;
  openModal(d?'ویرایش مدرک':'مدرک تازه', 'کیف مدارک پزشکی خودت.', f, 'x-doc', id);
};
async function xRenderDocs(){
  const list = document.getElementById('x-doc-list'); if(!list) return;
  const rows = [...state.documents].sort((a,b)=>b.date.localeCompare(a.date));
  if(!rows.length){ list.innerHTML = '<div class="empty-inline">هنوز مدرکی نداری.</div>'; return; }
  list.innerHTML = `<div class="x-doc-grid">${rows.map(d=>`<div class="x-doc-card"><div class="x-doc-thumb" id="x-doc-thumb-${d.id}">${String(d.mime||'').startsWith('image/')?'':'📄'}</div><div class="x-doc-meta"><strong>${escapeHTML(d.title)}</strong><small>${escapeHTML(d.type)} · ${fmtDate(d.date)}</small>${d.tags?`<div>${String(d.tags).split(/[,،]/).map(t=>`<span class="x-tagchip">#${escapeHTML(t.trim())}</span>`).join('')}</div>`:''}<div style="margin-top:7px;display:flex;gap:5px;flex-wrap:wrap"><button class="btn btn-soft x-mini-btn" onclick="xOpenMedia('${d.mediaId}')">بازکردن</button><button class="btn btn-outline x-mini-btn" onclick="xOpenDocForm('${d.id}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xDeleteDoc('${d.id}')">حذف</button></div></div></div>`).join('')}</div>`;
  for(const d of rows){ if(String(d.mime||'').startsWith('image/')){ const el = document.getElementById('x-doc-thumb-'+d.id); const u = await xMediaURL(d.mediaId); if(el && u) el.innerHTML = `<img src="${u}" alt="">`; } }
}
window.xDeleteDoc = async function(id){
  const d = state.documents.find(x=>x.id===id); if(!d || !confirm('این مدرک و فایلش حذف شوند؟')) return;
  if(d.mediaId) await xDelMedia(d.mediaId);
  state.documents = state.documents.filter(x=>x.id!==id); save(); xRenderDocs();
};

/* ============================================================
   EMERGENCY CARD
   ============================================================ */
window.xOpenEmergencyForm = function(){
  const e = state.emergency;
  const bloods = ['','A+','A-','B+','B-','AB+','AB-','O+','O-','نمی‌دانم'];
  const f = `<div class="field"><label for="xe-blood">گروه خونی</label><select id="xe-blood" name="bloodType">${bloods.map(b=>`<option ${e.bloodType===b?'selected':''}>${b}</option>`).join('')}</select></div>
  <div class="field"><label for="xe-cname">نام تماس اضطراری</label><input id="xe-cname" name="contactName" maxlength="60" value="${escapeHTML(e.contactName||'')}"></div>
  <div class="field"><label for="xe-cphone">شمارهٔ تماس اضطراری</label><input id="xe-cphone" name="contactPhone" maxlength="30" value="${escapeHTML(e.contactPhone||'')}"></div>
  <div class="field full"><label for="xe-allergies">حساسیت‌ها (دارویی/غذایی)</label><textarea id="xe-allergies" name="allergies" maxlength="400" placeholder="همان‌طور که خودت می‌دانی">${escapeHTML(e.allergies||'')}</textarea></div>
  <div class="field full"><label for="xe-conditions">بیماری‌ها / شرایط مهم</label><textarea id="xe-conditions" name="conditions" maxlength="400">${escapeHTML(e.conditions||'')}</textarea></div>
  <div class="field full"><label for="xe-meds">داروهای مهم فعلی (خلاصه)</label><textarea id="xe-meds" name="medsSummary" maxlength="400" placeholder="خالی بگذار تا از فهرست داروهایت ساخته شود">${escapeHTML(e.medsSummary||'')}</textarea></div>
  <div class="field full"><label for="xe-note">یادداشت دیگر</label><input id="xe-note" name="note" maxlength="300" value="${escapeHTML(e.note||'')}"></div>`;
  openModal('ویرایش کارت اضطراری', 'فقط برای نمایش در شرایط اضطراری؛ روی همین دستگاه.', f, 'x-emergency', null);
};
function xEmergencyMedsText(){
  if(state.emergency.medsSummary) return state.emergency.medsSummary;
  const ms = state.meds.filter(m=>!m.archived).map(m=>m.name+(m.dose?' ('+m.dose+')':''));
  return ms.length ? ms.join('، ') : '—';
}
function xRenderEmergency(){
  const body = document.getElementById('x-emergency-body'); if(!body) return;
  const e = state.emergency;
  body.innerHTML = `<div class="x-emg-card"><h2>🆘 کارت اضطراری پزشکی</h2><p style="color:var(--muted);font-size:12px;margin:0">این اطلاعات را خود کاربر وارد کرده است.</p>
  <div class="x-emg-grid">
    <div class="x-emg-item"><small>گروه خونی</small><strong>${escapeHTML(e.bloodType||'—')}</strong></div>
    <div class="x-emg-item"><small>حساسیت‌ها</small><strong>${escapeHTML(e.allergies||'—')}</strong></div>
    <div class="x-emg-item"><small>بیماری‌ها / شرایط مهم</small><strong>${escapeHTML(e.conditions||'—')}</strong></div>
    <div class="x-emg-item"><small>داروهای مهم فعلی</small><strong>${escapeHTML(xEmergencyMedsText())}</strong></div>
    <div class="x-emg-item"><small>تماس اضطراری</small><strong>${escapeHTML(e.contactName||'—')}${e.contactPhone?' · '+escapeHTML(e.contactPhone):''}</strong></div>
    ${e.note?`<div class="x-emg-item"><small>یادداشت</small><strong>${escapeHTML(e.note)}</strong></div>`:''}
  </div>
  <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="xOpenEmergencyForm()">ویرایش کارت</button><button class="btn btn-outline" onclick="navigate('report');setTimeout(xShowQR,150)">نمایش QR این کارت</button></div></div>`;
}

/* ============================================================
   BODY MAP → pain form with location prefilled
   ============================================================ */
function xBodySVG(back){
  const R = (loc, x, y, w, h, rx=8) => `<rect class="bm-region" data-loc="${loc}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"><title>${loc}</title></rect>`;
  const side = back ? 'پشت' : '';
  return `<svg viewBox="0 0 120 250" role="img" aria-label="${back?'نمای پشت':'نمای جلو'}">
    <circle class="bm-region" data-loc="${side} سر" cx="60" cy="18" r="13"><title>${side} سر</title></circle>
    ${R((side?side+' گردن':'گردن'), 52, 32, 16, 9, 4)}
    ${R((back?'بالای پشت':'سینه'), 38, 43, 44, 26)}
    ${R((back?'پایین پشت (کمر)':'شکم'), 40, 71, 40, 24)}
    ${R('شانهٔ چپ', 24, 43, 13, 12, 5)}${R('شانهٔ راست', 83, 43, 13, 12, 5)}
    ${R('بازوی چپ', 22, 57, 11, 30, 5)}${R('بازوی راست', 87, 57, 11, 30, 5)}
    ${R('ساعد چپ', 20, 89, 10, 28, 5)}${R('ساعد راست', 90, 89, 10, 28, 5)}
    ${R('دست چپ', 19, 119, 10, 14, 5)}${R('دست راست', 91, 119, 10, 14, 5)}
    ${R('لگن', 40, 97, 40, 14)}
    ${R((back?'پشت ران چپ':'ران چپ'), 41, 113, 17, 44, 7)}${R((back?'پشت ران راست':'ران راست'), 62, 113, 17, 44, 7)}
    ${R((back?'پشت ساق چپ':'ساق چپ'), 42, 159, 15, 44, 7)}${R((back?'پشت ساق راست':'ساق راست'), 63, 159, 15, 44, 7)}
    ${R('پای چپ', 41, 205, 16, 10, 4)}${R('پای راست', 63, 205, 16, 10, 4)}
  </svg>`;
}
function xRenderBodyMap(){
  const f = document.getElementById('x-bodymap-front'), b = document.getElementById('x-bodymap-back');
  if(f && !f.dataset.done){ f.innerHTML = xBodySVG(false); b.innerHTML = xBodySVG(true);
    [f,b].forEach(root=>root.querySelectorAll('.bm-region').forEach(el=>el.addEventListener('click', ()=>{
      const loc = el.dataset.loc; openPain();
      setTimeout(()=>{ const inp = document.getElementById('pn-location'); if(inp){ inp.value = loc; inp.dispatchEvent(new Event('input')); } toast('محل انتخاب شد: '+loc+' — بقیهٔ فرم درد را کامل کن.'); }, 90);
    })));
    f.dataset.done = '1';
  }
}

/* ============================================================
   YEAR IN PIXELS + MONTHLY REVIEW + STREAKS
   ============================================================ */
let xPixelsYear = new Date().getFullYear();
window.xPixelsMove = function(n){ xPixelsYear += n; xRenderPixels(); };
function xRenderPixels(){
  const title = document.getElementById('x-pixels-title'); if(!title) return;
  title.textContent = 'سال '+new Intl.NumberFormat('fa-IR',{useGrouping:false}).format(xPixelsYear)+' میلادی';
  const byDate = {}; state.daily.forEach(d=>byDate[d.date] = d);
  const monthNames = ['ژانویه','فوریه','مارس','آوریل','مه','ژوئن','ژوئیه','اوت','سپتامبر','اکتبر','نوامبر','دسامبر'];
  let html = '';
  for(let m=0;m<12;m++){
    const dim = new Date(xPixelsYear, m+1, 0).getDate();
    html += `<div class="x-pixels-row"><span class="x-pixels-mlabel">${monthNames[m]}</span>`;
    for(let dnum=1;dnum<=31;dnum++){
      if(dnum>dim){ html += '<span class="x-px none" style="visibility:hidden"></span>'; continue; }
      const dk = todayKey(new Date(xPixelsYear, m, dnum));
      const e = byDate[dk];
      const color = e && e.mood ? MOOD_COLORS[e.mood] : 'var(--bg)';
      html += `<button class="x-px" style="background:${color}" title="${fmtDate(dk)}${e?' · حال: '+MOODS[e.mood]:''}" onclick="xCalSel='${dk}';xCalCursor=new Date('${dk}T12:00:00');xCalCursor.setDate(1);navigate('calendar')"></button>`;
    }
    html += '</div>';
  }
  document.getElementById('x-pixels-grid').innerHTML = html;
  document.getElementById('x-pixels-legend').innerHTML = MOODS.slice(1).map((m,i)=>`<span><i style="background:${MOOD_COLORS[i+1]}"></i>${m}</span>`).join('') + '<span><i style="background:var(--bg)"></i>بدون ثبت</span>';
  /* monthly review (current month) */
  const now = new Date(); const mk = todayKey(new Date(now.getFullYear(), now.getMonth(), 1));
  const inMonth = dk => dk >= mk && dk.slice(0,7) === mk.slice(0,7);
  const days = state.daily.filter(d=>inMonth(d.date));
  const avg = (arr, f) => { const vs = arr.map(f).filter(v=>Number(v)>0); return vs.length ? vs.reduce((a,b)=>a+Number(b),0)/vs.length : null; };
  const am = avg(days, d=>d.mood), ae = avg(days, d=>d.energy), as = avg(days, d=>d.sleep);
  const doses = state.doseLogs.filter(l=>inMonth(l.date));
  const mr = document.getElementById('x-month-review');
  if(mr) mr.innerHTML = `<div class="x-stat-grid">
    <div class="x-stat"><b>${xFaNum(days.length)}</b><small>روز ثبت‌شده در این ماه</small></div>
    <div class="x-stat"><b>${am===null?'—':faNum1(am)}</b><small>میانگین حال عمومی (از ۵)</small></div>
    <div class="x-stat"><b>${ae===null?'—':faNum1(ae)}</b><small>میانگین انرژی (از ۵)</small></div>
    <div class="x-stat"><b>${as===null?'—':faNum1(as)}</b><small>میانگین خواب (ساعت)</small></div>
    <div class="x-stat"><b>${xFaNum(state.symptoms.filter(s=>inMonth(s.date)).length)}</b><small>علامت ثبت‌شده</small></div>
    <div class="x-stat"><b>${xFaNum(doses.filter(d=>d.status!=='missed').length)} / ${xFaNum(doses.filter(d=>d.status==='missed').length)}</b><small>نوبت دارو: مصرف‌شده / جاافتاده</small></div></div>`;
  /* streaks */
  const dateSet = new Set(state.daily.map(d=>d.date));
  let streak = 0; const cur = new Date();
  if(!dateSet.has(todayKey(cur))) cur.setDate(cur.getDate()-1);
  while(dateSet.has(todayKey(cur))){ streak++; cur.setDate(cur.getDate()-1); }
  const sb = document.getElementById('x-streak-body');
  if(sb) sb.innerHTML = `<div class="x-stat-grid"><div class="x-stat"><b>${xFaNum(streak)} روز</b><small>رشتهٔ پیوستهٔ ثبت روزانه</small></div><div class="x-stat"><b>${xFaNum(dateSet.size)} روز</b><small>همهٔ روزهای ثبت‌شده تا امروز</small></div></div><p style="color:var(--muted);font-size:12px;line-height:2;margin:10px 0 0">رشته فقط برای دلگرمی است، نه سرزنش؛ اگر روزی نشد، هر وقت برگردی از همان‌جا ادامه بده. 🌿</p>`;
}

/* ============================================================
   EXPERIMENTS (raw averages only — no verdicts)
   ============================================================ */
window.xOpenExperimentForm = function(id=null){
  const e = id ? state.experiments.find(x=>x.id===id) : null;
  const boolTrackers = state.trackers.filter(t=>!t.archived && t.kind==='bool');
  const factorOpts = [...boolTrackers.map(t=>`<option value="tracker:${t.id}" ${e?.factorType==='tracker'&&e?.factorId===t.id?'selected':''}>ردیاب: ${escapeHTML(t.name)}</option>`), ...state.meds.filter(m=>!m.archived).map(m=>`<option value="med:${m.id}" ${e?.factorType==='med'&&e?.factorId===m.id?'selected':''}>دارو/مکمل: ${escapeHTML(m.name)}</option>`)].join('');
  const f = `<div class="field full"><label for="xe2-name">نام آزمایش</label><input id="xe2-name" name="name" maxlength="80" placeholder="مثلاً: امگا۳ و انرژی" value="${escapeHTML(e?.name||'')}"></div>
  <div class="field"><label for="xe2-factor">عامل</label><select id="xe2-factor" name="factorRaw">${factorOpts||'<option value="">اول یک ردیاب بله/نه یا دارو بساز</option>'}</select></div>
  <div class="field"><label for="xe2-measure">سنجهٔ مقایسه</label><select id="xe2-measure" name="measure"><option value="energy" ${e?.measure==='energy'?'selected':''}>انرژی</option><option value="mood" ${e?.measure==='mood'?'selected':''}>حال عمومی</option><option value="sleep" ${e?.measure==='sleep'?'selected':''}>خواب (ساعت)</option></select></div>
  <div class="field"><label for="xe2-from">از تاریخ</label><input id="xe2-from" name="from" type="date" value="${e?.from||''}"></div>
  <div class="field"><label for="xe2-to">تا تاریخ</label><input id="xe2-to" name="to" type="date" value="${e?.to||todayKey()}"></div>
  <p class="field-hint">برای دارو/مکمل، روزهای «با عامل» از روی دوره‌های ثبت‌شده حساب می‌شود. خروجی فقط میانگین خام است؛ نتیجه‌گیری با خودت و پزشکت.</p>`;
  openModal(e?'ویرایش آزمایش':'آزمایش شخصی تازه', 'بدون هیچ verdict یا توصیه‌ای؛ فقط عددهای خودت.', f, 'x-experiment2', id);
};
/* experiment submit needs factorRaw split — intercept before generic handler */
const prevSubmit3 = window.submitForm;
window.submitForm = function(ev){
  if(formMode === 'x-experiment2'){
    ev.preventDefault();
    const fd = new FormData(ev.target); const raw = String(fd.get('factorRaw')||'');
    const [factorType, factorId] = raw.split(':');
    if(!factorId){ toast('یک عامل انتخاب کن.'); return; }
    const e = {id:editingId||uuid(), name:String(fd.get('name')||'').trim()||'آزمایش شخصی', factorType, factorId, measure:String(fd.get('measure')||'energy'), from:String(fd.get('from')||''), to:String(fd.get('to')||todayKey()), createdAt:new Date().toISOString()};
    if(editingId){ const old = state.experiments.find(x=>x.id===editingId); if(old) Object.assign(old, e); } else state.experiments.push(e);
    save(); closeModal(); xRenderExperiments(); toast('آزمایش ذخیره شد.');
    return;
  }
  return prevSubmit3(ev);
};
function xExperimentResult(e){
  const from = e.from || '0000-01-01', to = e.to || todayKey();
  const onDays = new Set();
  if(e.factorType === 'tracker') state.trackerLogs.filter(l=>l.trackerId===e.factorId && l.value===true).forEach(l=>onDays.add(l.date));
  else { const med = state.meds.find(m=>m.id===e.factorId); (med?.periods||[]).forEach(p=>{ const s = p.start||from; const en = p.end||to; for(let d = new Date(s+'T12:00:00'); todayKey(d) <= en && todayKey(d) <= to; d.setDate(d.getDate()+1)) onDays.add(todayKey(d)); }); }
  const rows = state.daily.filter(d=>d.date>=from && d.date<=to && Number(d[e.measure])>0);
  const on = rows.filter(d=>onDays.has(d.date)), off = rows.filter(d=>!onDays.has(d.date));
  const avg = arr => arr.length ? arr.reduce((a,d)=>a+Number(d[e.measure]),0)/arr.length : null;
  return {on, off, avgOn:avg(on), avgOff:avg(off)};
}
function xRenderExperiments(){
  const list = document.getElementById('x-exp-list'); if(!list) return;
  const measureNames = {energy:'انرژی', mood:'حال عمومی', sleep:'خواب (ساعت)'};
  list.innerHTML = state.experiments.length ? state.experiments.map(e=>{
    const r = xExperimentResult(e);
    const fname = e.factorType==='tracker' ? (state.trackers.find(t=>t.id===e.factorId)?.name||'ردیاب') : (state.meds.find(m=>m.id===e.factorId)?.name||'دارو');
    return `<div class="x-list-row"><div class="x-list-main"><strong>${escapeHTML(e.name)}</strong><small>عامل: ${escapeHTML(fname)} · سنجه: ${measureNames[e.measure]} · ${e.from?fmtDate(e.from):'از ابتدا'} تا ${fmtDate(e.to||todayKey())}</small>
    <div class="x-stat-grid" style="margin-top:9px"><div class="x-stat"><b>${r.avgOn===null?'—':faNum1(r.avgOn)}</b><small>میانگین روزهای با عامل (${xFaNum(r.on.length)} روز)</small></div><div class="x-stat"><b>${r.avgOff===null?'—':faNum1(r.avgOff)}</b><small>میانگین روزهای بدون عامل (${xFaNum(r.off.length)} روز)</small></div></div>
    <small>این فقط میانگین خام ثبت‌های خودت است؛ برنامه نمی‌گوید عامل اثر داشته یا نداشته و هیچ توصیه‌ای نمی‌کند.</small></div>
    <button class="btn btn-outline x-mini-btn" onclick="xOpenExperimentForm('${e.id}')">ویرایش</button><button class="btn btn-outline x-mini-btn" onclick="xDeleteSimple('experiments','${e.id}',xRenderExperiments)">حذف</button></div>`;
  }).join('') : '<div class="empty-inline">هنوز آزمایشی نساخته‌ای.</div>';
}

/* ============================================================
   DOCTOR REPORT + QR + PRINT
   ============================================================ */
function xInitReport(){
  const f = document.getElementById('x-report-from'), t = document.getElementById('x-report-to');
  if(f && !f.value){ const d = new Date(); d.setDate(d.getDate()-30); f.value = todayKey(d); }
  if(t && !t.value) t.value = todayKey();
}
function xReportData(from, to){
  const inR = dk => dk >= from && dk <= to;
  const days = state.daily.filter(d=>inR(d.date)).sort((a,b)=>a.date.localeCompare(b.date));
  const avg = f => { const vs = days.map(f).filter(v=>Number(v)>0); return vs.length ? vs.reduce((a,b)=>a+Number(b),0)/vs.length : null; };
  return {
    days, avgMood:avg(d=>d.mood), avgEnergy:avg(d=>d.energy), avgSleep:avg(d=>d.sleep),
    symptoms: state.symptoms.filter(s=>inR(s.date)), pains: state.pains.filter(s=>inR(s.date)),
    vitals: state.vitals.filter(v=>inR(v.date)), labs: state.labs.filter(l=>inR(l.date)),
    visits: state.visits.filter(v=>inR(v.date)),
    doses: state.doseLogs.filter(l=>inR(l.date)),
    meds: state.meds.filter(m=>!m.archived),
    questions: (state.projectNote||'').trim(),
    clipQuestions: state.clips.filter(c=>c.status==='می‌خوام از دکتر بپرسم'),
  };
}
function xReportHTML(from, to){
  const r = xReportData(from, to);
  const medName = id => state.meds.find(m=>m.id===id)?.name || 'دارو';
  return `<div class="x-report-sec"><h3>بازهٔ گزارش</h3><p>از ${fmtDate(from)} تا ${fmtDate(to)} · ساخته‌شده با «سلامت من» — دفتر شخصی کاربر؛ بدون تشخیص یا توصیهٔ درمانی.</p></div>
  <div class="x-report-sec"><h3>خلاصهٔ روزانه</h3><p>روزهای ثبت‌شده: ${xFaNum(r.days.length)} · میانگین حال عمومی: ${r.avgMood===null?'—':faNum1(r.avgMood)} از ۵ · میانگین انرژی: ${r.avgEnergy===null?'—':faNum1(r.avgEnergy)} از ۵ · میانگین خواب: ${r.avgSleep===null?'—':faNum1(r.avgSleep)} ساعت</p></div>
  <div class="x-report-sec"><h3>داروها و مکمل‌های فعلی</h3>${r.meds.length?`<table><tr><th>نام</th><th>مقدار روی برچسب</th><th>برنامه</th></tr>${r.meds.map(m=>`<tr><td>${escapeHTML(m.name)}</td><td>${escapeHTML(m.dose||'—')}</td><td>${escapeHTML(m.times||'—')}</td></tr>`).join('')}</table>`:'<p>موردی ثبت نشده.</p>'}<p>نوبت‌های این بازه: ${xFaNum(r.doses.filter(d=>d.status!=='missed').length)} مصرف‌شده، ${xFaNum(r.doses.filter(d=>d.status==='missed').length)} جاافتاده.</p></div>
  <div class="x-report-sec"><h3>علائم این بازه</h3>${r.symptoms.length?`<table><tr><th>تاریخ</th><th>علامت</th><th>شدت</th><th>یادداشت</th></tr>${r.symptoms.map(s=>`<tr><td>${fmtDate(s.date)}</td><td>${escapeHTML(s.name||'')}</td><td>${xFaNum(s.severity||0)} از ۱۰</td><td>${escapeHTML(s.note||'')}</td></tr>`).join('')}</table>`:'<p>علامتی ثبت نشده.</p>'}</div>
  <div class="x-report-sec"><h3>نشانه‌های حیاتی</h3>${r.vitals.length?`<table><tr><th>تاریخ</th><th>نوع</th><th>مقدار</th></tr>${r.vitals.map(v=>`<tr><td>${fmtDate(v.date)}</td><td>${v.type==='bp'?'فشار خون':v.type==='sugar'?'قند خون':'وزن'}</td><td>${v.type==='bp'?xFaNum(v.sys)+'/'+xFaNum(v.dia):faNum1(Number(v.value))+' '+(v.type==='sugar'?'mg/dL':'کیلوگرم')}</td></tr>`).join('')}</table>`:'<p>ثبتی نیست.</p>'}</div>
  <div class="x-report-sec"><h3>آزمایش‌ها</h3>${r.labs.length?`<table><tr><th>تاریخ</th><th>آزمایش</th><th>مقدار</th><th>بازهٔ مرجع روی برگه</th></tr>${r.labs.map(l=>`<tr><td>${fmtDate(l.date)}</td><td>${escapeHTML(l.test)}</td><td>${escapeHTML(l.value)} ${escapeHTML(l.unit||'')}</td><td>${escapeHTML(l.refText||'—')}</td></tr>`).join('')}</table>`:'<p>ثبتی نیست.</p>'}</div>
  <div class="x-report-sec"><h3>ویزیت‌های این بازه</h3>${r.visits.length?r.visits.map(v=>`<p><b>${fmtDate(v.date)} — ${escapeHTML(v.doctor||'')}</b>${v.place?' ('+escapeHTML(v.place)+')':''}<br>${escapeHTML(v.said||'')}${v.followUp?'<br>پیگیری: '+escapeHTML(v.followUp):''}</p>`).join(''):'<p>ویزیتی ثبت نشده.</p>'}</div>
  <div class="x-report-sec"><h3>پرسش‌های من برای پزشک</h3>${r.questions?`<p style="white-space:pre-wrap">${escapeHTML(r.questions)}</p>`:'<p>پرسشی در دفتر پروژه ثبت نشده.</p>'}${r.clipQuestions.length?`<p>از کلیپ‌ها:</p><ul>${r.clipQuestions.map(c=>`<li>${escapeHTML(c.title)}${c.summary?' — '+escapeHTML(c.summary):''}</li>`).join('')}</ul>`:''}</div>`;
}
window.xRenderReport = function(){
  xInitReport();
  const from = document.getElementById('x-report-from').value, to = document.getElementById('x-report-to').value;
  document.getElementById('x-report-body').innerHTML = xReportHTML(from, to);
};
window.xPrintReport = function(){
  xInitReport();
  const from = document.getElementById('x-report-from').value, to = document.getElementById('x-report-to').value;
  let area = document.getElementById('x-print-area');
  if(!area){ area = document.createElement('div'); area.id = 'x-print-area'; document.body.appendChild(area); }
  area.innerHTML = `<h1>گزارش سلامت من برای پزشک</h1>` + xReportHTML(from, to);
  if(SalamatNative?.print){ SalamatNative.print().catch(()=>window.print()); }
  else window.print();
};
window.xShowQR = function(){
  const box = document.getElementById('x-qr-box'); if(!box) return;
  const e = state.emergency;
  const meds = state.meds.filter(m=>!m.archived).map(m=>m.name+(m.dose?' '+m.dose:'')).join('، ');
  const text = ['سلامت من — خلاصهٔ اضطراری', 'گروه خونی: '+(e.bloodType||'—'), 'حساسیت: '+(e.allergies||'—'), 'شرایط: '+(e.conditions||'—'), 'داروها: '+(meds||'—'), 'تماس اضطراری: '+((e.contactName||'')+' '+(e.contactPhone||'')).trim()].join('\n');
  try{
    if(typeof qrcode === 'undefined') throw new Error('qr lib');
    if(qrcode.stringToBytesFuncs?.['UTF-8']) qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    box.innerHTML = qr.createSvgTag({cellSize:5, margin:10, scalable:true}) + `<p>این QR فقط روی صفحهٔ گوشی تو ساخته و نشان داده می‌شود؛ هیچ پیوند یا سروری در کار نیست.<br>${escapeHTML(text).replace(/\n/g,'<br>')}</p>`;
  }catch(err){ box.innerHTML = '<p>ساختن QR ممکن نشد؛ متن خلاصه: '+escapeHTML(text).replace(/\n/g,'<br>')+'</p>'; }
  box.classList.remove('hidden');
  box.scrollIntoView({behavior:'smooth'});
};

/* ============================================================
   CLIPS upgrade: source, one-line summary, status, tags,
   article links, "add to doctor questions"
   ============================================================ */
(function xMountClipFields(){
  const form = document.getElementById('clipForm'); if(!form) return;
  if(document.getElementById('clipSource')) return;
  const grid = form.querySelector('.form-grid') || form;
  const div = document.createElement('div'); div.className = 'field full'; div.id = 'x-clip-fields';
  div.innerHTML = `<label for="clipSummary">خلاصهٔ یک‌خطی (با کلمهٔ خودت: این کلیپ/مقاله چی می‌گفت؟)</label><input id="clipSummary" maxlength="200" placeholder="مثلاً: دربارهٔ خواب و منیزیم بود">
  <label for="clipSource" style="margin-top:10px;display:block">منبع / نام پیج</label><input id="clipSource" maxlength="80" placeholder="مثلاً: پیج دکتر … یا سایت …">
  <label for="clipStatus" style="margin-top:10px;display:block">وضعیت</label><select id="clipStatus"><option>فقط دیدم</option><option>می‌خوام از دکتر بپرسم</option><option>با دکتر مرور شد</option></select>
  <label for="clipTags" style="margin-top:10px;display:block">برچسب‌ها (با ویرگول)</label><input id="clipTags" maxlength="80" placeholder="مثلاً: خواب، مکمل">
  <p class="field-hint">پیوند می‌تواند اینستاگرام یا هر مقاله‌ای باشد. محتوای کلیپ‌ها بررسی یا تأیید نمی‌شود؛ برای پیگیری نزد پزشک نگهشان دار.</p>`;
  const notesField = document.getElementById('clipNotes')?.closest('.field');
  if(notesField) notesField.after(div); else grid.appendChild(div);
  const origOpen = window.openClipForm;
  window.openClipForm = function(id=null){
    origOpen(id);
    const item = id ? state.clips.find(x=>x.id===id) : null;
    const set = (i, v) => { const el = document.getElementById(i); if(el) el.value = v||''; };
    set('clipSummary', item?.summary); set('clipSource', item?.source); set('clipTags', item?.tags);
    const st = document.getElementById('clipStatus'); if(st) st.value = item?.status || 'فقط دیدم';
    const urlEl = document.getElementById('clipUrl'); if(urlEl && item?.url && item.urlKind==='article') urlEl.value = item.url;
  };
  const origSave = window.saveClip;
  window.saveClip = async function(ev){
    const rawUrl = (document.getElementById('clipUrl')?.value || '').trim();
    const my = { summary:(document.getElementById('clipSummary')?.value||'').trim(), source:(document.getElementById('clipSource')?.value||'').trim(), status:document.getElementById('clipStatus')?.value||'فقط دیدم', tags:(document.getElementById('clipTags')?.value||'').trim() };
    await origSave(ev);
    const item = [...state.clips].sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||''))[0];
    if(item){
      Object.assign(item, my);
      if(rawUrl && /^https?:\/\//i.test(rawUrl) && item.url !== rawUrl){ item.url = rawUrl; item.urlKind = 'article'; }
      else if(item.url) item.urlKind = 'instagram';
      save(); window.renderClips();
    }
  };
  const origRender = window.renderClips;
  window.renderClips = async function(){
    await origRender();
    const items = [...(state.clips||[])].sort((a,b)=>(b.updatedAt||b.createdAt||'').localeCompare(a.updatedAt||a.createdAt||''));
    const cards = document.querySelectorAll('#clipList .clip-card');
    cards.forEach((card, i)=>{
      const c = items[i]; if(!c || card.querySelector('.x-clip-ext')) return;
      const div = document.createElement('div'); div.className = 'x-clip-ext'; div.style.marginTop = '8px';
      let h = '';
      if(c.summary) h += `<p style="font-size:12px;color:var(--ink);margin:0 0 4px">📝 ${escapeHTML(c.summary)}</p>`;
      if(c.source) h += `<span class="clip-source">منبع: ${escapeHTML(c.source)}</span> `;
      h += `<span class="status-badge">${escapeHTML(c.status||'فقط دیدم')}</span> `;
      if(c.tags) h += String(c.tags).split(/[,،]/).map(t=>`<span class="x-tagchip">#${escapeHTML(t.trim())}</span>`).join('');
      h += `<div style="margin-top:8px"><button class="btn btn-soft x-mini-btn" onclick="xClipToQuestions('${c.id}')">+ افزودن به پرسش‌های پزشک</button></div>`;
      div.innerHTML = h; card.appendChild(div);
      if(c.urlKind === 'article'){ const a = card.querySelector('.clip-link'); if(a) a.textContent = 'بازکردن پیوند ↗'; }
    });
  };
})();
window.xClipToQuestions = function(id){
  const c = state.clips.find(x=>x.id===id); if(!c) return;
  const line = '• ' + (c.title||'کلیپ') + (c.summary ? ' — '+c.summary : '') + (c.source ? ' (منبع: '+c.source+')' : '');
  state.projectNote = ((state.projectNote||'').trim() + '\n' + line).trim();
  if(c.status !== 'با دکتر مرور شد') c.status = 'می‌خوام از دکتر بپرسم';
  save(); window.renderClips(); toast('به پرسش‌های پزشک اضافه شد (در بخش پروژه).');
};

/* ============================================================
   HEALTH IMPORT (Health Connect / HealthKit) — opt-in, read-only
   ============================================================ */
window.xImportHealth = async function(){
  try{
    if(!isNative()){ toast('واردکردن از سلامت گوشی فقط در نسخهٔ برنامه ممکن است.'); return; }
    const HC = capPlugin('HealthConnect');
    if(HC){
      const avail = await HC.checkAvailability();
      if(avail?.isAvailable === false){ toast('Health Connect روی این گوشی در دسترس نیست.'); return; }
      await HC.requestHealthPermissions({read:['Steps','SleepSession']}).catch(()=>{});
      const end = new Date(); const start = new Date(); start.setDate(start.getDate()-30);
      const steps = await HC.readRecords({type:'Steps', timeRangeFilter:{type:'between', startTime:start, endTime:end}}).catch(()=>null);
      if(steps?.records){ for(const r of steps.records){ const dk = String(r.startTime||'').slice(0,10); if(dk) state.healthImport.steps[dk] = (state.healthImport.steps[dk]||0) + (r.count||0); } }
      const sleep = await HC.readRecords({type:'SleepSession', timeRangeFilter:{type:'between', startTime:start, endTime:end}}).catch(()=>null);
      if(sleep?.records){ for(const r of sleep.records){ const dk = String(r.startTime||'').slice(0,10); const hrs = (new Date(r.endTime) - new Date(r.startTime))/36e5; if(dk && hrs>0) state.healthImport.sleep[dk] = Math.round(hrs*10)/10; } }
      save(); toast('قدم و خواب ۳۰ روز گذشته از سلامت گوشی خوانده شد (فقط خواندنی).');
      if(xCurrentSub==='calendar') xRenderCalendar();
      return;
    }
    toast('پلاگین سلامت گوشی در این نسخه فعال نیست.');
  }catch(e){ toast('خواندن از سلامت گوشی ممکن نشد.'); }
};

/* ============================================================
   INIT
   ============================================================ */
(function xInit(){
  xNormalize();
  /* settings: health import card */
  const grid = document.querySelector('#view-settings .settings-grid');
  if(grid && !document.getElementById('x-health-card')){
    const c = document.createElement('article'); c.className = 'settings-card'; c.id = 'x-health-card';
    c.innerHTML = `<h3>خواندن از سلامت گوشی</h3><p>اگر بخواهی، قدم‌ها و خواب ۳۰ روز گذشته از «سلامت گوشی» (Health Connect) خوانده و در تقویم نشان داده می‌شود. فقط خواندنی است و چیزی به جایی فرستاده نمی‌شود.</p><div class="settings-buttons"><button class="btn btn-outline" onclick="xImportHealth()">خواندن قدم و خواب</button></div>`;
    grid.appendChild(c);
  }
  xRenderSettingsExt(true);
  xInitNativeReminders();
  if(xLockGet()) xShowLock();
  window.renderAll();
})();
