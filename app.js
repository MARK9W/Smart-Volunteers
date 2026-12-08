window.__MARK_ADMIN_APP_VERSION__ = 'sheets7-20261208-r85-week-status';
const $ = s => document.querySelector(s);
(function(){const s=$('#logoimg').src;document.querySelectorAll('img[data-logo]').forEach(i=>i.src=s);$('#fav').href=s;$('#fav2').href=s;})();
let TOKEN = null, USER = null, MAXD = 5, HOUSES = [], period = currentWeekPeriod();
/* r42: สัปดาห์ตามวันที่ปัจจุบัน (เขตเวลาไทย): 1-7=w1, 8-14=w2, 15-21=w3, 22+=w4 */
function currentWeekPeriod(){
  const d = Number(new Date(Date.now() + 7*3600*1000).toISOString().slice(8,10));
  return d <= 7 ? 'w1' : d <= 14 ? 'w2' : d <= 21 ? 'w3' : 'w4';
}
document.querySelectorAll('#seg button').forEach(x => x.classList.toggle('on', x.dataset.p === period));
let lvMap = null, lvSat = null, lvRoad = null, lvPins = null, lvCircles = null, lvZone = null, lvData = null, lvKey = '', lvAt = 0, lvLoading = null, lvIsSat = true, lvLast = null, lvTimer = null, LV_F = { unit: '', tambon: '', moo: '' };
let fitted = false, map = null, markers = {}, meMarker = null, accCircle = null, me = null, watchId = null, imgData = null;

/* r37: non-blocking UI remains stable beneath the login loading popup */
function setLoginWait(show, text){
  const overlay=document.getElementById('loginWaitOverlay');
  if(!overlay)return;
  if(text){const msg=document.getElementById('loginWaitMessage');if(msg)msg.textContent=text;}
  overlay.classList.toggle('on',!!show);
  overlay.setAttribute('aria-busy',show?'true':'false');
}
/* ---- server call + r35 shared loading indicator ---- */
const API_LOADING = {count:0,started:0,timer:null,percent:0,serial:0};
function apiProgressVisible(){
  const main=document.getElementById('main');
  return !!(main&&main.classList.contains('on')&&!refreshingApp);
}
function apiLoadingStart(label){
  if(!apiProgressVisible())return false;
  API_LOADING.count++;
  if(API_LOADING.count===1){
    API_LOADING.started=Date.now();API_LOADING.percent=4;API_LOADING.serial++;
    setRefreshProgress(4,label||'กำลังโหลดข้อมูล…');
    const overlay=document.getElementById('refreshOverlay');
    if(overlay){overlay.classList.add('on');overlay.setAttribute('aria-busy','true');}
    clearInterval(API_LOADING.timer);
    API_LOADING.timer=setInterval(()=>{
      const elapsed=Date.now()-API_LOADING.started;
      const estimate=Math.max(1800,Number(ls.get('lt'))||3500);
      API_LOADING.percent=Math.max(API_LOADING.percent,Math.min(94,4+90*(1-Math.exp(-elapsed/estimate))));
      setRefreshProgress(API_LOADING.percent,label||'กำลังโหลดข้อมูล…');
    },140);
  }
  return true;
}
function apiLoadingFinish(active){
  if(!active)return;
  API_LOADING.count=Math.max(0,API_LOADING.count-1);
  if(API_LOADING.count)return;
  clearInterval(API_LOADING.timer);API_LOADING.timer=null;
  setRefreshProgress(100,'ดำเนินการเสร็จแล้ว');
  const serial=API_LOADING.serial;
  setTimeout(()=>{
    if(API_LOADING.count===0&&serial===API_LOADING.serial&&!refreshingApp){
      const overlay=document.getElementById('refreshOverlay');
      if(overlay){overlay.classList.remove('on');overlay.setAttribute('aria-busy','false');}
    }
  },220);
}
/* r46: per-session read cache and in-flight request coalescing.
   Only successful read-only responses are cached. Writes invalidate all snapshots. */
const READ_TTL = Object.freeze({
  api_stats:120000, api_getHouses:300000, api_houseDetails:120000,
  api_adminDashboard:120000, api_adminHouseList:300000,
  api_adminHistory:120000, api_adminCheckins:60000,
  api_adminCheckinWeeks:60000, api_adminCheckinUser:120000,
  api_larvaeMap:120000, api_adminDengueMap:60000, api_adminHouseMap:120000
});
/* r61: แสดงข้อมูลที่เก็บในเครื่องทันที แล้วอัปเดตเบื้องหลัง (stale-while-revalidate)
   ใช้กับหน้าที่เปิดบ่อยเท่านั้น และเก็บใน localStorage จึงเร็วแม้ปิดแอปแล้วเปิดใหม่ (ลบเมื่อออกจากระบบ) */
const SWR_FN = Object.freeze({api_stats:1, api_getHouses:1, api_adminDashboard:1, api_adminHouseList:1, api_adminHouseMap:1});
const STALE_MAX = 24*3600*1000;
const ADMIN_KEY = 'mark_admin_user_r61';
let CACHE_EPOCH = 0;
function storeOf(key){try{return SWR_FN[key.split(':')[2]]?localStorage:sessionStorage;}catch(e){return null;}}
const READ_PREFIX='mark_r50_zero_read:';
const READ_MEM=new Map(), READ_PENDING=new Map();
function readKey(fn,args){
  const token=String(args[0]||'');
  // Hash only to partition cache among sessions, never store the token itself in cache keys.
  let h=2166136261;
  for(let i=0;i<token.length;i++){h^=token.charCodeAt(i);h=Math.imul(h,16777619);}
  return READ_PREFIX+(h>>>0).toString(36)+':'+fn+':'+JSON.stringify(args.slice(1));
}
function clearReadCache(){
  CACHE_EPOCH++;READ_MEM.clear();READ_PENDING.clear();
  ['sessionStorage','localStorage'].forEach(name=>{
    try{const st=window[name];for(let i=st.length-1;i>=0;i--){const k=st.key(i);if(k&&k.indexOf(READ_PREFIX)===0)st.removeItem(k);}}catch(e){}
  });
}
function cachedEntry(key){
  let entry=READ_MEM.get(key);
  if(!entry){try{const raw=storeOf(key).getItem(key);entry=raw?JSON.parse(raw):null;if(entry)READ_MEM.set(key,entry);}catch(e){}}
  return entry||null;
}
function storeRead(key,ttl,data){
  const entry={t:Date.now(),ttl,data};READ_MEM.set(key,entry);
  // ชุดข้อมูลใหญ่เก็บเฉพาะในหน่วยความจำ เพื่อไม่ให้พื้นที่เก็บของเบราว์เซอร์เต็ม
  try{
    const st=storeOf(key),str=JSON.stringify(entry);
    st.removeItem(key);
    if(str.length<1500000)st.setItem(key,str);
  }catch(e){}
}
function callNetwork(fn,...args){return callServer(fn,args,false);}
// quiet = ทำงานเบื้องหลัง ไม่ขึ้นหน้าต่างโหลดบังจอ
function callServer(fn,args,quiet){
  const show=!quiet&&fn!=='api_login'&&fn!=='api_checkinPhotoFallback'&&apiLoadingStart('กำลังโหลดข้อมูลจากเซิร์ฟเวอร์…');
  return new Promise((res,rej)=>{
    if(!window.google||!google.script||!google.script.run){apiLoadingFinish(show);rej(new Error('ไม่พบการเชื่อมต่อ Google Apps Script กรุณาเปิดผ่านลิงก์ Web App'));return;}
    google.script.run.withSuccessHandler(r=>{
      apiLoadingFinish(show);
      if(r&&r.ok===false&&r.error==='AUTH'){
        if(args[0]===TOKEN){clearReadCache();logout(true);}
        return rej(new Error('เซสชันหมดอายุ'));
      }
      if(r&&r.ok&&fn!=='api_login'&&fn!=='api_checkinPhotoFallback'&&!Object.prototype.hasOwnProperty.call(READ_TTL,fn)&&!/^api_(session|bootstrap)$/.test(fn))clearReadCache();
      res(r);
    }).withFailureHandler(e=>{apiLoadingFinish(show);rej(e);})[fn](...args);
  });
}
function fetchRead(fn,args,key,quiet){
  if(READ_PENDING.has(key))return READ_PENDING.get(key);
  const epoch=CACHE_EPOCH;
  const pending=callServer(fn,args,quiet).then(r=>{if(r&&r.ok&&epoch===CACHE_EPOCH)storeRead(key,READ_TTL[fn],r);return r;})
    .finally(()=>{if(READ_PENDING.get(key)===pending)READ_PENDING.delete(key);});
  READ_PENDING.set(key,pending);return pending;
}
function revalidate(fn,args,key,old){
  const epoch=CACHE_EPOCH;
  fetchRead(fn,args,key,true).then(r=>{
    if(r&&r.ok&&epoch===CACHE_EPOCH&&args[0]===TOKEN&&JSON.stringify(r)!==JSON.stringify(old))applyFresh(fn,args,r);
  }).catch(e=>console.warn('อัปเดตข้อมูลเบื้องหลังไม่สำเร็จ',fn,e));
}
// นำข้อมูลใหม่ที่โหลดเบื้องหลังขึ้นหน้าจอ
function applyFresh(fn,args,r){
  try{
    if(fn==='api_adminDashboard'){
      const g=adminRange();
      if(args[1]===g.from&&args[2]===g.to){AD_DATA=r;AD_PERIOD=adminRangeKey(g);renderCurrentAdminPage();}
    }else if(fn==='api_adminHouseList'){AH_DATA=r;renderAdminHouses();}
    else if(fn==='api_adminHouseMap'){
      HM_DATA=r;
      $('#hmTotal').textContent='บ้านทั้งหมด: '+r.counts.houses.toLocaleString('th-TH');
      $('#hmValid').textContent='มีพิกัด: '+r.counts.withCoords.toLocaleString('th-TH');
      $('#hmMissing').textContent='ไม่มีพิกัด: '+r.counts.withoutCoords.toLocaleString('th-TH');
      if($('#page-adminmap').classList.contains('on'))hmRender(false);
    }else if(fn==='api_stats'){STATS[args[1]]={t:Date.now(),data:r};if(args[1]===period)renderStats(r);}
    else if(fn==='api_getHouses'){HOUSES=r.houses;housesAt=Date.now();if(map)drawMarkers(false);}
  }catch(e){console.error('แสดงข้อมูลใหม่ไม่สำเร็จ',e);}
}
function callRead(fn,args,fresh,quiet){
  if(!READ_TTL[fn])return callServer(fn,args,!!quiet);
  const key=readKey(fn,args);
  if(!fresh){
    const hit=cachedEntry(key),age=hit?Date.now()-hit.t:0;
    if(hit&&age<=hit.ttl)return Promise.resolve(hit.data);
    if(hit&&SWR_FN[fn]&&age<=STALE_MAX){revalidate(fn,args,key,hit.data);return Promise.resolve(hit.data);}
  }
  return fetchRead(fn,args,key,!!quiet);
}
function call(fn,...args){return callRead(fn,args,false);}
function callFresh(fn,...args){return callRead(fn,args,true);}
// r81: ซิงก์ข้อมูลเบื้องหลังโดยไม่ขึ้นหน้าต่างโหลดบังจอ
function callFreshQuiet(fn,...args){return callRead(fn,args,true,true);}

const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} }, del: k => { try { localStorage.removeItem(k) } catch (e) {} } };

function toast(t, ms) { const e = $('#toast'); if (!e) { console.warn(t); return; } e.textContent = t; e.style.display = 'block'; clearTimeout(toast._timer); toast._timer = setTimeout(() => e.style.display = 'none', ms || 3200); }
function fmtDT(ms) { return new Date(ms).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' น.'; }
function fmtShort(ms) { return new Date(ms).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' น.'; }
function fmtD(ms) { return new Date(ms).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' }); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function dist(a, b, c, d) { const R = 6371000, r = Math.PI / 180, dl = (c - a) * r, dg = (d - b) * r; const x = Math.sin(dl / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }

function showModal(html) { $('#modal').classList.remove('sheet'); $('#mbox').innerHTML = html; $('#modal').classList.add('on'); }
function showSheet(html) { $('#modal').classList.add('sheet'); $('#mbox').innerHTML = html; $('#modal').classList.add('on'); }
function closeModal() { disposeAdminHousePicker(); sheetLock = false; $('#modal').classList.remove('on'); $('#modal').classList.remove('sheet'); }
$('#modal').addEventListener('click', e => { if (e.target === e.currentTarget && e.currentTarget.classList.contains('sheet') && !sheetLock) closeModal(); });


/* ---- แถบเปอร์เซ็นต์ระหว่างรอเซิร์ฟเวอร์ ---- */
// ความคืบหน้าแบบประมาณการ: วิ่งเร็วตอนต้นแล้วชะลอไปหยุดราว 92% จนกว่าเซิร์ฟเวอร์จะตอบ
// ใช้เวลาโหลดครั้งล่าสุดของเครื่องนี้เป็นตัวกำหนดความเร็ว
function trackProgress(promise, onTick, expectMs) {
  const t0 = Date.now(), base = expectMs || Number(ls.get('lt')) || 3000;
  onTick(3);
  const id = setInterval(() => {
    const x = (Date.now() - t0) / base;
    onTick(Math.min(92, 3 + 89 * (1 - Math.exp(-x * 1.6))));
  }, 120);
  return promise.then(r => { clearInterval(id); ls.set('lt', String(Math.min(15000, Date.now() - t0))); onTick(100); return r; },
    e => { clearInterval(id); throw e; });
}
function loadingBoxHtml(label) {
  return '<div class="empty">' + label + ' <b id="ldPct">0%</b>' +
    '<div class="loading-percent-track"><div id="ldFill" class="loading-percent-fill"></div></div></div>';
}
function listTick(p) {
  const a = $('#ldPct'), f = $('#ldFill');
  if (a) a.textContent = Math.round(p) + '%';
  if (f) f.style.width = Math.round(p) + '%';
}

/* ---- auth ---- */
$('#lform').addEventListener('submit', async e => {
  e.preventDefault(); $('#lerr').textContent = ''; $('#lbtn').disabled = true; $('#lbtn').textContent = 'กำลังเข้าสู่ระบบ…'; $('#lbtn').classList.add('login-busy'); setLoginWait(true,'กำลังตรวจสอบข้อมูลเข้าสู่ระบบ…');
  try {
    const r = await call('api_login', $('#lu').value, $('#lp').value);
    if (!r.ok) { $('#lerr').textContent = r.error; }
    else { clearReadCache(); TOKEN = r.token; ls.set('tk', TOKEN); enter(r.user, r.maxDistance, r); }
  } catch (err) { $('#lerr').textContent = 'เชื่อมต่อไม่ได้: ' + (err.message || err); }
  $('#lbtn').disabled = false; $('#lbtn').textContent = 'เข้าสู่ระบบ'; $('#lbtn').classList.remove('login-busy'); setLoginWait(false);
});

const CACHE_KEY = 'mark_bs_7sheets_r50_zero';
const STATS = {};
let housesAt = 0;
function saveCache(r) {
  try { ls.set(CACHE_KEY, JSON.stringify({ user: r.user, maxd: r.maxDistance, stats: r.stats, houses: r.houses, savedAt: Date.now() })); } catch (e) {}
}
function readCache() {
  try { const t = ls.get(CACHE_KEY); return t ? JSON.parse(t) : null; } catch (e) { return null; }
}
function invalidateStats() { for (const k in STATS) delete STATS[k]; }
function applyData(r) {
  if (r.stats) { STATS[r.stats.period || 'w1'] = { t: Date.now(), data: r.stats }; if ((r.stats.period || 'w1') === period) renderStats(r.stats); }
  if (r.houses) { HOUSES = r.houses; housesAt = Date.now(); if (map) { drawMarkers(!fitted); if (HOUSES.length) fitted = true; } }
}
function setUser(user, maxd) {
  USER = user || {};
  MAXD = Number(maxd) || MAXD || 5;
  if (USER.role === 'admin') ls.set(ADMIN_KEY, JSON.stringify({ user: USER, maxd: MAXD }));
  else ls.del(ADMIN_KEY);
  $('#uname').textContent = USER.name || '-';
  $('#umeta').textContent = USER.role === 'admin' ? ('ผู้ดูแล · '+(USER.allUnits?'ทุกหน่วยบริการ':USER.unitCode+' · '+(USER.unit||''))) : [USER.unit || '-', 'ต.' + (USER.tambon || '-'), 'อ.' + (USER.amphoe || '-')].join(' · ');
}
// โหลดสถิติ + รายการบ้านในการเรียกเซิร์ฟเวอร์ครั้งเดียว
async function syncData(force, quiet) {
  const epoch = CACHE_EPOCH, token = TOKEN;
  const r = await callServer('api_bootstrap', [token, period, !!force], !!quiet);
  if (token !== TOKEN || epoch !== CACHE_EPOCH) return r; // ออกจากระบบหรือมีการบันทึกระหว่างโหลด
  if (!r || !r.ok) throw new Error((r && r.error) || 'โหลดข้อมูลไม่สำเร็จ');
  setUser(r.user, r.maxDistance);
  applyData(r);
  saveCache(r);
  return r;
}
function showMain() {
  setLoginWait(false);
  $('#login').classList.remove('on');
  $('#main').classList.add('on');
  $('#main').classList.remove('compact'); $('#main').classList.remove('lvslim');
  const isAdmin = USER && USER.role === 'admin';
  $('#main').classList.toggle('role-admin', !!isAdmin);
  const NAV_ADMIN = ['admin','checkins','areas','track','settings'], NAV_VOL = ['stats','map','track'];
  document.querySelectorAll('.nav button').forEach(b => { b.style.display = (isAdmin ? NAV_ADMIN : NAV_VOL).includes(b.dataset.t) ? '' : 'none'; b.classList.toggle('on', b.dataset.t === (isAdmin ? 'admin' : 'stats')); });
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.id === (isAdmin ? 'page-admin' : 'page-stats')));
  $('#main').classList.toggle('lvslim', !!isAdmin);
  setTimeout(() => { const nav = document.querySelector('#main .nav'); if (nav) nav.scrollLeft = 0; }, 0);
  if (isAdmin) loadAdminDashboard();
}

function enter(user, maxd, data) {
  try {
    setUser(user, maxd);
    showMain();
    if (user && user.role === 'admin') return;
    if (data && data.stats && data.houses) {
      applyData(data);
      saveCache({ user: user, maxDistance: maxd, stats: data.stats, houses: data.houses });
    } else {
      const prev = readCache();
      const hasPrev = !!(prev && prev.user && prev.user.username === USER.username && prev.stats && prev.houses);
      if (hasPrev) applyData(prev);
      else $('#list').innerHTML = loadingBoxHtml('กำลังโหลดข้อมูล…');
      trackProgress(syncData(false, hasPrev), listTick).catch(err => {
        if (hasPrev) { console.warn('อัปเดตข้อมูลเบื้องหลังไม่สำเร็จ', err); return; }
        const list = $('#list');
        if (list) list.innerHTML = '<div class="empty">โหลดข้อมูลไม่สำเร็จ: ' + esc(err && err.message ? err.message : err) + '</div>';
      });
    }
  } catch (err) {
    console.error('แสดงหน้าแอปไม่สำเร็จ', err);
    showMain();
    const list = $('#list');
    if (list) list.innerHTML = '<div class="empty">เข้าสู่ระบบแล้ว แต่แสดงข้อมูลไม่สำเร็จ กรุณากดรีเฟรชอีกครั้ง</div>';
  }
}
let refreshingApp = false;
function setRefreshProgress(percent, message) {
  const fill = $('#refreshFill'), value = $('#refreshPercent'), status = $('#refreshStatus');
  if (fill) fill.style.width = Math.max(0, Math.min(100, percent)) + '%';
  if (value) value.textContent = Math.round(percent) + '%';
  if (status) status.textContent = message || 'กำลังโหลดข้อมูล…';
}
async function refreshApp() {
  if (refreshingApp) return;
  if (!TOKEN) { toast('กรุณาเข้าสู่ระบบก่อนรีเฟรช'); return; }
  refreshingApp = true;
  const b = document.querySelector('.refreshbtn'), overlay = $('#refreshOverlay');
  if (b) { b.disabled = true; b.style.opacity = '.65'; }
  if (overlay) overlay.classList.add('on');
  try {
    setRefreshProgress(5, 'กำลังตรวจสอบเซสชัน…');
    setRefreshProgress(10, 'กำลังโหลดข้อมูลจากเซิร์ฟเวอร์…');
    invalidateStats();
    // ผู้ดูแลกดรีเฟรช: ล้างแคชฝั่งเซิร์ฟเวอร์ก่อน เพื่อให้เห็นการแก้ชีตโดยตรงทันที
    if (USER && USER.role === 'admin') { await call('api_clearCache', TOKEN); AH_DATA = null; HM_DATA = null; DG_DATA = null; }
    if (USER && USER.role === 'admin') { if(document.getElementById('page-adminmap')?.classList.contains('on')) await loadAdminHouseMap(true); else if(document.getElementById('page-denguemap')?.classList.contains('on')) await loadDengueMap(true); else await loadAdminDashboard(true); if(document.getElementById('page-adminhouses')?.classList.contains('on')) await loadAdminHouseList(true); const ckp=document.getElementById('page-checkins'); if (ckp && ckp.classList.contains('on')) { await loadCheckins(true); await loadCkWeeks(true); } setRefreshProgress(100,'อัปเดตสำเร็จ'); return; }
    await trackProgress(syncData(true), p => setRefreshProgress(10 + p * 0.75, 'กำลังโหลดข้อมูลจากเซิร์ฟเวอร์…'));
    setRefreshProgress(85, 'กำลังปรับปรุงแผนที่และหน้าจอ…');
    if (map) { drawMarkers(false); map.invalidateSize(); updateDistLabels(); }
    if (document.getElementById('page-denguemap')?.classList.contains('on')) { DG_DATA = null; await loadDengueMap(true); }
    setRefreshProgress(100, 'โหลดข้อมูลเรียบร้อยแล้ว');
    toast('รีเฟรชข้อมูลสำเร็จ');
    await new Promise(resolve => setTimeout(resolve, 450));
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    if (message.indexOf('เซสชัน') >= 0 || message.indexOf('AUTH') >= 0) {
      if (overlay) overlay.classList.remove('on');
      logout(true);
    } else {
      setRefreshProgress(100, 'โหลดข้อมูลไม่สำเร็จ');
      toast('รีเฟรชไม่สำเร็จ: ' + message);
      await new Promise(resolve => setTimeout(resolve, 900));
    }
  } finally {
    if (overlay) overlay.classList.remove('on');
    if (b) { b.disabled = false; b.style.opacity = '1'; }
    refreshingApp = false;
  }
}

function logout(silent) {
  ls.del('tk'); ls.del(CACHE_KEY); ls.del(ADMIN_KEY); clearReadCache(); TOKEN = null; USER = null; HOUSES = []; housesAt = 0; invalidateStats(); AD_DATA = null; AD_PERIOD = ''; lvData = null; lvKey = ''; lvAt = 0; DG_DATA = null; LV_F = { unit: '', tambon: '', moo: '' }; adminResetRange(); AD_F={unit:'',tambon:'',village:''};
  if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  setLoginWait(false); $('#main').classList.remove('on'); $('#login').classList.add('on');
  if (silent) $('#lerr').textContent = 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่';
}
function tokenAlive(token) {
  try {
    let p = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    p += '='.repeat((4 - p.length % 4) % 4);
    const d = atob(p);
    return Number(d.slice(d.lastIndexOf('|') + 1)) > Date.now();
  } catch (e) { return false; }
}
async function boot() {
  TOKEN = ls.get('tk');
  if (!TOKEN) return;
  setLoginWait(true,'กำลังตรวจสอบเซสชัน…');
  // แสดงข้อมูลที่เก็บไว้ล่าสุดทันที แล้วอัปเดตจากเซิร์ฟเวอร์ตามหลังแบบไม่บังจอ
  let cached = null, shown = '';
  if (tokenAlive(TOKEN)) {
    let admin = null;
    try { admin = JSON.parse(ls.get(ADMIN_KEY) || 'null'); } catch (e) {}
    cached = readCache();
    if (admin && admin.user) { shown = 'admin'; enter(admin.user, admin.maxd); }
    else if (cached && cached.user && cached.user.role !== 'admin' && cached.stats && cached.houses) { shown = 'volunteer'; enter(cached.user, cached.maxd, cached); }
  }
  const token = TOKEN, epoch = CACHE_EPOCH;
  try {
    const r = await callServer('api_bootstrap', [token, period, false], !!shown);
    if (token !== TOKEN) return;
    if (r && r.ok) {
      if (r.user && r.user.role === 'admin') {
        if (shown === 'admin') setUser(r.user, r.maxDistance); else enter(r.user, r.maxDistance, r);
      } else if (shown === 'volunteer') {
        if (epoch === CACHE_EPOCH) { setUser(r.user, r.maxDistance); applyData(r); saveCache(r); }
      } else enter(r.user, r.maxDistance, r);
    }
  } catch (e) {
    console.error('ตรวจสอบเซสชันไม่สำเร็จ', e);
    const loginError = $('#lerr');
    if (loginError && !$('#main').classList.contains('on')) loginError.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาเข้าสู่ระบบอีกครั้ง';
  }
  setLoginWait(false);
  pqFlush();
}
// เริ่มหลังสคริปต์ทั้งไฟล์ประกาศตัวแปรครบแล้ว (หน้าผู้ดูแลจากแคชถูกวาดทันที)
setTimeout(boot, 0);

// แสดงข้อผิดพลาดบนหน้าจอแทนการปล่อยให้ผู้ใช้เห็นหน้าว่าง
window.addEventListener('error', function(event) {
  console.error('App runtime error:', event.error || event.message);
  const bar = $('#errbar');
  if (bar) { bar.style.display = 'block'; bar.textContent = 'เกิดข้อผิดพลาด: ' + (event.message || event.error) + (event.lineno ? ' (บรรทัด ' + event.lineno + ')' : ''); }
});
window.addEventListener('unhandledrejection', function(event) {
  console.error('App async error:', event.reason);
  const bar = $('#errbar');
  if (bar) { bar.style.display = 'block'; bar.textContent = 'เกิดข้อผิดพลาด: ' + (event.reason && event.reason.message ? event.reason.message : event.reason); }
});

/* Mobile nav: keep the selected tab visible without scrolling the document. */
function keepActiveNavVisible(instant) {
  const nav = document.querySelector('#main .nav');
  const active = nav && nav.querySelector('button.on');
  if (!nav || !active || window.innerWidth >= 900) return;
  const left = active.offsetLeft - nav.offsetLeft;
  const right = left + active.offsetWidth;
  const target = left < nav.scrollLeft ? left - 9 :
    right > nav.scrollLeft + nav.clientWidth ? right - nav.clientWidth + 9 : null;
  if (target !== null) nav.scrollTo({left: Math.max(0,target), behavior:instant?'instant':'smooth'});
}
/* ---- nav ---- */
document.querySelectorAll('.nav button').forEach(b => b.onclick = () => go(b.dataset.t));
function go(t) {
  const prevPage = (document.querySelector('.page.on') || {id: ''}).id.replace('page-', '');
  if (t === 'adminmap') { window.__hmFrom = prevPage === 'adminhouses' ? 'adminhouses' : 'settings'; const hb = document.getElementById('hmBack'); if (hb) hb.textContent = window.__hmFrom === 'adminhouses' ? '‹ รายชื่อบ้าน' : '‹ ตั้งค่า'; }
  const navT = (t === 'adminhouses' || t === 'adminmap' || t === 'volunteers') ? 'settings' : (t === 'lvmap' || t === 'denguemap') ? 'track' : t === 'form' ? 'map' : t;
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('on', b.dataset.t === navT));
  keepActiveNavVisible(false);
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.id === 'page-' + t));
  $('#main').classList.toggle('compact', t === 'map' || t === 'lvmap' || (t === 'denguemap' && !(USER && USER.role === 'admin')));
  $('#main').classList.toggle('lvslim', t === 'lvmap' || t === 'denguemap' || (USER && USER.role === 'admin' && (t === 'admin' || t === 'areas' || t === 'volunteers' || t === 'adminhouses' || t === 'adminmap' || t === 'checkins' || t === 'track' || t === 'settings')));
  if (map) setTimeout(() => map.invalidateSize(), 50);
  if (t === 'lvmap') { lvOpen(); return; }
  if (t === 'denguemap') { loadDengueMap(); return; }   // r62: ทั้ง อสม. และผู้ดูแลเปิดได้
  if (t === 'track') return;                              // r62: หน้ารวมเมนู "ติดตาม"
  if (USER && USER.role === 'admin') {
    if (t === 'admin' || t === 'areas' || t === 'volunteers') { loadAdminDashboard(); return; }
    if (t === 'settings') return;
    if (t === 'adminhouses') { loadAdminHouseList(); return; }
    if (t === 'adminmap') { loadAdminHouseMap(); return; }
    if (t === 'denguemap') { loadDengueMap(); return; }
    if (t === 'checkins') { loadCheckins(); loadCkWeeks(); return; }
    return;
  }
  if (t === 'admin' || t === 'areas' || t === 'volunteers' || t === 'adminhouses' || t === 'adminmap' || t === 'denguemap' || t === 'checkins' || t === 'settings') return;
  if (t === 'form') setTimeout(() => { initPickMap(); if (pickMap) { pickMap.invalidateSize(); pickSync(true); } locateForHouseForm(false); }, 80);
  if (t === 'stats') loadStats();
  if (t === 'map') {
    initMap();
    loadHouses();
    startMotionDetection(); // เรียกจากการแตะเมนูแผนที่ เพื่อรองรับ iOS permission
    startWatch();
    setTimeout(() => map && map.invalidateSize(), 150);
  }
}

/* ---- 2. stats ---- */
document.querySelectorAll('#seg button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#seg button').forEach(x => x.classList.toggle('on', x === b));
  period = b.dataset.p; loadStats();
});
// สรุปผลสำรวจลูกน้ำต่อบ้านในหน้าสถิติ (ภายใน / ภายนอก)
function lvChip(icon, a) {
  if (!a) return `<span class="lvc none">${icon} ยังไม่สำรวจ</span>`;
  const n = a.n > 1 ? ` · ${a.n} ครั้ง` : '';
  return a.foundCount > 0 || a.foundN > 0
    ? `<span class="lvc bad">${icon} พบ ${a.foundCount}/${a.count} ภาชนะ${n}</span>`
    : `<span class="lvc good">${icon} ไม่พบ (${a.count} ภาชนะ)${n}</span>`;
}
function lvChips(lv) {
  lv = lv || {};
  return `<div class="lvcs">${lvChip('🏠', lv.in)}${lvChip('🌳', lv.out)}</div>`;
}
(function () {
  const st = document.createElement('style');
  st.textContent = `.lvcs{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.lvc{font-size:11px;padding:3px 8px;border-radius:999px;font-weight:600}
.lvc.bad{background:#fee2e2;color:#b91c1c}.lvc.good{background:#dcfce7;color:#15803d}.lvc.none{background:#f3f4f6;color:#81758D;font-weight:500}
.hrow .lvr{font-size:11.5px;font-weight:700}`;
  document.head.appendChild(st);
})();
function renderStats(r) {
  $('#s1').textContent = Number(r.totalHouses) || 0; $('#s2').textContent = Number(r.visited) || 0; $('#s3').textContent = Number(r.totalChecks) || 0;
  $('#s4').textContent = Number(r.lvSurveyed) || 0; $('#s5').textContent = Number(r.lvFoundHouses) || 0; $('#s6').textContent = Number(r.lvFoundContainers) || 0;
  $('#range').textContent = 'ช่วงวันที่ ' + fmtD(r.from) + ' – ' + fmtD(r.to);
  if (!r.items.length) { $('#list').innerHTML = '<div class="empty">ยังไม่มีบ้านในความดูแล<br>ไปที่เมนู "บันทึกบ้าน" เพื่อเพิ่ม</div>'; return; }
  const max = Math.max(1, ...r.items.map(i => i.count));
  $('#list').innerHTML = r.items.map(i => `
    <div class="item" onclick="openHouseDetail('${esc(i.id)}')">
      <div class="badge ${i.count ? '' : 'zero'}">${i.count}<small>ครั้ง</small></div>
      <div class="imain">
        <div class="t"><span class="hn">${esc(i.houseNo)}</span> ${esc(i.owner)}</div>
        <div class="s">${i.members} คน · ${i.last ? 'ล่าสุด ' + fmtShort(i.last) : 'ยังไม่เคยเช็คชื่อ'}</div>
        <div class="bar"><i style="width:${(i.count / max) * 100}%"></i></div>
        ${lvChips(i.lv)}
      </div>
      <div class="chev">›</div>
    </div>`).join('');
}
async function loadStats(force) {
  if (!TOKEN) return;
  const p = period, c = STATS[p];
  if (c) { renderStats(c.data); if (!force) return; }
  else $('#list').innerHTML = loadingBoxHtml('กำลังโหลด…');
  try {
    const loader = force ? callFresh('api_stats', TOKEN, p) : call('api_stats', TOKEN, p);
    const r = await (c ? loader : trackProgress(loader, listTick));
    if (!r || !r.ok) { if (!c) $('#list').innerHTML = '<div class="empty">' + esc(r && r.error ? r.error : 'ไม่สามารถโหลดข้อมูลสถิติได้') + '</div>'; return; }
    STATS[p] = { t: Date.now(), data: r };
    if (p === period) renderStats(r);
  } catch (e) { if (!c) $('#list').innerHTML = '<div class="empty">โหลดไม่สำเร็จ: ' + esc(e.message || e) + '</div>'; }
}

async function openHouseDetail(houseId) {
  showSheet('<div class="dload">กำลังโหลดรายละเอียด… <b id="dlPct">0%</b><div class="loading-percent-track"><div id="dlFill" class="loading-percent-fill"></div></div></div>');
  try {
    const r = await trackProgress(call('api_houseDetails', TOKEN, houseId, period), p => { const e = $('#dlPct'), f = $('#dlFill'); if (e) e.textContent = Math.round(p) + '%'; if(f) f.style.width=Math.round(p)+'%'; });
    if (!r || !r.ok) {
      showSheet(`<div class="dload bad">โหลดรายละเอียดไม่สำเร็จ<br><small>${esc(r && r.error ? r.error : 'ไม่สามารถโหลดข้อมูลได้')}</small></div><button class="btn" onclick="closeModal()">ปิด</button>`);
      return;
    }
    const h = r.house;
    const rows = r.checkins.length ? r.checkins.map((c, i) => `
      <div class="hrow">
        ${checkinImageMarkup(c,'hth')}
        <div class="hmain">
          <b>${fmtDT(c.time)}</b>
          <small>ห่าง ${c.distance} ม. · GPS ±${c.accuracy} ม.</small>
        </div>
        <span class="hno">${r.checkins.length - i}</span>
      </div>`).join('') : '<div class="empty" style="padding:18px 6px">ยังไม่มีประวัติการเช็คชื่อในช่วงเวลานี้</div>';
    const lr = (r.larvae || []).length ? r.larvae.map(l => `
      <div class="hrow">
        ${l.image ? `<a href="${esc(l.imageFull || l.image)}" target="_blank" rel="noopener"><img class="hth" loading="lazy" decoding="async" src="${esc(l.image)}" alt="" onerror="this.parentNode.remove()"></a>` : ''}
        <div class="hmain">
          <b>${l.area === 'ภายใน' ? '🏠 ภายในบ้าน' : '🌳 ภายนอกบ้าน'}</b>
          <small>${fmtDT(l.t)}</small>
          <small>สำรวจ ${l.count} ภาชนะ</small>
        </div>
        <span class="lvr" style="color:${l.found === 'พบ' ? '#dc2626' : '#16a34a'}">${l.found === 'พบ' ? 'พบ ' + l.foundCount + ' ภาชนะ' : 'ไม่พบ'}</span>
      </div>`).join('') : '<div class="empty" style="padding:18px 6px">ยังไม่มีผลสำรวจลูกน้ำในช่วงเวลานี้</div>';
    showSheet(`
      <div class="dh">
        ${h.image ? `<img class="dthumb" src="${esc(h.image)}" alt="" onerror="this.remove()">` : '<div class="dthumb ph">🏠</div>'}
        <div class="dtitle"><b>บ้านเลขที่ ${esc(h.houseNo)}</b><span>${esc(h.owner)}</span></div>
        <button class="dclose" onclick="closeModal()" aria-label="ปิด">✕</button>
      </div>
      <div class="chips">
        <span>👥 ${h.members} คน</span>
        <span>✅ ${r.checkins.length} ครั้ง</span>
        <span>🗓 ${h.createdAt ? fmtD(h.createdAt) : '-'}</span>
        <span>📍 ${Number(h.lat).toFixed(5)}, ${Number(h.lng).toFixed(5)}</span>
      </div>
      <div class="dsec">ประวัติการเช็คชื่อ <small>${esc(r.periodLabel)}</small></div>
      <div class="hlist">${rows}</div>
      <div class="dsec">🦟 ผลสำรวจลูกน้ำ <small>${esc(r.periodLabel)}</small></div>
      <div class="hlist">${lr}</div>
    `);
  } catch (e) {
    showSheet(`<div class="dload bad">เกิดข้อผิดพลาด<br><small>${esc(e.message || e)}</small></div><button class="btn" onclick="closeModal()">ปิด</button>`);
  }
}

/* ---- 3. map ---- */
function initMap() {
  if (map) return;
  if (typeof L === 'undefined') { toast('โหลดแผนที่ไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วรีเฟรช'); return; }
  map = L.map('map', { zoomControl: false, attributionControl: false }).setView([7.47, 100.44], 16);
  const opt = { subdomains: '0123', maxZoom: 21, maxNativeZoom: 20 };
  const sat = L.tileLayer('https://mt{s}.google.com/vt/lyrs=s&hl=th&x={x}&y={y}&z={z}', opt); // ดาวเทียมล้วน (ไม่มีชื่อ)
  const lab = L.tileLayer('https://mt{s}.google.com/vt/lyrs=h&hl=th&x={x}&y={y}&z={z}', Object.assign({ pane: 'overlayPane' }, opt)); // ชื่อสถานที่/ถนน
  const road = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=th&x={x}&y={y}&z={z}', opt); // แผนที่ถนน
  let isSat = true, placeOn = ls.get('plc') !== '0'; sat.addTo(map);
  const applyPlace = () => {
    const btn = $('#mPlace');
    if (btn) btn.classList.toggle('lblon', placeOn);
    if (isSat && placeOn) { if (!map.hasLayer(lab)) lab.addTo(map); } else if (map.hasLayer(lab)) map.removeLayer(lab);
  };
  applyPlace();
  $('#mLayer').onclick = () => {
    isSat = !isSat;
    if (isSat) { map.removeLayer(road); sat.addTo(map); } else { map.removeLayer(sat); road.addTo(map); }
    $('#mLayer').textContent = isSat ? '🛰️' : '🗺️';
    applyPlace();
  };
  $('#mPlace').onclick = () => {
    if (!isSat) { toast('แผนที่ถนนมีชื่อสถานที่ในตัว สลับเป็นดาวเทียมเพื่อปิดชื่อ'); return; }
    placeOn = !placeOn; ls.set('plc', placeOn ? '1' : '0'); applyPlace();
    toast(placeOn ? 'เปิดชื่อสถานที่' : 'ปิดชื่อสถานที่');
  };
  const toolToggle = $('#mTools'), toolItems = $('#mapToolItems');
  if (toolToggle && toolItems) {
    toolToggle.onclick = () => {
      const expanded = toolToggle.getAttribute('aria-expanded') === 'true';
      toolToggle.setAttribute('aria-expanded', String(!expanded));
      toolToggle.setAttribute('aria-label', expanded ? 'แสดงเครื่องมือแผนที่' : 'ซ่อนเครื่องมือแผนที่');
      toolToggle.textContent = expanded ? '☰' : '✕';
      toolItems.hidden = expanded;
    };
  }
  $('#mZin').onclick = () => map.zoomIn();
  $('#mZout').onclick = () => map.zoomOut();
  $('#mLoc').onclick = () => {
    if (me) map.setView([me.lat, me.lng], Math.max(map.getZoom(), 19));
    else { startWatch(); toast('กำลังหาตำแหน่ง…'); }
  };
}
function pinIcon(color, ch) {
  const houseSvg = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7"/><path d="M5 9v12h14V9"/><path d="M9 21v-7h6v7"/></svg>';
  return L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28], html: `<div class="pin" style="background:${color}"><span>${houseSvg}</span></div>` });
}
async function loadHouses(force, quiet) {
  if (!TOKEN) return;
  if (!force && HOUSES.length) { if (map) { drawMarkers(!fitted); fitted = true; } return; }
  try {
    const r = await (force ? (quiet ? callFreshQuiet('api_getHouses', TOKEN) : callFresh('api_getHouses', TOKEN)) : call('api_getHouses', TOKEN));
    if (!r.ok) return;
    HOUSES = r.houses; housesAt = Date.now(); if (map) { drawMarkers(!fitted); if (HOUSES.length) fitted = true; }
  } catch (e) {}
}
/* r42: เช็คชื่อแล้ว หรือมีบันทึกผลสำรวจลูกน้ำวันนี้ → หมุดสีเขียว */
function houseDoneToday(h) { return !!(h.checkedToday || (h.larvae && (h.larvae.in || h.larvae.out))); }
function drawMarkers(fit) {
  Object.values(markers).forEach(m => map.removeLayer(m)); markers = {};
  const pts = [];
  HOUSES.forEach(h => {
    if (!isFinite(h.lat) || !isFinite(h.lng)) return;
    const m = L.marker([h.lat, h.lng], { icon: pinIcon(houseDoneToday(h) ? '#16a34a' : '#f59e0b', '⌂') }).addTo(map);
    m.bindPopup(() => popupHtml(h), { closeButton: true });
    m.on('popupopen', () => updateDistLabels());
    markers[h.id] = m; pts.push([h.lat, h.lng]);
  });
  if (fit && pts.length) { if (me) pts.push([me.lat, me.lng]); map.fitBounds(pts, { padding: [50, 80], maxZoom: 18 }); }
}
function lvLine(h, key, icon, label) {
  const r = h.larvae && h.larvae[key];
  const area = key === 'in' ? 'ภายใน' : 'ภายนอก';
  const sm = 'width:auto;flex:none;margin:0;padding:5px 10px;font-size:12.5px';
  let res, btn = '';
  if (r) {
    res = r.found === 'พบ'
      ? `<b style="color:#dc2626">พบลูกน้ำ ${r.foundCount}/${r.count} ภาชนะ</b>`
      : `<b style="color:#16a34a">ไม่พบลูกน้ำ</b> <span style="color:#81758D">(สำรวจ ${r.count} ภาชนะ)</span>`;
    btn = `<button class="btn ghost" style="${sm}" onclick="openLarvaeArea('${h.id}','${area}')">✏️ แก้ไข</button>`;
  } else {
    res = `<span style="color:#81758D">ยังไม่ได้สำรวจวันนี้</span>`;
    if (h.checkedToday) btn = `<button class="btn" style="${sm}" onclick="openLarvaeArea('${h.id}','${area}')">📝 บันทึก</button>`;
  }
  return `<div class="r" style="display:flex;align-items:center;justify-content:space-between;gap:8px"><div>${icon} ${label}: ${res}</div>${btn}</div>`;
}
function popupHtml(h) {
  return `<div class="pop">
    <button class="btn ghost" style="margin:0 0 8px" onclick="editHouse('${h.id}')">✏️ แก้ไขข้อมูลบ้าน</button>
    <h4>🏠 ${esc(h.owner)}</h4>
    <div class="r">บ้านเลขที่ ${esc(h.houseNo)}${h.moo ? ' · หมู่ที่ ' + esc(h.moo) : ''}</div>
    ${h.village ? `<div class="r">${esc(h.village)}</div>` : ''}
    <div class="r">สมาชิกในบ้านทั้งหมด <b>${h.members}</b> คน</div>
    <div class="r"><a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(h.lat + ',' + h.lng)}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer" aria-label="เปิด Google Maps นำทางไปบ้านเลขที่ ${esc(h.houseNo)}">🧭 นำทางไปบ้านหลังนี้</a></div>
    ${h.image ? `<img src="${esc(h.image)}" alt="" onerror="this.remove()">` : ''}
    <div class="r">ระยะห่าง: <span class="d" data-id="${h.id}" data-lat="${h.lat}" data-lng="${h.lng}">…</span></div>
    ${h.lastCheckin ? `<div class="r" style="color:#81758D">เช็คล่าสุด ${fmtDT(h.lastCheckin)}</div>` : ''}
    <div class="r" style="margin-top:8px;font-weight:600">🦟 ผลสำรวจลูกน้ำวันนี้</div>
    ${lvLine(h, 'in', '🏠', 'ภายในบ้าน')}
    ${lvLine(h, 'out', '🌳', 'ภายนอกบ้าน')}
    ${h.checkedToday
      ? `<button class="btn" disabled style="background:#9ca3af;box-shadow:none">✅ เช็คชื่อวันนี้แล้ว</button>`
      : `<button class="btn" onclick="doCheckin('${h.id}')">✅ เช็คชื่อบ้านหลังนี้</button>`}
  </div>`;
}
/* r42: ล็อกระยะที่ใกล้ที่สุดต่อบ้าน (ใช้ทั้งหน้าแผนที่ หน้าถ่ายรูป และตอนเช็คชื่อ) */
const NEAREST_TTL = 300000; // 5 นาที แล้วเริ่มวัดใหม่
const nearestLock = {};
function trackNearest(id, lat, lng) {
  if (!me) return null;
  const now = Date.now(), d = dist(me.lat, me.lng, lat, lng), rec = nearestLock[id];
  if (!rec || now - rec.t > NEAREST_TTL || d < rec.d) nearestLock[id] = { d: d, lat: me.lat, lng: me.lng, acc: me.acc, t: now };
  return nearestLock[id];
}
function nearestFix(id) {
  const rec = nearestLock[id];
  return rec && Date.now() - rec.t <= NEAREST_TTL ? rec : null;
}
function fmtNearest(rec) {
  const d = rec.d;
  return '🔒 ' + (d >= 1000 ? (d / 1000).toFixed(2) + ' กม.' : d.toFixed(1) + ' ม.') + ' (ใกล้ที่สุด)';
}
function updateDistLabels() {
  document.querySelectorAll('.pop .d').forEach(el => {
    if (!me) { el.textContent = 'รอ GPS…'; return; }
    const rec = trackNearest(el.dataset.id, +el.dataset.lat, +el.dataset.lng);
    el.textContent = fmtNearest(rec);
    el.style.color = rec.d <= MAXD ? '#16a34a' : '#dc2626';
  });
  updateCheckinDist();
}
function updateCheckinDist() {
  const el = document.getElementById('camDist');
  if (!el) return;
  const h = HOUSES.find(x => String(x.id) === String(checkinHouseId));
  if (!h || !me) { el.textContent = 'รอ GPS…'; return; }
  const rec = trackNearest(String(h.id), h.lat, h.lng);
  el.textContent = fmtNearest(rec);
  el.style.color = rec.d <= MAXD ? '#16a34a' : '#dc2626';
}
/* ---- GPS: walking detection + stationary position lock ---- */
const GPS_ERR = e => new Error(e.code === 1 ? 'ไม่ได้อนุญาตให้เข้าถึงตำแหน่ง กรุณาเปิดสิทธิ์ Location' : 'อ่านตำแหน่งไม่สำเร็จ ลองใหม่อีกครั้ง');

// ใช้กับการเฉลี่ยตัวอย่าง GPS สำหรับการเช็คชื่อ
function avgFixes(fixes) {
  const best = Math.min(...fixes.map(f => f.acc));
  const use = fixes.filter(f => f.acc <= Math.max(best * 2, best + 3));
  let sw = 0, la = 0, ln = 0;
  use.forEach(f => {
    const w = 1 / (f.acc * f.acc);
    sw += w; la += f.lat * w; ln += f.lng * w;
  });
  return { lat: la / sw, lng: ln / sw, acc: best, n: use.length };
}

const GPS_MAX_ACCURACY = 30;       // ไม่ใช้ GPS ที่คลาดเคลื่อนเกิน 30 เมตร
const GPS_MOVE_DISTANCE = 5;       // ต้องเคลื่อนจากจุดล็อกอย่างน้อย 5 เมตร
const GPS_MOVE_CONFIRM = 3;         // ต้องได้พิกัดใหม่ต่อเนื่อง 3 ครั้ง
const GPS_STOP_AFTER_MS = 5000;    // ไม่มีสัญญาณการเดิน 5 วินาที ให้กลับไปล็อก
const MOTION_THRESHOLD = 1.15;     // ความเร่ง (m/s²) ที่ใช้บ่งชี้การเคลื่อนไหว
let gpsSamples = [];
let moveCandidates = [];
let lastMotionAt = 0;
let motionActive = false;
let motionListenerStarted = false;
let motionPermissionState = 'unknown';
let motionValues = [];
let motionPrompted = false;

function median(values) {
  const a = values.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function robustGpsFix(samples) {
  if (!samples.length) return null;
  const lat0 = median(samples.map(s => s.lat));
  const lng0 = median(samples.map(s => s.lng));
  const near = samples.filter(s => dist(s.lat, s.lng, lat0, lng0) <= Math.max(12, s.acc));
  return avgFixes(near.length ? near : samples);
}

function updateGpsDisplay() {
  if (!me) return;
  const col = me.acc <= 5 ? '#16a34a' : me.acc <= 10 ? '#d97706' : '#dc2626';
  const state = motionActive ? 'กำลังเคลื่อนที่' : 'ล็อกตำแหน่ง';
  $('#gps').innerHTML = '📡 <b style="color:' + col + '">±' + Math.round(me.acc) + ' ม.</b> · ' + state;
}

function renderMyLocation(first) {
  if (!me || !map) return;
  if (!meMarker) {
    accCircle = L.circle([me.lat, me.lng], {
      radius: me.acc, color: '#6536A8', weight: 1,
      fillColor: '#6536A8', fillOpacity: 0.12, interactive: false
    }).addTo(map);
    meMarker = L.circleMarker([me.lat, me.lng], {
      radius: 8, color: '#fff', weight: 3,
      fillColor: '#6536A8', fillOpacity: 1, interactive: false
    }).addTo(map);
  } else {
    meMarker.setLatLng([me.lat, me.lng]);
    accCircle.setLatLng([me.lat, me.lng]);
    accCircle.setRadius(me.acc);
  }
  if (first && !HOUSES.length) map.setView([me.lat, me.lng], 18);
  updateDistLabels();
}

// เริ่มอ่านเซ็นเซอร์การเคลื่อนไหว เมื่อผู้ใช้กดเข้าเมนูแผนที่
async function startMotionDetection() {
  if (motionListenerStarted) return;

  try {
    if (typeof DeviceMotionEvent === 'undefined') {
      motionPermissionState = 'unsupported';
      return;
    }

    // iOS บางรุ่นต้องขออนุญาตจากการแตะหน้าจอโดยตรง
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
      if (!motionPrompted) {
        motionPrompted = true;
        const permission = await DeviceMotionEvent.requestPermission();
        if (permission !== 'granted') {
          motionPermissionState = 'denied';
          return;
        }
      }
    }

    window.addEventListener('devicemotion', onDeviceMotion, { passive: true });
    motionListenerStarted = true;
    motionPermissionState = 'granted';
  } catch (e) {
    motionPermissionState = 'denied';
    // หากเซ็นเซอร์ใช้ไม่ได้ ระบบยังติดตามด้วย GPS และการยืนยันหลายครั้งได้
  }
}

function onDeviceMotion(event) {
  const a = event.acceleration;
  let magnitude = null;

  if (a && a.x != null && a.y != null && a.z != null) {
    magnitude = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  } else {
    // Fallback สำหรับอุปกรณ์ที่รายงานเฉพาะ accelerationIncludingGravity
    const g = event.accelerationIncludingGravity;
    if (g && g.x != null && g.y != null && g.z != null) {
      const total = Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z);
      magnitude = Math.abs(total - 9.81);
    }
  }

  if (magnitude == null || !isFinite(magnitude)) return;

  const now = Date.now();
  motionValues.push({ value: magnitude, time: now });
  motionValues = motionValues.filter(v => now - v.time <= 1800).slice(-12);

  // ต้องพบแรงสั่น/การเคลื่อนไหวหลายตัวอย่าง ไม่เปิดโหมดเดินจากการกระตุกครั้งเดียว
  const activeCount = motionValues.filter(v => v.value >= MOTION_THRESHOLD).length;
  if (activeCount >= 3) {
    lastMotionAt = now;
    motionActive = true;
    updateGpsDisplay();
  } else if (motionActive && now - lastMotionAt > GPS_STOP_AFTER_MS) {
    motionActive = false;
    moveCandidates = [];
    updateGpsDisplay();
  }
}

function startWatch() {
  if (watchId != null || !navigator.geolocation) {
    if (!navigator.geolocation) $('#gps').textContent = 'ไม่รองรับ GPS';
    return;
  }

  $('#gps').textContent = 'กำลังหาตำแหน่ง…';
  watchId = navigator.geolocation.watchPosition(p => {
    const now = Date.now();
    const raw = {
      lat: p.coords.latitude,
      lng: p.coords.longitude,
      acc: Math.max(p.coords.accuracy || 999, 1),
      t: now
    };

    if (!isFinite(raw.lat) || !isFinite(raw.lng) || raw.acc > GPS_MAX_ACCURACY) {
      if (!me) $('#gps').textContent = 'รอสัญญาณ GPS ที่ชัดขึ้น…';
      return;
    }

    gpsSamples.push(raw);
    gpsSamples = gpsSamples.filter(s => now - s.t <= 10000).slice(-7);
    const candidate = robustGpsFix(gpsSamples);
    if (!candidate) return;

    const first = !me;
    if (first) {
      me = { lat: candidate.lat, lng: candidate.lng, acc: candidate.acc };
      renderMyLocation(true);
      updateGpsDisplay();
      return;
    }

    const offset = dist(me.lat, me.lng, candidate.lat, candidate.lng);

    // ถ้าเซ็นเซอร์ไม่รองรับ/ไม่ได้รับอนุญาต ใช้ GPS อย่างเดียวแบบเข้มงวด:
    // ต้องห่างจากจุดเดิมมากกว่า 8 เมตรและยืนยันซ้ำ 4 ครั้ง
    const canUseMotion = motionPermissionState === 'granted';
    const requiredDistance = canUseMotion ? GPS_MOVE_DISTANCE : 8;
    const requiredSamples = canUseMotion ? GPS_MOVE_CONFIRM : 4;

    // ไม่มีการเดินจริง หรือพิกัดยังอยู่ใกล้จุดเดิม: คงตำแหน่งเดิมไว้
    if (!motionActive || offset < requiredDistance) {
      moveCandidates = [];
      updateGpsDisplay();
      return;
    }

    // เปิดให้ย้ายตำแหน่งเฉพาะเมื่อเซ็นเซอร์ตรวจพบการเดิน และ GPS ยืนยันซ้ำ
    moveCandidates.push(candidate);
    moveCandidates = moveCandidates.slice(-requiredSamples);

    if (moveCandidates.length >= requiredSamples) {
      const confirmed = robustGpsFix(moveCandidates);
      const spread = Math.max(...moveCandidates.map(s =>
        dist(confirmed.lat, confirmed.lng, s.lat, s.lng)
      ));

      if (spread <= Math.max(8, confirmed.acc * 0.8)) {
        const shift = dist(me.lat, me.lng, confirmed.lat, confirmed.lng);
        if (shift >= requiredDistance) {
          me = { lat: confirmed.lat, lng: confirmed.lng, acc: confirmed.acc };
          renderMyLocation(false);
        }
        moveCandidates = [];
      } else {
        // กลุ่มพิกัดไม่สอดคล้องกัน ให้เริ่มยืนยันใหม่
        moveCandidates = [];
      }
    }

    updateGpsDisplay();
  }, err => {
    $('#gps').textContent = err.code === 1 ? 'ไม่ได้รับอนุญาต GPS' : 'GPS ไม่พร้อม';
    watchId = null;
  }, {
    enableHighAccuracy: true,
    maximumAge: 3000,
    timeout: 25000
  });
}
// อ่านตำแหน่งหลายครั้งสูงสุด ~ms มิลลิวินาที แล้วเฉลี่ย (หยุดเร็วถ้าได้ค่าแม่นพอ)
function samplePos(ms, onTick, best) {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('อุปกรณ์ไม่รองรับ GPS'));
    const fixes = [], t0 = Date.now(); let done = false, wid = null, tick = null;
    const stop = () => { done = true; if (wid != null) navigator.geolocation.clearWatch(wid); clearInterval(tick); };
    const finish = () => { if (done) return; stop(); fixes.length ? res(best ? fixes.reduce((a, b) => (b.acc < a.acc ? b : a)) : avgFixes(fixes)) : rej(new Error('อ่านตำแหน่งไม่สำเร็จ ลองใหม่อีกครั้ง')); };
    wid = navigator.geolocation.watchPosition(p => {
      if (done) return;
      fixes.push({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.max(p.coords.accuracy, 1) });
      if (best && fixes[fixes.length - 1].acc <= 15) finish();
      if (fixes.filter(f => f.acc <= 5).length >= 4) finish();
    }, e => { if (done) return; if (fixes.length) finish(); else { stop(); rej(GPS_ERR(e)); } },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    tick = setInterval(() => {
      const el = Date.now() - t0, left = Math.max(0, Math.ceil((ms - el) / 1000));
      if (onTick) onTick(left, fixes.length);
      if ((el >= ms && fixes.length) || el >= (best ? 10000 : 25000)) finish();
    }, best ? 200 : 400);
  });
}

let checkinPhotoData = null;
let checkinHouseId = null;

function stopCheckinCamera() {
  // ใช้ input capture ของมือถือโดยตรง ไม่เปิด MediaStream ค้างไว้
}

function openCheckinCamera(id) {
  checkinHouseId = id;
  checkinPhotoData = null;
  showModal(`
    <h3 style="margin:0 0 8px">ถ่ายรูปก่อนเช็คชื่อ</h3>
    <div class="r" style="margin:0 0 6px;font-weight:600">ระยะห่างจากบ้าน: <span id="camDist">…</span></div>
    <p id="cameraHint">กรุณาถ่ายภาพบ้านหรือจุดที่เข้าเยี่ยม</p>
    <img id="checkinPreview" alt="ภาพถ่ายสำหรับเช็คชื่อ"
      style="display:none;width:100%;max-height:260px;object-fit:cover;border-radius:14px;margin:10px 0">
    <input id="checkinCameraInput" type="file" accept="image/&#42;" capture="environment"
      style="position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0">
    <input id="checkinGalleryInput" type="file" accept="image/&#42;"
      style="position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0">
    <div style="display:flex;gap:8px;margin-top:14px">
      <button type="button" class="btn" style="flex:1;padding:12px 6px;font-size:14px"
        onclick="document.getElementById('checkinCameraInput').click()">📷 ถ่ายภาพ</button>
      <button type="button" class="btn ghost" style="flex:1;padding:12px 6px;font-size:14px"
        onclick="document.getElementById('checkinGalleryInput').click()">🖼️ เลือกรูป</button>
    </div>
    <button type="button" class="btn" id="submitCheckinBtn" style="margin-top:10px"
      disabled onclick="submitCheckinPhoto()">ยืนยันรูปและเช็คชื่อ</button>
    <button type="button" class="btn ghost" style="margin-top:8px;padding:10px"
      onclick="cancelCheckinCamera()">ยกเลิก</button>
  `);
  updateCheckinDist();
  $('#checkinCameraInput').addEventListener('change', handleCheckinFile);
  $('#checkinGalleryInput').addEventListener('change', handleCheckinFile);
}

function handleCheckinFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (!file.type || !file.type.startsWith('image/')) {
    toast('กรุณาเลือกไฟล์รูปภาพ');
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 960, scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      setCheckinPhoto(canvas.toDataURL('image/jpeg', 0.65));
    };
    img.onerror = () => toast('อ่านรูปภาพไม่สำเร็จ กรุณาลองใหม่');
    img.src = reader.result;
  };
  reader.onerror = () => toast('เปิดไฟล์รูปภาพไม่สำเร็จ');
  reader.readAsDataURL(file);
  event.target.value = '';
}

function setCheckinPhoto(dataUrl) {
  checkinPhotoData = dataUrl.split(',')[1];
  const preview = $('#checkinPreview');
  if (preview) { preview.src = dataUrl; preview.style.display = 'block'; }
  const btn = $('#submitCheckinBtn');
  if (btn) btn.disabled = false;
  const hint = $('#cameraHint');
  if (hint) hint.textContent = 'เลือกรูปภาพเรียบร้อยแล้ว สามารถยืนยันเพื่อเช็คชื่อได้';
}

function cancelCheckinCamera() {
  checkinPhotoData = null;
  checkinHouseId = null;
  closeModal();
}

async function submitCheckinPhoto() {
  if (!checkinPhotoData || !checkinHouseId) {
    toast('กรุณาถ่ายภาพหรือเลือกรูปก่อนเช็คชื่อ');
    return;
  }
  await performCheckin(checkinHouseId, checkinPhotoData);
}

async function doCheckin(id) {
  const h = HOUSES.find(x => String(x.id) === String(id));
  if (h && h.checkedToday) { toast('วันนี้เช็คชื่อบ้านหลังนี้แล้ว (เช็คชื่อได้วันละ 1 ครั้ง)'); return; }
  openCheckinCamera(id);
}

// ใช้ตำแหน่ง GPS ที่หน้าแผนที่อ่านค้างไว้แล้ว (ไม่เกิน 4 วินาที) เพื่อตรวจได้ทันที ไม่ต้องรออ่านใหม่
function quickFix() {
  const now = Date.now();
  const rec = gpsSamples.filter(s => now - s.t <= 4000 && s.acc <= 20);
  return rec.length ? rec.reduce((a, b) => (b.acc < a.acc ? b : a)) : null;
}
/* ---- คิวบันทึกเช็คชื่อเบื้องหลัง ---- */
let PQ_MEM = null;
function pqGet() {
  if (PQ_MEM) return PQ_MEM;
  try { PQ_MEM = JSON.parse(ls.get('pq') || '[]'); } catch (e) { PQ_MEM = []; }
  return PQ_MEM;
}
// เก็บคิวไว้ในหน่วยความจำเป็นหลัก (ไม่หายแม้ localStorage เต็ม) แล้วสำรองลงเครื่องเท่าที่ทำได้
function pqSet(a) {
  PQ_MEM = a;
  try { localStorage.setItem('pq', JSON.stringify(a)); }
  catch (e) { try { localStorage.removeItem('pq'); } catch (e2) {} }
}
let pqBusy = false;
// เช็คชื่อเข้าแล้วแต่รูปยังไม่ขึ้น Drive: ลองแนบรูปซ้ำสูงสุด 3 ครั้ง
async function pqRetryPhoto(it) {
  let last = '';
  for (let i = 0; i < 3; i++) {
    try {
      const r = await callServer('api_attachCheckinPhoto', [TOKEN, it.id, it.photo, 'image/jpeg'], true);
      if (r && r.ok && r.photoOk) { toast('บันทึกรูปเช็คชื่อสำเร็จ ✓'); invalidateStats(); return; }
      last = (r && (r.photoWarning || r.error)) || '';
    } catch (e) { last = (e && e.message) || String(e); }
    await new Promise(res => setTimeout(res, 2500));
  }
  toast('เช็คชื่อสำเร็จ แต่บันทึกรูปไม่ได้: ' + last, 15000);
}
async function pqFlush() {
  if (pqBusy || !TOKEN) return;
  pqBusy = true;
  let okAny = false;
  try {
    let q = pqGet();
    while (q.length) {
      const it = q[0];
      try {
        const r = await callServer('api_checkin', [TOKEN, it.id, it.lat, it.lng, it.acc, it.photo, 'image/jpeg'], true);   // r81: ส่งเบื้องหลัง ไม่บังฟอร์มลูกน้ำ
        if (r && r.ok) {
          q.shift(); pqSet(q); okAny = true;
          if (r.photoOk === false) pqRetryPhoto(it);
          else if (r.photoWarning) toast('เช็คชื่อสำเร็จ แต่ ' + r.photoWarning, 12000);
        } else if (r && (r.already || r.tooFar)) {
          q.shift(); pqSet(q);
          if (r.already) okAny = true; else toast('เช็คชื่อไม่สำเร็จ: ' + (r.error || ''));
        } else if (r && r.error && /ถ่ายรูป|พิกัด/.test(r.error)) {
          q.shift(); pqSet(q);
          toast('เช็คชื่อไม่สำเร็จ: ' + r.error, 8000);
        } else {
          // ข้อผิดพลาดจากเซิร์ฟเวอร์: เก็บคิวไว้ ไม่ทิ้งข้อมูล และแจ้งสาเหตุให้เห็นชัด
          showModal('<div class="mic bad">!</div><h3>บันทึกเช็คชื่อไม่สำเร็จ</h3><p>' + esc((r && r.error) || 'ไม่ทราบสาเหตุ') + '</p><p style="font-size:12.5px;color:#81758D">ข้อมูลยังค้างอยู่ในเครื่อง จะลองส่งใหม่เมื่อกดรีเฟรชหรือเปิดแอปอีกครั้ง</p><button class="btn" onclick="closeModal()">ปิด</button>');
          break;
        }
      } catch (e) { toast('ส่งเช็คชื่อไม่สำเร็จ (' + ((e && e.message) || e) + ') จะลองส่งใหม่อัตโนมัติ', 6000); break; }
    }
  } finally { pqBusy = false; }
  if (okAny) { invalidateStats(); loadHouses(true, true); }
}
window.addEventListener('online', () => pqFlush());
setInterval(() => { if (pqGet().length) pqFlush(); }, 20000);
async function performCheckin(id, photoData) {
  const h = HOUSES.find(x => x.id === id);
  if (!h) return;
  showModal('<div class="mic load"><span class="spin">⟳</span></div><h3>กำลังตรวจสอบตำแหน่ง…</h3><p id="smsg">กำลังหาสัญญาณ GPS…</p><p style="font-size:12.5px;color:#81758D">ตรวจสอบตำแหน่งที่ใกล้ที่สุด 1 ครั้ง (ประมาณ 1 วินาที)</p>');
  try {
    const p = nearestFix(String(id)) || quickFix() || await samplePos(1000, (left, n) => {
      const el = $('#smsg');
      if (el) el.textContent = n ? 'กำลังตรวจสอบตำแหน่ง…' : 'กำลังหาสัญญาณ GPS…';
    }, true);
    const d = dist(p.lat, p.lng, h.lat, h.lng);
    if (d > MAXD) return failModal(h, d, p.acc);
    // ตรวจตำแหน่งผ่านแล้ว: แสดงผลทันที แล้วอัปโหลดรูป/บันทึกเบื้องหลัง (มีคิวลองใหม่ถ้าสัญญาณหลุด)
    const time = Date.now();
    const q = pqGet(); q.push({ id: id, lat: p.lat, lng: p.lng, acc: p.acc, photo: photoData, time: time }); pqSet(q);
    pqFlush();
    h.checkedToday = true; h.lastCheckin = time;
    checkinPhotoData = null;
    checkinHouseId = null;
    map.closePopup();
    drawMarkers(false);
    invalidateStats();
    openLarvae({ houseId: id, houseNo: h.houseNo, owner: h.owner, time: time, distance: Math.round(d * 10) / 10 });
  } catch (e) {
    showModal(`<div class="mic bad">!</div><h3>เกิดข้อผิดพลาด</h3><p>${esc(e.message || e)}</p><button class="btn" onclick="closeModal()">ปิด</button>`);
  }
}
function failModal(h, d, acc) {
  showModal(`<div class="mic bad">✕</div><h3>เช็คชื่อไม่ได้</h3>
    <p>คุณอยู่ห่างจากบ้านเลขที่ ${esc(h.houseNo)} <b>${d.toFixed(1)} ม.</b></p>
    <p>ต้องอยู่ภายใน ${MAXD} ม. จึงจะเช็คชื่อได้</p>
    <p style="font-size:12.5px;color:#81758D">ความแม่นยำ GPS ±${Math.round(acc)} ม.</p>
    <button class="btn" onclick="closeModal()">ตกลง</button>`);
}

/* ---- 4. house form ---- */
/* ---- 4.1 เลือกพิกัดบนแผนที่ในฟอร์ม ---- */
const PICK_HINT = 'แตะบนแผนที่หรือลากหมุดเพื่อเลือกพิกัด';
let pickMap = null, pickMarker = null, pickSat = null, pickRoad = null, pickIsSat = false;
let pickMeMarker = null, pickMeAccuracy = null, pickGpsBusy = false;
let pickGpsLocation = null, pickGpsRequest = 0;
function updatePickGpsStatus(message) {
  const el = $('#pickGpsStatus'); if (el) el.textContent = message;
}
function paintHousePhonePosition(lat, lng, accuracy) {
  if (!pickMap) return;
  pickGpsLocation = {lat, lng, accuracy};
  if (!pickMeMarker) {
    pickMeMarker = L.circleMarker([lat, lng], {
      radius: 8, weight: 3, color: '#fff', fillColor: '#1877f2',
      fillOpacity: 1, interactive: false
    }).addTo(pickMap);
  } else pickMeMarker.setLatLng([lat, lng]);
  if (!pickMeAccuracy) {
    pickMeAccuracy = L.circle([lat, lng], {
      radius: accuracy, color: '#1877f2', weight: 1,
      fillColor: '#1877f2', fillOpacity: .08, interactive: false
    }).addTo(pickMap);
  } else { pickMeAccuracy.setLatLng([lat, lng]); pickMeAccuracy.setRadius(accuracy); }
}
function locateForHouseForm(manual) {
  if (!pickMap || !navigator.geolocation || pickGpsBusy) {
    if (!navigator.geolocation) updatePickGpsStatus('มือถือไม่รองรับ GPS หรือยังไม่ได้เปิดสิทธิ์ตำแหน่ง');
    return;
  }
  // เมื่อแก้ไขบ้านเดิม ต้องรักษาพิกัด/ตำแหน่งหมุดของบ้านนั้นไว้
  const isEditingExisting = !!editingId && !!pickLatLng();
  const request = ++pickGpsRequest;
  pickGpsBusy = true;
  const btn = $('#pickLocate'); if (btn) btn.disabled = true;
  updatePickGpsStatus('กำลังหาตำแหน่งมือถือ…');
  navigator.geolocation.getCurrentPosition(pos => {
    if (request !== pickGpsRequest) return;
    pickGpsBusy = false;
    if (btn) btn.disabled = false;
    const lat = pos.coords.latitude, lng = pos.coords.longitude;
    const acc = Math.max(1, Number(pos.coords.accuracy) || 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      updatePickGpsStatus('ไม่สามารถอ่านค่าพิกัดได้ กรุณาลองใหม่'); return;
    }
    paintHousePhonePosition(lat, lng, acc);
    updatePickGpsStatus('📍 พิกัดมือถือ ' + lat.toFixed(6) + ', ' + lng.toFixed(6) + ' (±' + Math.round(acc) + ' ม.) • จุดสีน้ำเงินคือตำแหน่งมือถือ แตะแผนที่เพื่อเลือกพิกัดบ้าน');
    // เข้าหน้าบันทึกบ้านใหม่: เปิดแผนที่ตรงพิกัดมือถือก่อน แม้ GPS เคลื่อนเล็กน้อยก็ไม่ย้ายหมุดบ้าน
    if (!isEditingExisting || manual) pickMap.setView([lat, lng], Math.max(pickMap.getZoom(), 19));
    // ไม่เขียนค่า flat/flng จนกว่าผู้ใช้เลือกจุดบ้านจริง
  }, err => {
    if (request !== pickGpsRequest) return;
    pickGpsBusy = false;
    if (btn) btn.disabled = false;
    const msg = err && err.code === 1 ? 'ยังไม่ได้อนุญาตใช้ตำแหน่ง กรุณาเปิดสิทธิ์ GPS แล้วกดปุ่มอีกครั้ง' :
      err && err.code === 3 ? 'ค้นหาตำแหน่งนานเกินไป กดค้นหาใหม่หรือเลือกบนแผนที่ได้' :
      'อ่านตำแหน่งมือถือไม่ได้ กรุณากดใหม่หรือเลือกบนแผนที่';
    updatePickGpsStatus(msg);
  }, {enableHighAccuracy: true, timeout: 15000, maximumAge: 3000});
}

// สร้างกล่องแผนที่อัตโนมัติ หาก Index.html ยังเป็นเวอร์ชันเก่า
(function ensurePickMapUI() {
  if ($('#pickmap')) return;
  const hint = $('#facc'); if (!hint) return;
  const st = document.createElement('style');
  st.textContent = '.pickwrap{position:relative;margin-top:10px}#pickmap{height:280px;border-radius:16px;overflow:hidden;border:1px solid #E3D9EE;background:#e9e4ef;isolation:isolate}#pickLayer{position:absolute;right:10px;top:10px;z-index:800;width:38px;height:38px;border:0;border-radius:10px;background:#fff;color:#222;font-size:18px;box-shadow:0 2px 8px #0005;cursor:pointer}#pickLocate{position:absolute;right:10px;top:58px;z-index:800;width:38px;height:38px;border:0;border-radius:10px;background:#fff;color:#1877f2;font-size:18px;box-shadow:0 2px 8px #0005;cursor:pointer}';
  document.head.appendChild(st);
  const w = document.createElement('div'); w.className = 'pickwrap';
  w.innerHTML = '<div id="pickmap"></div><button type="button" id="pickLayer" title="สลับดาวเทียม/แผนที่">🗺️</button><button type="button" id="pickLocate" title="ไปที่ตำแหน่งมือถือ">📍</button><div class="hint" id="pickGpsStatus"></div>';
  hint.parentNode.insertBefore(w, hint);
  hint.textContent = PICK_HINT;
})();
function pickLatLng() {
  const la = parseFloat($('#flat').value), ln = parseFloat($('#flng').value);
  return (isFinite(la) && isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) ? [la, ln] : null;
}
function pickStart() {
  if (pickGpsLocation) return [pickGpsLocation.lat, pickGpsLocation.lng];
  if (me && isFinite(me.lat)) return [me.lat, me.lng];
  if (map) { const c = map.getCenter(); return [c.lat, c.lng]; }
  const h = HOUSES.find(x => isFinite(x.lat) && isFinite(x.lng));
  return h ? [Number(h.lat), Number(h.lng)] : [7.47, 100.44];
}
function initPickMap() {
  if (pickMap) return;
  const el = $('#pickmap'); if (!el) return;
  if (typeof L === 'undefined') { toast('โหลดแผนที่ไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วรีเฟรช'); return; }
  const p = pickLatLng();
  pickMap = L.map(el, { attributionControl: false }).setView(p || pickStart(), p ? 19 : 18);
  const opt = { subdomains: '0123', maxZoom: 21, maxNativeZoom: 20 };
  pickRoad = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=th&x={x}&y={y}&z={z}', opt);
  pickSat = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&hl=th&x={x}&y={y}&z={z}', opt); // ดาวเทียม + ชื่อถนน
  pickRoad.addTo(pickMap);
  pickMap.on('click', e => setPick(e.latlng.lat, e.latlng.lng, 'เลือกพิกัดจากแผนที่ ✓'));
  const locateBtn = $('#pickLocate'); if (locateBtn) locateBtn.onclick = () => locateForHouseForm(true);
  $('#pickLayer').onclick = () => {
    pickIsSat = !pickIsSat;
    if (pickIsSat) { pickMap.removeLayer(pickRoad); pickSat.addTo(pickMap); } else { pickMap.removeLayer(pickSat); pickRoad.addTo(pickMap); }
    $('#pickLayer').textContent = pickIsSat ? '🛰️' : '🗺️';
  };
  // พิมพ์พิกัดเอง -> ย้ายหมุดตาม
  ['flat', 'flng'].forEach(id => $('#' + id).addEventListener('change', () => pickSync(true)));
  // แสดงจุดบ้านที่มีอยู่แล้ว (สีเทา) เป็นจุดอ้างอิง
  HOUSES.forEach(x => {
    if (!isFinite(x.lat) || !isFinite(x.lng) || String(x.id) === String(editingId)) return;
    L.circleMarker([Number(x.lat), Number(x.lng)], { radius: 5, color: '#fff', weight: 1.5, fillColor: '#81758D', fillOpacity: .9, interactive: false }).addTo(pickMap);
  });
  pickSync(false);
}
function placePickMarker(lat, lng) {
  if (!pickMarker) {
    pickMarker = L.marker([lat, lng], { draggable: true, icon: pinIcon('#6536A8'), zIndexOffset: 1000 }).addTo(pickMap);
    pickMarker.on('dragend', () => { const q = pickMarker.getLatLng(); setPick(q.lat, q.lng, 'ลากหมุดไปยังตำแหน่งที่เลือก ✓'); });
  } else pickMarker.setLatLng([lat, lng]);
}
function setPick(lat, lng, note) {
  $('#flat').value = lat.toFixed(7); $('#flng').value = lng.toFixed(7);
  placePickMarker(lat, lng);
  if (note) $('#facc').textContent = note;
}
// ซิงก์หมุดบนแผนที่ให้ตรงกับค่าในช่อง lat/lng
function pickSync(center, zoom) {
  if (!pickMap) return;
  const p = pickLatLng();
  if (p) {
    placePickMarker(p[0], p[1]);
    if (center) pickMap.setView(p, zoom || Math.max(pickMap.getZoom(), 18));
  } else if (pickMarker) {
    pickMap.removeLayer(pickMarker); pickMarker = null;
    if (center) pickMap.setView(pickStart(), 18);
  }
}
['cam', 'gal'].forEach(id => $('#' + id).addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => {
    const max = 1024, k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const d = c.toDataURL('image/jpeg', 0.72);
    imgData = d.split(',')[1]; $('#preview').src = d; $('#preview').style.display = 'block'; URL.revokeObjectURL(url);
  };
  img.src = url; e.target.value = '';
}));
let editingId = null;
// เพิ่มช่องหมู่ที่/ชื่อหมู่บ้าน/รหัสบ้าน อัตโนมัติ หาก Index.html ยังเป็นเวอร์ชันเก่า
(function ensureHouseFields() {
  const oldCode = $('#fcode'); if (oldCode) oldCode.closest('.field').remove();
  const fno = $('#fno'); if (!fno || $('#fmoo')) return;
  const anchor = fno.closest('.field');
  const mk = (id, label, attrs, hint) => {
    const d = document.createElement('div'); d.className = 'field';
    d.innerHTML = '<label>' + label + '</label><input id="' + id + '" ' + attrs + '>' + (hint ? '<div class="hint">' + hint + '</div>' : '');
    anchor.parentNode.insertBefore(d, anchor);
  };
  mk('fmoo', 'หมู่ที่', 'inputmode="numeric"');
  mk('fvillage', 'ชื่อหมู่บ้าน', '');
})();
// สร้างแถบแก้ไข/ปุ่มยกเลิกอัตโนมัติ หาก Index.html ยังเป็นเวอร์ชันเก่า
(function ensureEditUI() {
  const form = $('#hform'); if (!form) return;
  if (!$('#editbar')) {
    const d = document.createElement('div'); d.id = 'editbar';
    d.style.cssText = 'display:none;background:#FFF4E0;color:#92400e;border-radius:12px;padding:10px 12px;margin-bottom:14px;font-size:14px';
    d.innerHTML = '✏️ กำลังแก้ไขข้อมูลบ้านเลขที่ <b id="editno"></b>';
    form.insertBefore(d, form.firstChild);
  }
  if (!$('#fcancel')) {
    const b = document.createElement('button'); b.type = 'button'; b.id = 'fcancel'; b.className = 'btn ghost';
    b.style.cssText = 'display:none;margin-top:10px'; b.textContent = 'ยกเลิกการแก้ไข';
    form.appendChild(b);
  }
})();
function setEditMode(h) {
  editingId = h ? h.id : null;
  $('#editbar').style.display = h ? 'block' : 'none';
  $('#fcancel').style.display = h ? 'block' : 'none';
  $('#fbtn').textContent = h ? 'บันทึกการแก้ไข' : 'บันทึกข้อมูลบ้าน';
  if (h) $('#editno').textContent = h.houseNo;
}
function resetHouseForm() {
  $('#hform').reset(); imgData = null; $('#preview').style.display = 'none'; $('#preview').removeAttribute('src');
  $('#facc').textContent = PICK_HINT; pickSync(true);
  setEditMode(null);
}
function editHouse(id) {
  const h = HOUSES.find(x => String(x.id) === String(id));
  if (!h) { toast('ไม่พบข้อมูลบ้าน'); return; }
  if (map) map.closePopup();
  resetHouseForm();
  $('#fmoo').value = h.moo || '';
  $('#fvillage').value = h.village || '';
  $('#fno').value = h.houseNo || '';
  $('#fowner').value = h.owner || '';
  $('#fmem').value = h.members != null ? h.members : '';
  $('#flat').value = isFinite(h.lat) ? h.lat : '';
  $('#flng').value = isFinite(h.lng) ? h.lng : '';
  $('#facc').textContent = 'พิกัดเดิมของบ้าน — แตะแผนที่หรือลากหมุดเพื่อเปลี่ยน';
  if (h.image) { $('#preview').src = h.image; $('#preview').style.display = 'block'; $('#preview').onerror = () => { $('#preview').style.display = 'none'; }; }
  setEditMode(h);
  go('form');
  const pg = $('#page-form'); if (pg) pg.scrollTop = 0;
}
$('#fcancel').onclick = () => { resetHouseForm(); go('map'); };
$('#hform').addEventListener('submit', async e => {
  e.preventDefault();
  const b = $('#fbtn'); b.disabled = true; b.textContent = 'กำลังบันทึก…';
  const editing = !!editingId;
  try {
    const data = {
      moo: $('#fmoo').value.trim(), village: $('#fvillage').value.trim(),
      houseNo: $('#fno').value.trim(), owner: $('#fowner').value.trim(), members: $('#fmem').value,
      lat: $('#flat').value, lng: $('#flng').value, image: imgData, mime: 'image/jpeg'
    };
    const r = editing ? await call('api_updateHouse', TOKEN, editingId, data) : await call('api_saveHouse', TOKEN, data);
    if (!r.ok) toast(r.error);
    else {
      toast(editing ? 'แก้ไขข้อมูลบ้านสำเร็จ ✓' : 'บันทึกข้อมูลบ้านสำเร็จ ✓');
      resetHouseForm();
      fitted = false; invalidateStats(); await loadHouses(true); go('map');
    }
  } catch (err) { toast('บันทึกไม่สำเร็จ: ' + (err.message || err)); }
  b.disabled = false; b.textContent = editingId ? 'บันทึกการแก้ไข' : 'บันทึกข้อมูลบ้าน';
});

/* ---- 5. สำรวจลูกน้ำยุงลาย (แสดงหลังเช็คชื่อสำเร็จ) ---- */
let sheetLock = false, lv = null;
(function () {
  const st = document.createElement('style');
  st.textContent = `.lvbanner{background:#E8F7EE;color:#166534;border-radius:14px;padding:10px 12px;font-size:13px;line-height:1.5}
.lvbanner b{font-size:14px}
.lvh{font-size:16px;font-weight:700;margin:14px 0 6px}
.lvl{font-size:13px;color:#81758D;font-weight:500;margin:10px 0 5px}
.lvseg{display:flex;gap:6px}
.lvseg button{flex:1;border:1.5px solid #DDD3E9;background:#fff;border-radius:12px;padding:10px 0;font-weight:600;color:#81758D;font-size:14px;cursor:pointer}
.lvseg button.on{background:linear-gradient(135deg,#6536A8,#8B55C7);color:#fff;border-color:transparent}
.lvseg button.on.bad{background:#dc2626}.lvseg button.on.good{background:#16a34a}
.lvin{width:100%;border:1.5px solid #DDD3E9;border-radius:12px;padding:11px 12px;font:inherit;font-size:16px;background:#FCFAFE;outline:none}
.lvin:focus{border-color:#8B55C7;background:#fff}
.lvchips{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}
.lvchips span{background:#F5F0FA;color:#4a3a5e;font-size:12px;padding:5px 10px;border-radius:999px;cursor:pointer}
.lvchips span:active{background:#e6dbf3}
.lvprev{width:100%;max-height:200px;object-fit:cover;border-radius:14px;margin-top:8px;display:none}
.lvrow{display:flex;gap:8px;margin-top:6px}
.lvrow .btn{flex:1;padding:11px 6px;font-size:14px;margin-top:0}
.lvsaved{font-size:12.5px;color:#16a34a;margin-top:6px}`;
  document.head.appendChild(st);
})();
(function () {
  const st = document.createElement('style');
  st.textContent = `.lvarea{display:flex;gap:10px;margin-top:4px}
.lvarea button{flex:1;border:2px solid #DDD3E9;background:#fff;border-radius:16px;padding:16px 4px;font-weight:700;color:#6536A8;font-size:16px;cursor:pointer;line-height:1.3}
.lvarea button span{display:block;font-size:26px}
.lvarea button.on{background:linear-gradient(135deg,#6536A8,#8B55C7);color:#fff;border-color:transparent}
.lvform{display:none;margin-top:6px}
.lvform.on{display:block}
.lvfh{font-size:14px;font-weight:700;color:#6536A8;margin:12px 0 0}`;
  document.head.appendChild(st);
})();
(function () {
  const st = document.createElement('style');
  st.textContent = `.lvclosebar{position:sticky;top:0;z-index:30;height:0;display:flex;justify-content:flex-end;overflow:visible}
.lvclose{width:38px;height:38px;margin:-14px -2px 0 0;border:1px solid #e4d9ed;border-radius:50%;background:#f7f2fb;color:#4e267d;font-size:18px;font-weight:700;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 2px 8px #32164a26;padding:0}
.lvclose:active{background:#6536a8;color:#fff}
.lvb2{padding-right:50px!important}
.lvsec{background:#FBF9FE;border:1px solid #E6DDF1;border-radius:16px;padding:6px 12px 14px;margin-top:10px}
.lvsec .lvfh{margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}`;
  document.head.appendChild(st);
})();
function openLarvae(r) {
  lv = { houseId: r.houseId, houseNo: r.houseNo, owner: r.owner, time: r.time, distance: r.distance,
    areas: ['ภายใน', 'ภายนอก'], found: {}, done: {} };
  renderLarvae();
}
function closeLarvae() {
  closeModal();
  try { drawMarkers(false); } catch (e) {}
  loadHouses(true);
}
function renderLarvae() {
  const L = lv;
  const secHtml = (area, i) => {
    const ic = area === 'ภายใน' ? '🏠' : '🌳', nm = area === 'ภายใน' ? 'บริเวณภายในบ้าน' : 'บริเวณภายนอกบ้าน';
    return `
    <div class="lvsec" data-a="${area}">
      <div class="lvfh">${L.areas.length > 1 ? (i + 1) + '. ' : ''}${ic} ${nm}${L.done[area] ? ' <span class="lvsaved">บันทึกแล้ว ✓</span>' : ''}</div>
      <div class="lvl">จำนวนภาชนะทั้งหมดที่สำรวจ</div>
      <input class="lvin" data-f="total" type="number" min="0" inputmode="numeric" placeholder="เช่น 5">
      <div class="lvl">ผลตรวจ</div>
      <div class="lvseg" data-f="found"><button type="button" data-v="พบ">พบลูกน้ำ</button><button type="button" data-v="ไม่พบ">ไม่พบลูกน้ำ</button></div>
      <div data-f="foundBox" style="display:none">
        <div class="lvl">จำนวนภาชนะที่พบลูกน้ำ</div>
        <input class="lvin" data-f="foundCnt" type="number" min="0" inputmode="numeric" placeholder="เช่น 2">
      </div>
    </div>`;
  };
  showSheet(`
    <div class="lvclosebar"><button type="button" class="lvclose" id="lvClose" aria-label="ปิด" title="ปิด">✕</button></div>
    ${L.single
      ? `<div class="lvbanner lvb2">${L.edit ? '✏️ <b>แก้ไขผลสำรวจ</b>' : '📝 <b>บันทึกผลสำรวจ</b>'}<br>${esc(L.owner)} · บ้านเลขที่ ${esc(L.houseNo)}<br>🕒 เช็คชื่อ ${fmtDT(L.time)}</div>`
      : `<div class="lvbanner lvb2">✓ <b>เช็คชื่อสำเร็จ</b><br>${esc(L.owner)} · บ้านเลขที่ ${esc(L.houseNo)}<br>🕒 ${fmtDT(L.time)} · ระยะห่าง ${L.distance} ม.</div>`}
    <div class="lvh">🦟 สำรวจลูกน้ำยุงลาย</div>
    ${L.areas.map(secHtml).join('')}
    <button type="button" class="btn" id="lvSave" style="margin-top:16px">${L.edit ? 'บันทึกการแก้ไข' : 'บันทึกผลสำรวจ'}</button>
  `);
  sheetLock = true;
  $('#lvClose').onclick = () => closeLarvae();
  document.querySelectorAll('.lvsec').forEach(sec => {
    const area = sec.dataset.a;
    sec.querySelectorAll('[data-f="found"] button').forEach(b => b.onclick = () => {
      L.found[area] = b.dataset.v;
      sec.querySelectorAll('[data-f="found"] button').forEach(x => {
        const on = x === b;
        x.classList.toggle('on', on);
        x.classList.toggle('bad', on && b.dataset.v === 'พบ');
        x.classList.toggle('good', on && b.dataset.v === 'ไม่พบ');
      });
      sec.querySelector('[data-f="foundBox"]').style.display = L.found[area] === 'พบ' ? 'block' : 'none';
    });
  });
  if (L.prefill) {
    const pf = L.prefill; L.prefill = null;
    const sec = document.querySelector('.lvsec');
    sec.querySelector('[data-f="total"]').value = pf.count;
    const fb = sec.querySelector('[data-f="found"] button[data-v="' + pf.found + '"]'); if (fb) fb.click();
    if (pf.found === 'พบ') sec.querySelector('[data-f="foundCnt"]').value = pf.foundCount;
  }
  $('#lvSave').onclick = () => saveLarvae();
}
// เปิดฟอร์มบันทึก/แก้ไขผลสำรวจของวันนี้จากป๊อปอัพบนแผนที่ (เลือกบริเวณเดียว)
function openLarvaeArea(id, area) {
  const h = HOUSES.find(x => String(x.id) === String(id)); if (!h) return;
  const rec = h.larvae && h.larvae[area === 'ภายใน' ? 'in' : 'out'];
  if (!rec && !h.checkedToday) { toast('กรุณาเช็คชื่อบ้านหลังนี้ก่อนบันทึกผลสำรวจ'); return; }
  if (map) map.closePopup();
  lv = { houseId: h.id, houseNo: h.houseNo, owner: h.owner, time: h.lastCheckin, distance: 0,
    areas: [area], found: {}, done: {}, single: true, edit: !!rec, prefill: rec || null };
  renderLarvae();
}
async function saveLarvae() {
  const L = lv, rows = [];
  for (const area of L.areas) {
    const sec = document.querySelector('.lvsec[data-a="' + area + '"]');
    const nm = (L.areas.length > 1 ? (area === 'ภายใน' ? 'ภายในบ้าน: ' : 'ภายนอกบ้าน: ') : '');
    const total = sec.querySelector('[data-f="total"]').value.trim();
    if (total === '' || !(Number(total) >= 0)) { toast(nm + 'กรุณากรอกจำนวนภาชนะทั้งหมดที่สำรวจ'); return; }
    if (!L.found[area]) { toast(nm + 'กรุณาเลือกผลตรวจ พบ / ไม่พบ'); return; }
    let fc = 0;
    if (L.found[area] === 'พบ') {
      const v = sec.querySelector('[data-f="foundCnt"]').value.trim();
      if (v === '' || !(Number(v) >= 1)) { toast(nm + 'กรุณากรอกจำนวนภาชนะที่พบลูกน้ำ (อย่างน้อย 1)'); return; }
      fc = Number(v);
      if (fc > Number(total)) { toast(nm + 'จำนวนที่พบต้องไม่เกินจำนวนภาชนะที่สำรวจ'); return; }
    }
    rows.push({ area, total: Number(total), found: L.found[area], fc });
  }
  const btn = $('#lvSave'), label = btn.textContent;
  btn.disabled = true; btn.textContent = 'กำลังบันทึก…';
  try {
    for (const r of rows) {
      if (L.done[r.area]) continue;
      const res = await call(L.edit ? 'api_updateLarvae' : 'api_saveLarvae', TOKEN, L.houseId, {
        area: r.area, found: r.found, count: r.total, foundCount: r.fc, container: '', checkinTime: L.time
      });
      if (!res.ok && !(res.already && !L.edit)) {
        toast((L.areas.length > 1 ? (r.area === 'ภายใน' ? 'ภายในบ้าน: ' : 'ภายนอกบ้าน: ') : '') + (res.error || 'บันทึกไม่สำเร็จ'));
        btn.disabled = false; btn.textContent = label; return;
      }
      L.done[r.area] = 1;
      const hh = HOUSES.find(x => String(x.id) === String(L.houseId));
      if (hh) {
        hh.larvae = hh.larvae || {};
        const k = r.area === 'ภายใน' ? 'in' : 'out', old = hh.larvae[k];
        hh.larvae[k] = { found: r.found, count: r.total, foundCount: r.fc, image: old ? old.image : '' };
      }
    }
    toast(L.edit ? 'แก้ไขผลสำรวจสำเร็จ ✓' : 'บันทึกผลสำรวจสำเร็จ ✓');
    closeModal(); drawMarkers(false); loadHouses(true, true);
  } catch (e) {
    toast('บันทึกไม่สำเร็จ: ' + (e.message || e));
    btn.disabled = false; btn.textContent = label;
  }
}


/* ===== Admin Dashboard / separate volunteer directory ===== */
let AD_DATA=null, AD_PERIOD='', AD_LOADING=null, AD_TAB='tambons', AD_F={unit:'',tambon:'',village:''};
function adminN(v){return Number(v||0).toLocaleString('th-TH');}
function adminPct(v){return v==null?'—':Number(v).toFixed(2)+'%';}
function adminCard(label,value,sub){return `<div class="ad-card"><small>${label}</small><strong>${value}</strong>${sub?`<small>${sub}</small>`:''}</div>`;}
function adminScope(d){return d.allUnits?'สิทธิ์ส่วนกลาง: เห็นข้อมูลทุกหน่วยบริการ':'สิทธิ์หน่วยบริการ '+esc(d.unitCode)+' เท่านั้น';}
const AD_FROM_IDS=['#adFrom','#arFrom','#avFrom'], AD_TO_IDS=['#adTo','#arTo','#avTo'];
let AD_LAST=null;
function adminTodayStr(){try{return new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Bangkok'});}catch(e){return new Date(Date.now()+7*3600000).toISOString().slice(0,10);}}
// ช่วงเริ่มต้น = เดือนปัจจุบัน (วันที่ 1 ถึงวันสุดท้ายของเดือน) ตามเวลาไทย
function adminMonthRange(){const t=adminTodayStr(),y=Number(t.slice(0,4)),m=Number(t.slice(5,7)),last=new Date(Date.UTC(y,m,0)).getUTCDate();return {from:t.slice(0,7)+'-01',to:t.slice(0,7)+'-'+String(last).padStart(2,'0')};}
function adminSyncRange(from,to){AD_LAST={from:from,to:to};AD_FROM_IDS.forEach(id=>{const el=$(id);if(el){el.value=from;el.max=to||'';}});AD_TO_IDS.forEach(id=>{const el=$(id);if(el){el.value=to;el.min=from||'';}});}
function adminResetRange(){const r=adminMonthRange();adminSyncRange(r.from,r.to);}
function adminRange(){const f=AD_FROM_IDS.map(id=>$(id)).find(Boolean),t=AD_TO_IDS.map(id=>$(id)).find(Boolean),d=adminMonthRange();return {from:(f&&f.value)||d.from,to:(t&&t.value)||d.to};}
function adminRangeKey(r){return r.from+'|'+r.to;}
function adminSetHTML(id,html){const el=$(id);if(el)el.innerHTML=html;}
function adminSetText(id,value){const el=$(id);if(el)el.textContent=value;}
function adminHasMarkup(){const ids=['page-admin','adFrom','adTo','adCards','adPies','adFilterPanel','page-areas','arFrom','arTo','arTable','page-volunteers','avFrom','avTo','avTable'];const missing=ids.filter(id=>!document.getElementById(id));if(missing.length){console.error('Admin markup missing element ids:',missing.join(', '));return false;}return true;}
function adminMarkupWarning(){const message='หน้า Dashboard ไม่สมบูรณ์ กรุณาตรวจสอบไฟล์ Index.html และ Appbundle.gs ที่ Deploy อยู่ให้เป็นชุดเดียวกัน';console.error(message);adminSetHTML('#adCards','<div class="ad-note" style="padding:14px;color:#b91c1c">'+message+'</div>');adminSetHTML('#arTable','<div class="ad-note" style="padding:14px;color:#b91c1c">'+message+'</div>');toast(message);}
function adminVKey(v){return v.unit+'|'+v.tambon+'|'+v.moo+'|'+v.village;}
// เลือกแถวสรุปตามตัวกรองที่ละเอียดที่สุด (หมู่บ้าน > ตำบล > หน่วยบริการ > ภาพรวม)
// กลุ่มเหล่านี้แยกบ้านออกจากกัน จึงใช้ค่าสรุปของกลุ่มนั้นได้โดยตรง
function adminScopeRow(d){
  const f=AD_F;let r=null;
  if(f.village)r=(d.villages||[]).find(x=>adminVKey(x)===f.village);
  if(!r&&f.tambon)r=(d.tambons||[]).find(x=>x.unit+'|'+x.tambon===f.tambon);
  if(!r&&f.unit)r=(d.units||[]).find(x=>x.code===f.unit);
  return r||d.summary||{};
}
function adminFilterParts(d){
  const out=[];
  if(AD_F.unit){const u=(d.units||[]).find(x=>x.code===AD_F.unit);out.push('หน่วย '+(u&&u.name&&u.name!==u.code?u.name:AD_F.unit));}
  if(AD_F.tambon){const t=(d.tambons||[]).find(x=>x.unit+'|'+x.tambon===AD_F.tambon);out.push('ต.'+(t?t.tambon:AD_F.tambon.split('|')[1]));}
  if(AD_F.village){const v=(d.villages||[]).find(x=>adminVKey(x)===AD_F.village);out.push(v?('หมู่ '+v.moo+(v.village?' '+v.village:'')):'หมู่บ้าน');}
  return out;
}
function adminFillFilters(){
  const d=AD_DATA,U=$('#adFUnit'),T=$('#adFTambon'),V=$('#adFVillage');if(!d||!U||!T||!V)return;
  // ล้างค่าที่ไม่มีในข้อมูลล่าสุด
  if(AD_F.unit&&!(d.units||[]).some(u=>u.code===AD_F.unit))AD_F.unit='';
  if(AD_F.tambon&&!(d.tambons||[]).some(t=>t.unit+'|'+t.tambon===AD_F.tambon))AD_F.tambon='';
  if(AD_F.village&&!(d.villages||[]).some(v=>adminVKey(v)===AD_F.village))AD_F.village='';
  const opt=(v,t,sel)=>'<option value="'+esc(v)+'"'+(sel?' selected':'')+'>'+esc(t)+'</option>';
  U.innerHTML=opt('','ทุกหน่วยบริการ',!AD_F.unit)+(d.units||[]).map(u=>opt(u.code,u.code+(u.name&&u.name!==u.code?' · '+u.name:''),AD_F.unit===u.code)).join('');
  T.innerHTML=opt('','ทุกตำบล',!AD_F.tambon)+(d.tambons||[]).filter(t=>!AD_F.unit||t.unit===AD_F.unit).map(t=>{const k=t.unit+'|'+t.tambon;return opt(k,t.tambon,AD_F.tambon===k);}).join('');
  V.innerHTML=opt('','ทุกหมู่บ้าน',!AD_F.village)+(d.villages||[]).filter(v=>(!AD_F.unit||v.unit===AD_F.unit)&&(!AD_F.tambon||v.unit+'|'+v.tambon===AD_F.tambon)).map(v=>{const k=adminVKey(v);return opt(k,'หมู่ '+v.moo+(v.village?' '+v.village:''),AD_F.village===k);}).join('');
  const parts=adminFilterParts(d),badge=$('#adFilterBadge');
  if(badge){badge.hidden=!parts.length;badge.textContent=String(parts.length);}
  adminSetText('#adFilterLabel',parts.length?parts.join(' › '):'แสดงข้อมูลทั้งหมดตามสิทธิ์');
}
// แผนภูมิวงกลม 2 ส่วน (a = พบลูกน้ำ สีส้ม, b = ส่วนที่เหลือ สีน้ำเงิน) ขอบขาว 2px คั่นระหว่างส่วน
function adminPie(name,full,valueText,note,a,b){
  const C=70,R=62,tot=a.value+b.value,pt=deg=>{const r=(deg-90)*Math.PI/180;return [(C+R*Math.cos(r)).toFixed(2),(C+R*Math.sin(r)).toFixed(2)];};
  const pct=v=>tot>0?(v/tot*100).toFixed(1)+'%':'—';
  let shapes;
  if(tot<=0)shapes='<circle cx="'+C+'" cy="'+C+'" r="'+R+'" fill="#E7E3EE"><title>ยังไม่มีข้อมูล</title></circle>';
  else if(a.value<=0||b.value<=0){const s=a.value>0?a:b;shapes='<circle cx="'+C+'" cy="'+C+'" r="'+R+'" fill="'+s.color+'"><title>'+esc(s.label)+' '+adminN(s.value)+' (100%)</title></circle>';}
  else{
    const ang=a.value/tot*360,p0=pt(0),p1=pt(ang),big=ang>180?1:0;
    shapes='<path d="M'+C+' '+C+'L'+p0[0]+' '+p0[1]+'A'+R+' '+R+' 0 '+big+' 1 '+p1[0]+' '+p1[1]+'Z" fill="'+a.color+'"><title>'+esc(a.label)+' '+adminN(a.value)+' ('+pct(a.value)+')</title></path>'
      +'<path d="M'+C+' '+C+'L'+p1[0]+' '+p1[1]+'A'+R+' '+R+' 0 '+(1-big)+' 1 '+p0[0]+' '+p0[1]+'Z" fill="'+b.color+'"><title>'+esc(b.label)+' '+adminN(b.value)+' ('+pct(b.value)+')</title></path>';
  }
  const label=name+' '+valueText+': '+a.label+' '+adminN(a.value)+', '+b.label+' '+adminN(b.value);
  const li=s=>'<li><i style="background:'+s.color+'"></i>'+esc(s.label)+'<b>'+adminN(s.value)+' · '+pct(s.value)+'</b></li>';
  return '<div class="ad-pie"><div class="ad-pie-h"><b>'+name+'</b><small>'+full+'</small></div>'
    +'<div class="ad-pie-body"><svg class="ad-pie-svg" viewBox="0 0 140 140" role="img" aria-label="'+esc(label)+'">'+shapes+'</svg>'
    +'<div class="ad-pie-v"><strong>'+valueText+'</strong><small>'+note+'</small></div></div>'
    +'<ul class="ad-pie-l">'+li(a)+li(b)+'</ul></div>';
}
function renderAdmin(){
  const d=AD_DATA;if(!d)return;adminFillFilters();const s=adminScopeRow(d),parts=adminFilterParts(d);
  adminSetText('#adScope',adminScope(d)+(parts.length?' · ขอบเขต: '+parts.join(' › '):''));
  adminSetHTML('#adCards',[adminCard('จำนวน อสม.',adminN(s.volunteers),'คน'),adminCard('บ้านในความดูแล',adminN(s.houses),'หลัง'),adminCard('เยี่ยมบ้าน',adminN(s.visits),'ครั้ง / '+adminN(s.visited)+' หลัง'),
    adminCard('บ้านที่สำรวจลูกน้ำ',adminN(s.surveyed),'หลัง'),adminCard('บ้านที่พบลูกน้ำ',adminN(s.positive),'หลัง'),adminCard('ภาชนะพบลูกน้ำ',adminN(s.positiveContainers),'จาก '+adminN(s.containers)+' ภาชนะ')].join(''));
  const ORANGE='#eb6834',BLUE='#2a78d6',n0=v=>Math.max(0,Number(v)||0);
  adminSetHTML('#adPies',
    adminPie('HI','House Index',adminPct(s.HI),'บ้านพบลูกน้ำ ÷ บ้านสำรวจ ×100',{label:'บ้านพบลูกน้ำ',value:n0(s.positive),color:ORANGE},{label:'บ้านไม่พบ',value:n0(s.surveyed-s.positive),color:BLUE})
    +adminPie('CI','Container Index',adminPct(s.CI),'ภาชนะพบลูกน้ำ ÷ ภาชนะสำรวจ ×100',{label:'ภาชนะพบลูกน้ำ',value:n0(s.positiveContainers),color:ORANGE},{label:'ภาชนะไม่พบ',value:n0(s.containers-s.positiveContainers),color:BLUE})
    +adminPie('BI','Breteau Index',s.BI==null?'—':Number(s.BI).toFixed(2),'ภาชนะพบลูกน้ำ ต่อบ้านสำรวจ 100 หลัง',{label:'ภาชนะพบลูกน้ำ',value:n0(s.positiveContainers),color:ORANGE},{label:'บ้านที่สำรวจ',value:n0(s.surveyed),color:BLUE}));
}
// ลดขนาดตัวอักษรอัตโนมัติเมื่อตัวเลขยาวจนล้นกรอบ
function arFitText(sel){
  document.querySelectorAll(sel).forEach(el=>{
    const box=el.parentElement;let fs=26;el.style.fontSize=fs+'px';
    while(fs>11&&el.scrollWidth>box.clientWidth){fs--;el.style.fontSize=fs+'px';}
  });
}
// ===== ผลงานพื้นที่: HI / CI / BI แบบ Pie chart =====
function arPieShapes(a,b,C,R){
  const tot=a.value+b.value,pt=deg=>{const r=(deg-90)*Math.PI/180;return [(C+R*Math.cos(r)).toFixed(2),(C+R*Math.sin(r)).toFixed(2)];};
  const pct=v=>tot>0?(v/tot*100).toFixed(1)+'%':'—';
  if(tot<=0)return '<circle cx="'+C+'" cy="'+C+'" r="'+R+'" fill="#E7E3EE"><title>ยังไม่มีข้อมูล</title></circle>';
  if(a.value<=0||b.value<=0){const s=a.value>0?a:b;return '<circle cx="'+C+'" cy="'+C+'" r="'+R+'" fill="'+s.color+'"><title>'+esc(s.label)+' '+adminN(s.value)+' (100%)</title></circle>';}
  const ang=a.value/tot*360,p0=pt(0),p1=pt(ang),big=ang>180?1:0;
  return '<path d="M'+C+' '+C+'L'+p0[0]+' '+p0[1]+'A'+R+' '+R+' 0 '+big+' 1 '+p1[0]+' '+p1[1]+'Z" fill="'+a.color+'"><title>'+esc(a.label)+' '+adminN(a.value)+' ('+pct(a.value)+')</title></path>'
    +'<path d="M'+C+' '+C+'L'+p1[0]+' '+p1[1]+'A'+R+' '+R+' 0 '+(1-big)+' 1 '+p0[0]+' '+p0[1]+'Z" fill="'+b.color+'"><title>'+esc(b.label)+' '+adminN(b.value)+' ('+pct(b.value)+')</title></path>';
}
// pie แบบกะทัดรัด สำหรับการ์ดแต่ละพื้นที่
function arMiniPie(name,valueText,a,b){
  const tot=a.value+b.value,pct=v=>tot>0?(v/tot*100).toFixed(1)+'%':'—';
  const label=name+' '+valueText+': '+a.label+' '+adminN(a.value)+', '+b.label+' '+adminN(b.value);
  const li=s=>'<li><i style="background:'+s.color+'"></i><span>'+esc(s.label)+'</span><b>'+adminN(s.value)+'</b></li>';
  return '<div class="ar-pie"><div class="ar-pie-n">'+name+'</div>'
    +'<svg class="ar-pie-svg" viewBox="0 0 100 100" role="img" aria-label="'+esc(label)+'">'+arPieShapes(a,b,50,45)+'</svg>'
    +'<div class="ar-pie-val">'+valueText+'</div>'
    +'<ul class="ar-pie-l">'+li(a)+li(b)+'</ul></div>';
}
function arPieSet(r){
  const ORANGE='#eb6834',BLUE='#2a78d6',n0=v=>Math.max(0,Number(v)||0);
  const pos=n0(r.positive),sv=n0(r.surveyed),pc=n0(r.positiveContainers),ct=n0(r.containers);
  return arMiniPie('HI',adminPct(r.HI),{label:'บ้านพบลูกน้ำ',value:pos,color:ORANGE},{label:'บ้านไม่พบ',value:Math.max(0,sv-pos),color:BLUE})
    +arMiniPie('CI',adminPct(r.CI),{label:'ภาชนะพบลูกน้ำ',value:pc,color:ORANGE},{label:'ภาชนะไม่พบ',value:Math.max(0,ct-pc),color:BLUE})
    +arMiniPie('BI',r.BI==null?'—':Number(r.BI).toFixed(2),{label:'ภาชนะพบลูกน้ำ',value:pc,color:ORANGE},{label:'บ้านที่สำรวจ',value:sv,color:BLUE});
}
/* ===== r78: ผลงานพื้นที่ > รายบ้าน (HI / CI / BI) + ส่งออก Excel ===== */
let AR_HOUSES=null, AR_HOUSES_LOADING=null;
const AR_HOUSE_LIMIT=300;
function arHouseUnitName(r){const u=((AD_DATA&&AD_DATA.units)||[]).find(x=>String(x.code)===String(r.unit));return r.unitName||(u&&u.name)||r.unit||'';}
function arHouseStatus(r){return r.surveyed?(r.positive?'พบลูกน้ำ':'ไม่พบลูกน้ำ'):'ยังไม่สำรวจ';}
function arNum(v,d){return v==null?'—':Number(v).toFixed(d==null?2:d);}
async function arLoadHouses(){
  if(AR_HOUSES&&AR_HOUSES.key===AD_PERIOD)return AR_HOUSES;
  if(AR_HOUSES_LOADING&&AR_HOUSES_LOADING.key===AD_PERIOD)return AR_HOUSES_LOADING.p;
  const key=AD_PERIOD,cur=adminRange(),from=(AD_DATA&&AD_DATA.fromDate)||cur.from,to=(AD_DATA&&AD_DATA.toDate)||cur.to;
  const p=call('api_adminHouseIndex',TOKEN,from,to).then(r=>{
    if(!r||!r.ok)throw new Error(r&&r.error||'โหลดรายงานรายบ้านไม่สำเร็จ');
    AR_HOUSES={key:key,rows:r.houses||[]};return AR_HOUSES;
  }).finally(()=>{if(AR_HOUSES_LOADING&&AR_HOUSES_LOADING.p===p)AR_HOUSES_LOADING=null;});
  AR_HOUSES_LOADING={key:key,p:p};return p;
}
function arQuery(){return ((($('#arSearch')||{}).value)||'').trim().toLocaleLowerCase('th');}
function arHouseFiltered(q){
  const rows=(AR_HOUSES&&AR_HOUSES.key===AD_PERIOD)?AR_HOUSES.rows:[];
  if(!q)return rows;
  return rows.filter(r=>[arHouseUnitName(r),r.unit,r.tambon,r.moo,r.village,r.houseNo,r.owner,r.volunteer,arHouseStatus(r)].join(' ').toLocaleLowerCase('th').includes(q));
}
function renderAreaHouses(){
  if(!AR_HOUSES||AR_HOUSES.key!==AD_PERIOD){
    adminSetHTML('#arTable','<div class="ad-note" style="padding:14px">กำลังโหลดรายงานรายบ้าน…</div>');
    const key=AD_PERIOD;
    arLoadHouses().then(()=>{if(AD_TAB==='houses'&&AD_PERIOD===key)renderAreaHouses();})
      .catch(e=>{if(AD_TAB==='houses')adminSetHTML('#arTable','<div class="ad-note" style="padding:14px;color:#b91c1c">'+esc(e.message||e)+'</div>');});
    return;
  }
  const data=arHouseFiltered(arQuery());
  if(!data.length){adminSetHTML('#arTable','<div class="ad-note" style="padding:14px">ไม่พบข้อมูล</div>');return;}
  const nSur=data.filter(r=>r.surveyed).length,nPos=data.filter(r=>r.positive).length,shown=data.slice(0,AR_HOUSE_LIMIT);
  const cls=r=>!r.surveyed?'ar-none':r.positive?'ar-pos':'ar-neg';
  const tr=(r,i)=>'<tr><td class="n">'+(i+1)+'</td><td>'+esc(arHouseUnitName(r))+'</td><td>'+esc(r.tambon||'-')+'</td><td>'+esc(r.moo||'-')+'</td><td>'+esc(r.village||'')+'</td><td><b>'+esc(r.houseNo||'-')+'</b></td><td>'+esc(r.owner||'')+'</td><td>'+esc(r.volunteer||'')+'</td>'
    +'<td class="n">'+adminN(r.visits)+'</td><td class="n">'+adminN(r.containers)+'</td><td class="n">'+adminN(r.positiveContainers)+'</td>'
    +'<td class="n '+cls(r)+'">'+arNum(r.HI)+'</td><td class="n">'+arNum(r.CI)+'</td><td class="n">'+arNum(r.BI)+'</td><td class="'+cls(r)+'">'+arHouseStatus(r)+'</td></tr>';
  const head=['ที่','หน่วยบริการ','ตำบล','หมู่ที่','หมู่บ้าน','บ้านเลขที่','เจ้าของบ้าน','อสม.','เยี่ยม (ครั้ง)','ภาชนะสำรวจ','ภาชนะพบลูกน้ำ','HI (%)','CI (%)','BI','ผลสำรวจ'];
  const numCols=[0,8,9,10,11,12,13];
  adminSetHTML('#arTable','<div class="ar-hsum">บ้านทั้งหมด <b>'+adminN(data.length)+'</b> หลัง · สำรวจแล้ว <b>'+adminN(nSur)+'</b> · พบลูกน้ำ <b>'+adminN(nPos)+'</b>'
    +(data.length>shown.length?' · แสดง '+adminN(shown.length)+' แถวแรก (ค้นหาเพื่อกรอง หรือกด “ส่งออก Excel” เพื่อดูทั้งหมด)':'')+'</div>'
    +'<div class="ad-tablewrap ar-hwrap"><table class="ad-table"><thead><tr>'+head.map((h,i)=>'<th'+(numCols.indexOf(i)>=0?' class="n"':'')+'>'+h+'</th>').join('')+'</tr></thead><tbody>'+shown.map(tr).join('')+'</tbody></table></div>');
}
function arLoadXlsx(){
  if(window.XLSX)return Promise.resolve(window.XLSX);
  return new Promise((resolve,reject)=>{
    const s=document.createElement('script');
    s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload=()=>window.XLSX?resolve(window.XLSX):reject(new Error('โหลดไลบรารี Excel ไม่สำเร็จ'));
    s.onerror=()=>reject(new Error('โหลดไลบรารี Excel ไม่สำเร็จ'));
    document.head.appendChild(s);
  });
}
function arSheetDefs(q){
  const d=AD_DATA||{},nz=v=>v==null?'':v;
  const match=(r,extra)=>!q||[].concat(extra).join(' ').toLocaleLowerCase('th').includes(q);
  const aggHead=['บ้านดูแล (หลัง)','บ้านที่เยี่ยม (หลัง)','ครั้งเยี่ยม','บ้านที่สำรวจ (หลัง)','บ้านพบลูกน้ำ (หลัง)','ภาชนะที่สำรวจ','ภาชนะพบลูกน้ำ','HI (%)','CI (%)','BI'];
  const aggRow=r=>[r.houses||0,r.visited||0,r.visits||0,r.surveyed||0,r.positive||0,r.containers||0,r.positiveContainers||0,nz(r.HI),nz(r.CI),nz(r.BI)];
  const unitName=code=>{const u=(d.units||[]).find(x=>String(x.code)===String(code));return u?u.name:code;};
  const houses=arHouseFiltered(q).map(r=>[arHouseUnitName(r),r.unit||'',r.tambon||'',r.moo||'',r.village||'',r.houseNo||'',r.owner||'',r.volunteer||'',
    r.visits||0,r.containers||0,r.positiveContainers||0,nz(r.HI),nz(r.CI),nz(r.BI),arHouseStatus(r)]);
  const villages=(d.villages||[]).filter(r=>match(r,[unitName(r.unit),r.unit,r.tambon,r.moo,r.village])).map(r=>[unitName(r.unit),r.tambon||'',r.moo||'',r.village||''].concat(aggRow(r)));
  const tambons=(d.tambons||[]).filter(r=>match(r,[unitName(r.unit),r.unit,r.tambon])).map(r=>[unitName(r.unit),r.tambon||''].concat(aggRow(r)));
  const units=(d.units||[]).filter(r=>match(r,[r.name,r.code])).map(r=>[r.name||'',r.code||''].concat(aggRow(r)));
  return [
    {name:'รายบ้าน',head:['หน่วยบริการ','รหัสหน่วย','ตำบล','หมู่ที่','หมู่บ้าน','บ้านเลขที่','เจ้าของบ้าน','อสม.','เยี่ยม (ครั้ง)','ภาชนะที่สำรวจ','ภาชนะพบลูกน้ำ','HI (%)','CI (%)','BI','ผลสำรวจ'],rows:houses,wch:[24,10,16,7,20,11,22,22,10,12,14,9,9,9,13]},
    {name:'รายหมู่บ้าน',head:['หน่วยบริการ','ตำบล','หมู่ที่','หมู่บ้าน'].concat(aggHead),rows:villages,wch:[24,16,7,20,12,14,10,14,14,12,14,9,9,9]},
    {name:'รายตำบล',head:['หน่วยบริการ','ตำบล'].concat(aggHead),rows:tambons,wch:[24,16,12,14,10,14,14,12,14,9,9,9]},
    {name:'รายหน่วยบริการ',head:['หน่วยบริการ','รหัสหน่วย'].concat(aggHead),rows:units,wch:[28,10,12,14,10,14,14,12,14,9,9,9]}
  ];
}
function arDownloadCsv(sheet,fileBase){
  const safe=v=>{let s=String(v==null?'':v);if(/^[\s]*[=+@\-\t\r]/.test(s)&&isNaN(Number(s)))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const csv='\ufeff'+[sheet.head].concat(sheet.rows).map(r=>r.map(safe).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download=fileBase+'.csv';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},1000);
}
async function arExportExcel(){
  if(!AD_DATA){toast('กรุณารอโหลดข้อมูลก่อนส่งออก');return;}
  const btn=$('#arExport');if(btn){btn.disabled=true;btn.textContent='กำลังเตรียมไฟล์…';}
  try{
    await arLoadHouses();
    const q=arQuery(),sheets=arSheetDefs(q);
    if(!sheets.some(s=>s.rows.length)){toast('ไม่มีข้อมูลให้ส่งออกตามคำค้นหา');return;}
    const r=adminRange(),from=AD_DATA.fromDate||r.from,to=AD_DATA.toDate||r.to,base='ผลงานพื้นที่_HI-CI-BI_'+from+'_'+to;
    const meta=[['รายงาน HI / CI / BI ตามพื้นที่'],['ช่วงวันที่',from+' ถึง '+to],['สิทธิ์ข้อมูล',AD_DATA.allUnits?'ทุกหน่วยบริการ':'หน่วยบริการ '+AD_DATA.unitCode],['คำค้นหา',q||'(ทั้งหมด)'],['ส่งออกเมื่อ',new Date().toLocaleString('th-TH',{timeZone:'Asia/Bangkok'})],[],
      ['HI (House Index)','บ้านที่พบลูกน้ำ ÷ บ้านที่สำรวจ × 100 (รายบ้าน: 100 เมื่อพบลูกน้ำ, 0 เมื่อไม่พบ)'],
      ['CI (Container Index)','ภาชนะที่พบลูกน้ำ ÷ ภาชนะที่สำรวจ × 100'],
      ['BI (Breteau Index)','ภาชนะที่พบลูกน้ำ ÷ บ้านที่สำรวจ × 100 (รายบ้าน: ภาชนะที่พบ × 100)'],
      ['หมายเหตุ','ใช้ผลสำรวจล่าสุดต่อบ้านและบริเวณ ภายในช่วงวันที่ที่เลือก ช่องว่าง = ไม่มีตัวหาร (ยังไม่สำรวจ)']];
    let ok=false;
    try{
      const X=await arLoadXlsx(),wb=X.utils.book_new();
      sheets.forEach(s=>{
        const ws=X.utils.aoa_to_sheet([s.head].concat(s.rows));
        ws['!cols']=s.wch.map(w=>({wch:w}));
        if(s.rows.length)ws['!autofilter']={ref:X.utils.encode_range({s:{r:0,c:0},e:{r:s.rows.length,c:s.head.length-1}})};
        ws['!freeze']={xSplit:0,ySplit:1};
        X.utils.book_append_sheet(wb,ws,s.name);
      });
      const wm=X.utils.aoa_to_sheet(meta);wm['!cols']=[{wch:22},{wch:80}];X.utils.book_append_sheet(wb,wm,'คำอธิบาย');
      X.writeFile(wb,base+'.xlsx');ok=true;
      toast('ส่งออก Excel แล้ว: '+adminN(sheets[0].rows.length)+' บ้าน');
    }catch(err){console.warn('XLSX export failed, fallback to CSV:',err);}
    if(!ok){arDownloadCsv(sheets[0],base+'_รายบ้าน');toast('ส่งออกเป็น CSV (รายบ้าน) — เปิดด้วย Excel ได้');}
  }catch(e){toast(String(e&&e.message||e));}
  finally{if(btn){btn.disabled=false;btn.textContent='ส่งออก Excel';}}
}
function renderAreaPerformance(){
  const d=AD_DATA;if(!d||!$('#arTable'))return;const s=d.summary||{};
  adminSetText('#arScope',adminScope(d));
  adminSetHTML('#arCards',adminCard('บ้านดูแล / บ้านเยี่ยม / บ้านสำรวจ','<span class="ar-fit">'+adminN(s.houses)+' / '+adminN(s.visited)+' / '+adminN(s.surveyed)+'</span>','หลัง').replace('class="ad-card"','class="ad-card ar-sumcard"'));
  arFitText('#arCards .ar-fit');
  document.querySelectorAll('#arTabs button').forEach(b=>b.classList.toggle('on',b.dataset.kind===AD_TAB));
  if(AD_TAB==='houses'){renderAreaHouses();return;}
  const q=((($('#arSearch')||{}).value)||'').toLocaleLowerCase('th');
  const data=(d[AD_TAB]||[]).filter(r=>[r.name,r.unit,r.unitName,r.tambon,r.moo,r.village,r.code].join(' ').toLocaleLowerCase('th').includes(q));
  const card=r=>{
    let title='',sub='';
    if(AD_TAB==='tambons'){title='ตำบล'+esc(r.tambon||'-');sub='หน่วย '+esc(r.unit||'-');}
    if(AD_TAB==='villages'){title='หมู่ '+esc(r.moo||'-')+' '+esc(r.village||'');sub='ตำบล'+esc(r.tambon||'-')+' · หน่วย '+esc(r.unit||'-');}
    if(AD_TAB==='units'){title=esc(r.name||'-');sub='รหัสหน่วย '+esc(r.code||'-');}
    return '<div class="ar-card"><div class="ar-card-h"><b>'+title+'</b><small>'+sub+'</small></div>'
      +'<div class="ar-stats"><span>บ้านดูแล <b>'+adminN(r.houses)+'</b></span><span>บ้านเยี่ยม <b>'+adminN(r.visited)+'</b></span><span>ครั้งเยี่ยม <b>'+adminN(r.visits)+'</b></span><span>บ้านสำรวจ <b>'+adminN(r.surveyed)+'</b></span><span>บ้านพบลูกน้ำ <b>'+adminN(r.positive)+'</b></span></div>'
      +'<div class="ar-pies">'+arPieSet(r)+'</div></div>';
  };
  adminSetHTML('#arTable',data.length?'<div class="ar-list">'+data.map(card).join('')+'</div>':'<div class="ad-note" style="padding:14px">ไม่พบข้อมูล</div>');
}
let AV_INCOMPLETE_ONLY = false;
function avMissingReasons(r){
  const problems = [];
  if(!String(r.name||'').trim()) problems.push('ไม่มีชื่อ อสม.');
  if(!String(r.unit||'').trim()) problems.push('ไม่มีรหัสหน่วยบริการ');
  if(!String(r.unitName||'').trim()) problems.push('ไม่มีชื่อหน่วยบริการ');
  if(!String(r.tambon||'').trim()) problems.push('ไม่มีตำบล');
  if(!String(r.amphoe||'').trim()) problems.push('ไม่มีอำเภอ');
  if(r.ambiguous) problems.push('ชื่อซ้ำหรือไม่สามารถระบุผู้รับผิดชอบบ้านได้แน่ชัด');
  else if(!(r.houseList||[]).length) problems.push('ยังไม่พบบ้านที่ดูแล');
  else if((r.houseList||[]).some(h=>!String(h.moo||'').trim())) problems.push('บ้านที่ดูแลไม่มีหมู่ที่');
  return problems;
}
/* r83: ตัวกรองตำบล / หมู่ที่ (หน้ารายชื่อบ้าน + หน้ารายชื่อ อสม.) */
function areaFill(sel,items,allLabel){
  if(!sel)return '';
  const old=sel.value,sig=items.map(x=>x[0]+':'+x[1]).join('|');
  if(sel.dataset.sig!==sig){
    sel.innerHTML='<option value="">'+esc(allLabel)+'</option>'+items.map(x=>'<option value="'+esc(x[0])+'">'+esc(x[1])+'</option>').join('');
    sel.dataset.sig=sig;
  }
  sel.value=items.some(x=>x[0]===old)?old:'';
  return sel.value;
}
function areaTambonName(t){return String(t==null?'':t).trim()||'ไม่ระบุตำบล';}
function areaMooName(m){return String(m==null?'':m).trim().replace(/^'/,'')||'-';}
function areaSortMoo(a,b){return (parseInt(a,10)||1e6)-(parseInt(b,10)||1e6)||String(a).localeCompare(String(b),'th',{numeric:true});}
function areaTambonItems(rows){return [...new Set(rows.map(r=>areaTambonName(r.tambon)))].sort((a,b)=>a.localeCompare(b,'th')).map(t=>[t,t]);}
function areaMooItems(mooLists){const s=new Set();mooLists.forEach(l=>l.forEach(m=>s.add(areaMooName(m))));return [...s].sort(areaSortMoo).map(m=>[m,'หมู่ '+m]);}
function avFillArea(all){
  const unit=(($('#avUnit')||{}).value)||'';
  const inUnit=all.filter(r=>!unit||String(r.unit||'')===unit);
  const tb=areaFill($('#avTambon'),areaTambonItems(inUnit),'ทุกตำบล');
  const inTb=inUnit.filter(r=>!tb||areaTambonName(r.tambon)===tb);
  areaFill($('#avMoo'),areaMooItems(inTb.filter(r=>!r.ambiguous).map(r=>(r.houseList||[]).map(h=>h.moo))),'ทุกหมู่ที่');
}
function ahFillArea(){
  const all=(AH_DATA&&AH_DATA.houses)||[],unit=(($('#ahUnit')||{}).value)||'';
  const inUnit=all.filter(h=>!unit||h.unit===unit);
  const tb=areaFill($('#ahTambon'),areaTambonItems(inUnit),'ทุกตำบล');
  const inTb=inUnit.filter(h=>!tb||areaTambonName(h.tambon)===tb);
  areaFill($('#ahMoo'),areaMooItems([inTb.map(h=>h.moo)]),'ทุกหมู่ที่');
}
function avFilteredRows(){
  const all=(AD_DATA&&AD_DATA.volunteers)||[];
  const q=((($('#avSearch')||{}).value)||'').trim().toLocaleLowerCase('th');
  const unit=(($('#avUnit')||{}).value)||'';
  const status=(($('#avStatus')||{}).value)||'';
  const tambon=(($('#avTambon')||{}).value)||'', moo=(($('#avMoo')||{}).value)||'';
  return all.filter(r=> (!unit || String(r.unit||'')===unit) &&
    (!tambon || areaTambonName(r.tambon)===tambon) &&
    (!moo || (!r.ambiguous && (r.houseList||[]).some(h=>areaMooName(h.moo)===moo))) &&
    (!status || (status==='incomplete')===(avMissingReasons(r).length>0)) &&
    (!AV_INCOMPLETE_ONLY||avMissingReasons(r).length>0) &&
    [r.username,r.name,r.unit,r.unitName,r.tambon,r.amphoe,...(r.houseList||[]).map(h=>String(h.moo||'')+' '+String(h.houseNo||'')),...avMissingReasons(r)]
      .join(' ').toLocaleLowerCase('th').includes(q));
}
function avExportExcel(){
  if(!AD_DATA){toast('กรุณาโหลดรายชื่อ อสม. ก่อนส่งออก');return;}
  const rows=avFilteredRows();
  if(!rows.length){toast('ไม่มีข้อมูลให้ส่งออกตามตัวกรอง');return;}
  // CSV UTF-8 BOM: Excel เปิดได้, ไม่พึ่ง CDN หรือปลั๊กอิน, เก็บเลขศูนย์นำหน้ารหัสหน่วยบริการ
  const safe=v=>{let s=String(v==null?'':v);if(/^[\s]*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const headers=['รหัสหน่วยบริการ','หน่วยบริการ','ชื่อ อสม.','ตำบล','อำเภอ','หมู่ที่','บ้านเลขที่ที่ดูแล','จำนวนบ้านที่ดูแล','สถานะข้อมูล','ข้อมูลที่ต้องแก้ไข'];
  const data=rows.map(r=>{
    const h=r.houseList||[], missing=avMissingReasons(r);
    const moos=r.ambiguous?'':[...new Set(h.map(x=>String(x.moo||'-')))].join(', ');
    const nums=r.ambiguous?'':h.map(x=>'หมู่ '+String(x.moo||'-')+' บ้าน '+String(x.houseNo||'')).join(' | ');
    return [r.unit||'',r.unitName||'',r.name||'',r.tambon||'',r.amphoe||'',moos,nums,h.length,missing.length?'ข้อมูลไม่ครบ':'ครบ',missing.join('; ')];
  });
  const csv='\ufeff'+[headers,...data].map(row=>row.map(safe).join(',')).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  const day=new Date().toISOString().slice(0,10);
  a.href=url;a.download='รายชื่ออสม_'+(AV_INCOMPLETE_ONLY?'ข้อมูลไม่ครบ_':'')+day+'.csv';
  document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},1000);
  toast('ส่งออก '+rows.length+' รายชื่อ (เปิดด้วย Excel ได้)');
}
function renderVolunteerDirectory(){
  const d=AD_DATA;if(!d||!$('#avTable'))return;
  const all=d.volunteers||[], nMissing=all.filter(r=>avMissingReasons(r).length>0).length;
  const unitSel=$('#avUnit');
  if(unitSel){
    const units=[...new Map(all.filter(r=>String(r.unit||'').trim()).map(r=>[String(r.unit),String(r.unitName||r.unit)])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'th'));
    const oldVal=unitSel.value;
    const signature=units.map(x=>x.join(':')).join('|');
    if(unitSel.dataset.optionsSignature!==signature){
      unitSel.innerHTML='<option value="">ทุกหน่วยบริการ</option>'+units.map(([code,name])=>'<option value="'+esc(code)+'">'+esc(name)+' ('+esc(code)+')</option>').join('');
      unitSel.dataset.optionsSignature=signature;
      if(units.some(x=>x[0]===oldVal)) unitSel.value=oldVal;
    }
  }
  avFillArea(all);
  const data=avFilteredRows();
  adminSetText('#avScope',adminScope(d));
  adminSetHTML('#avCards',[adminCard('อสม. จากฐานข้อมูล',adminN(all.length),'คน'),adminCard('ข้อมูลไม่ครบ',adminN(nMissing),'คน'),adminCard('บ้านในความดูแล',adminN((d.summary||{}).houses),'หลัง'),adminCard('เยี่ยมบ้าน',adminN((d.summary||{}).visits),'ครั้ง')].join(''));
  const button=$('#avIncomplete');if(button){button.setAttribute('aria-pressed',String(AV_INCOMPLETE_ONLY));button.classList.toggle('on',AV_INCOMPLETE_ONLY);}
  adminSetText('#avIncompleteCount','('+nMissing+')');
  adminSetText('#avFilterNote','แสดง '+data.length+' จาก '+all.length+' รายชื่อ'+(AV_INCOMPLETE_ONLY?' · เฉพาะข้อมูลไม่ครบ (กดปุ่มซ้ำเพื่อแสดงทั้งหมด)':''));
  const tr=(r,i)=>{
    const houses=r.houseList||[], missing=avMissingReasons(r);
    const moo=r.ambiguous?'ชื่อซ้ำ โปรดตรวจสอบ':houses.length?[...new Set(houses.map(h=>h.moo||'-'))].map(esc).join(', '):'—';
    const countText=r.ambiguous?'ต้องตรวจสอบ':adminN(houses.length)+' หลัง';
    const countClass=r.ambiguous?'av-count-warning':houses.length?'av-count-ok':'av-count-empty';
    const viewName=r.username?`<button type="button" class="ad-link" data-user="${esc(r.username)}">${esc(r.name)}</button>`:`<strong>${esc(r.name||'ไม่ระบุชื่อ')}</strong>`;
    const issue=missing.length?'<div class="av-issue">ข้อมูลไม่ครบ: '+esc(missing.join(', '))+'</div>':'';
    const tone=r.ambiguous?'warning':missing.length?'incomplete':'complete';
    const countCell=(r.ambiguous||!houses.length)
      ? `<span class="av-count ${countClass}">${countText}</span>`
      : `<button type="button" class="av-count av-count-btn ${countClass} av-houses" data-row="${i}" title="กดเพื่อดูรายละเอียด/แก้ไขบ้านที่ดูแล" aria-label="ดูบ้านที่ ${esc(r.name)} ดูแล ${houses.length} หลัง">${countText} <span aria-hidden="true">›</span></button>`;
    return `<tr class="av-record av-${tone}">
      <td data-label="หน่วยบริการ"><span class="av-unit">${esc(r.unitName||r.unit||'-')}</span><small class="av-code">${esc(r.unit||'-')}</small></td>
      <td data-label="ชื่อ อสม."><div class="av-person"><div class="av-person-info"><div class="av-person-name">${viewName}</div></div></div></td>
      <td data-label="สถานะ" class="av-status-cell"><span class="av-status ${missing.length?'av-status-warn':'av-status-ok'}">${missing.length?'ข้อมูลไม่ครบ':'ข้อมูลครบ'}</span>${issue}</td>
      <td data-label="ตำบล">${esc(r.tambon||'-')}</td>
      <td data-label="หมู่ที่">${moo}</td>
      <td data-label="บ้านเลขที่ที่ดูแล">${countCell}</td>
      <td data-label="จัดการ" class="av-actions"><button type="button" class="av-action av-edit" data-row="${i}">✎ แก้ไข</button><button type="button" class="av-action av-action-delete av-delete" data-row="${i}">ลบ</button></td>
    </tr>`;
  };
  adminSetHTML('#avTable',`<table class="ad-table av-directory-table"><thead><tr><th>หน่วยบริการ</th><th>ชื่อ อสม.</th><th>สถานะ</th><th>ตำบล</th><th>หมู่ที่</th><th>จำนวนบ้านที่ดูแล</th><th>จัดการ</th></tr></thead><tbody>${data.length?data.map(tr).join(''):'<tr><td colspan="7">ไม่พบรายชื่อ อสม. ตามเงื่อนไข</td></tr>'}</tbody></table>`);
  $('#avTable').querySelectorAll('button[data-user]').forEach(b=>b.addEventListener('click',()=>openAdminHistory(b.dataset.user)));
  $('#avTable').querySelectorAll('.av-edit').forEach(b=>b.addEventListener('click',()=>editOsmRecord(data[Number(b.dataset.row)])));
  $('#avTable').querySelectorAll('.av-delete').forEach(b=>b.addEventListener('click',()=>deleteOsmRecord(data[Number(b.dataset.row)])));
  $('#avTable').querySelectorAll('.av-houses').forEach(b=>b.addEventListener('click',()=>openVolunteerHouses(data[Number(b.dataset.row)])));
}

/* r77: กดจำนวนบ้านที่ดูแล → เลือกบ้านเลขที่ → ดูรายละเอียด / แก้ไข / ลบ */
(function(){
  if(document.getElementById('avStyleR77'))return;
  const s=document.createElement('style');s.id='avStyleR77';
  s.textContent=`
#page-volunteers .av-directory-table{min-width:980px}
#page-volunteers .av-person{gap:0}
#page-volunteers .av-status-cell{min-width:150px;max-width:240px;white-space:normal!important}
#page-volunteers .av-status-cell .av-status{margin-top:0}
#page-volunteers .av-status-cell .av-issue{margin-top:6px;color:#b91c1c;font-size:12px;line-height:1.45}
#page-volunteers .av-count-btn{border:0;cursor:pointer;font-family:inherit;gap:6px;transition:filter .15s,transform .1s}
#page-volunteers .av-count-btn:hover{filter:brightness(.95)}
#page-volunteers .av-count-btn:active{transform:scale(.97)}
#page-volunteers .av-count-btn:focus-visible{outline:3px solid #e49a31;outline-offset:2px}
.avh{text-align:left;color:#30213f}
.avh-head{display:flex;align-items:flex-start;gap:10px;margin-bottom:10px}
.avh-head .avh-t{flex:1;min-width:0}
.avh-head .avh-t b{display:block;font-size:17px;line-height:1.3;font-family:'Prompt','Noto Sans Thai',sans-serif}
.avh-head .avh-t small{display:block;color:#81758d;font-size:12.5px;margin-top:2px;overflow-wrap:anywhere}
.avh-back{border:1px solid #e0d9ec;background:#fff;color:#6536a8;border-radius:11px;padding:7px 12px;font:inherit;font-weight:700;cursor:pointer;flex:none}
.avh-search{width:100%;box-sizing:border-box;height:44px;border:1.5px solid #e7dff2;border-radius:12px;padding:0 12px;font:inherit;font-size:15px;background:#fff;margin-bottom:8px}
.avh-search:focus{outline:0;border-color:#8b55c7;box-shadow:0 0 0 4px #8b55c730}
.avh-note{font-size:12.5px;color:#81758d;margin:2px 2px 8px}
.avh-list{border:1px solid #e8e1ed;border-radius:14px;overflow-y:auto;max-height:min(52vh,430px);-webkit-overflow-scrolling:touch;background:#fff}
.avh-group{position:sticky;top:0;z-index:1;background:#f2edfa;color:#4b306c;font-weight:700;font-size:12.5px;padding:6px 12px}
.avh-row{display:flex;align-items:center;gap:10px;width:100%;border:0;border-bottom:1px solid #f0eaf6;background:#fff;text-align:left;padding:12px;font:inherit;color:inherit;cursor:pointer;min-height:48px}
.avh-row:last-child{border-bottom:0}
.avh-row:hover,.avh-row:focus-visible{background:#f6f1fb;outline:0}
.avh-no{flex:none;min-width:64px;font-weight:800;font-size:16px;color:#6536a8;font-family:'Prompt','Noto Sans Thai',sans-serif}
.avh-meta{flex:1;min-width:0;font-size:13px;color:#5e5070;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.avh-go{flex:none;color:#bda9d8;font-size:22px;line-height:1}
.avh-empty{padding:26px 12px;text-align:center;color:#81758d;font-size:14px}
.avh-dl{display:grid;grid-template-columns:120px 1fr;gap:0;border:1px solid #e8e1ed;border-radius:14px;overflow:hidden;background:#fff}
.avh-dl dt,.avh-dl dd{margin:0;padding:10px 12px;border-bottom:1px solid #f0eaf6;font-size:14px;overflow-wrap:anywhere}
.avh-dl dt{color:#81758d;background:#faf7fd}
.avh-dl dt:nth-last-of-type(1),.avh-dl dd:nth-last-of-type(1){border-bottom:0}
.avh-dl a{color:#207fa2;font-weight:700}
.avh-actions{display:flex;gap:8px;margin-top:12px}
.avh-actions button{flex:1;height:46px;border:0;border-radius:12px;font:inherit;font-weight:700;cursor:pointer}
.avh-actions .avh-edit{background:#078fa8;color:#fff}
.avh-actions .avh-del{background:#fff1f0;color:#b91c1c;border:1px solid #f4caca}
@media(max-width:520px){.avh-dl{grid-template-columns:104px 1fr}}`;
  document.head.appendChild(s);
})();
function avNameKey(s){return String(s==null?'':s).normalize('NFC').replace(/\s+/g,'').trim().toLocaleLowerCase('th');}
// บ้านของ อสม. คนนี้ — จับคู่ด้วยรหัสหน่วยบริการ + ชื่อ เช่นเดียวกับที่เซิร์ฟเวอร์ใช้นับจำนวนบ้าน
function avHousesOf(r){
  if(!AH_DATA||!r||r.ambiguous)return [];
  const k=avNameKey(r.name),u=String(r.unit||'');
  return (AH_DATA.houses||[]).filter(h=>String(h.unit||'')===u&&avNameKey(h.volunteer)===k)
    .sort((a,b)=>(parseInt(a.moo,10)||999)-(parseInt(b.moo,10)||999)||String(a.houseNo||'').localeCompare(String(b.houseNo||''),'th',{numeric:true}));
}
async function openVolunteerHouses(r){
  if(!r||!USER||USER.role!=='admin')return;
  disposeAdminHousePicker();
  showSheet('<div class="dload">กำลังโหลดรายการบ้าน…</div>');
  try{if(!AH_DATA)await loadAdminHouseList(false);}catch(e){}
  if(!AH_DATA){showSheet('<div class="dload bad">โหลดรายการบ้านไม่สำเร็จ<br><button type="button" class="btn ghost" onclick="closeModal()">ปิด</button></div>');return;}
  avShowHouses(r,{});
}
// หลังแก้ไข/ลบบ้าน: รีเฟรชจำนวนบ้านในตารางเบื้องหลัง แล้วกลับมาที่หน้าต่างบ้านของ อสม. คนเดิม
function avAfterHouseChange(r,id,changed){
  if(changed){AD_DATA=null;loadAdminDashboard(true);}
  avShowHouses(r,{selected:id});
}
function avShowHouses(r,opt){
  opt=opt||{};disposeAdminHousePicker();
  const houses=avHousesOf(r),who=esc(r.name||''),unit=esc(r.unitName||r.unit||'-');
  const sel=opt.selected?houses.find(h=>String(h.id)===String(opt.selected)):null;
  const head=(title,sub,back)=>`<div class="avh-head">${back?'<button type="button" class="avh-back" id="avhBack">‹ กลับ</button>':''}<div class="avh-t"><b>${title}</b><small>${sub}</small></div><button type="button" class="dclose" id="avhClose" aria-label="ปิด">✕</button></div>`;
  if(sel){
    const h=sel,has=h.lat!==''&&h.lat!=null&&h.lng!==''&&h.lng!=null;
    const coord=has?`<a href="https://www.google.com/maps?q=${encodeURIComponent(h.lat+','+h.lng)}" target="_blank" rel="noopener">${esc(h.lat)}, ${esc(h.lng)} · เปิดแผนที่</a>`:'ยังไม่มีพิกัด';
    const rows=[['หมู่ที่',esc(h.moo||'-')],['บ้านเลขที่',`<b>${esc(h.houseNo||'-')}</b>`],['ชื่อหมู่บ้าน',esc(h.village||'-')],['เจ้าของบ้าน',esc(h.owner||'-')],['สมาชิกในบ้าน',esc(h.members!=null?h.members:0)+' คน'],['พิกัด',coord],['ตำบล',esc(h.tambon||'-')],['รหัสบ้าน',esc(h.id||'-')]];
    showSheet(`<div class="avh">${head('บ้านเลขที่ '+esc(h.houseNo||'-'),'อสม. '+who+' · '+unit,true)}
      <dl class="avh-dl">${rows.map(x=>`<dt>${x[0]}</dt><dd>${x[1]}</dd>`).join('')}</dl>
      <div class="avh-actions"><button type="button" class="avh-edit" id="avhEdit">✏️ แก้ไขบ้านนี้</button><button type="button" class="avh-del" id="avhDel">🗑️ ลบ</button></div></div>`);
    $('#avhBack').addEventListener('click',()=>avShowHouses(r,{q:opt.q}));
    $('#avhClose').addEventListener('click',closeModal);
    $('#avhEdit').addEventListener('click',()=>ahEditHouse(h,changed=>avAfterHouseChange(r,h.id,changed)));
    $('#avhDel').addEventListener('click',()=>ahDeleteHouse(h,changed=>{if(changed)avAfterHouseChange(r,null,true);else avAfterHouseChange(r,h.id,false);}));
    return;
  }
  showSheet(`<div class="avh">${head('บ้านที่ดูแล · '+houses.length+' หลัง','อสม. '+who+' · '+unit,false)}
    <input id="avhSearch" class="avh-search" type="search" placeholder="ค้นหาบ้านเลขที่ / หมู่ที่ / เจ้าของบ้าน" autocomplete="off" value="${esc(opt.q||'')}">
    <div class="avh-note">แตะบ้านเลขที่เพื่อดูรายละเอียดและแก้ไข</div>
    <div class="avh-list" id="avhList"></div></div>`);
  $('#avhClose').addEventListener('click',closeModal);
  const paint=()=>{
    const q=String(($('#avhSearch')||{}).value||'').trim().toLocaleLowerCase('th');
    const vis=houses.filter(h=>!q||[h.moo,h.houseNo,h.owner,h.village,h.id].join(' ').toLocaleLowerCase('th').includes(q));
    let last=null,html='';
    vis.forEach(h=>{
      const moo=String(h.moo||'').trim()||'-';
      if(moo!==last){html+=`<div class="avh-group">${moo==='-'?'ไม่ระบุหมู่ที่':'หมู่ที่ '+esc(moo)}</div>`;last=moo;}
      html+=`<button type="button" class="avh-row" data-id="${esc(h.id)}"><span class="avh-no">${esc(h.houseNo||'-')}</span><span class="avh-meta">${esc(h.owner||'-')}${h.village?' · '+esc(h.village):''}</span><span class="avh-go" aria-hidden="true">›</span></button>`;
    });
    const list=$('#avhList');
    list.innerHTML=html||`<div class="avh-empty">${houses.length?'ไม่พบบ้านตามคำค้น':'ไม่พบบ้านที่ดูแลในรายชื่อบ้าน'}</div>`;
    list.querySelectorAll('.avh-row').forEach(b=>b.addEventListener('click',()=>avShowHouses(r,{selected:b.dataset.id,q:($('#avhSearch')||{}).value||''})));
  };
  $('#avhSearch').addEventListener('input',paint);paint();
}

/* r30: สร้างทะเบียน อสม. จากฟอร์มผู้ดูแล */
function addVolunteerRecord(){
  if(!USER||USER.role!=='admin')return;
  const fixed=USER.unitCode!=='00857';
  const opts=AD_DATA&&(AD_DATA.volunteers||[])||[];
  const units=[...new Map(opts.filter(r=>r.unit).map(r=>[r.unit,{name:r.unitName||'',tambon:r.tambon||'',amphoe:r.amphoe||''}])).entries()];
  const field=(id,label,required=true,value='')=>`<label>${esc(label)}<input id="${id}" value="${esc(value)}" ${required?'required':''} autocomplete="off"></label>`;
  showModal(`<form class="admin-add-form" id="avAddForm"><h3>＋ เพิ่มรายชื่อ อสม.</h3><p>บันทึกข้อมูลทะเบียนลงฐานข้อมูล (ไม่สร้างบัญชีเข้าสู่ระบบ)</p><div class="add-grid">
    ${field('avAN','ชื่อ–นามสกุล อสม.')}
    ${field('avACitizen','เลขบัตรประชาชน (ถ้ามี)',false)}
    <label>รหัสหน่วยบริการ<input id="avACode" value="${esc(fixed?USER.unitCode:'')}" ${fixed?'readonly':''} required inputmode="numeric"></label>
    ${field('avAUnit','ชื่อหน่วยบริการ',true,fixed?(USER.unit||''):'')}
    ${field('avATambon','ตำบล',true,fixed?(USER.tambon||''):'')}
    ${field('avAAmphoe','อำเภอ',true,fixed?(USER.amphoe||''):'')}
    </div><p style="font-size:12px;color:#765">เลขบัตรประชาชนไม่ถูกแสดงในตารางรายชื่อ อสม. · ห้ามเพิ่มชื่อซ้ำในหน่วยบริการเดียวกัน</p>
    <div class="add-buttons"><button type="button" class="ad-button" id="avACancel">ยกเลิก</button><button type="submit" class="ad-button" id="avASubmit">บันทึก อสม.</button></div></form>`);
  $('#avACancel').addEventListener('click',closeModal);
  $('#avAddForm').addEventListener('submit',async e=>{
    e.preventDefault();const b=$('#avASubmit');b.disabled=true;
    const d={name:$('#avAN').value,citizen:$('#avACitizen').value,unit:$('#avACode').value,unitName:$('#avAUnit').value,tambon:$('#avATambon').value,amphoe:$('#avAAmphoe').value};
    try{const r=await call('api_adminCreateOsm',TOKEN,d);if(!r||!r.ok)throw new Error(r&&r.error||'เพิ่ม อสม. ไม่สำเร็จ');closeModal();toast('เพิ่มรายชื่อ อสม. แล้ว');AH_DATA=null;AD_DATA=null;await loadAdminDashboard(true);}
    catch(err){toast('บันทึกไม่ได้: '+(err.message||err));}finally{b.disabled=false;}
  });
}
/* r32 — เลือกพิกัดบ้านในฟอร์มผู้ดูแล (Leaflet, แบบเดียวกับฟอร์ม อสม.) */
let adminHousePicker = null, adminHousePin = null, adminHouseRoad = null, adminHouseSatellite = null;
function disposeAdminHousePicker(){
  if(adminHousePicker){try{adminHousePicker.remove();}catch(e){} }
  adminHousePicker=null;adminHousePin=null;adminHouseRoad=null;adminHouseSatellite=null;
}
function initAdminHousePicker(){
  disposeAdminHousePicker();
  const el=$('#ahAMap'), latField=$('#ahALat'), lngField=$('#ahALng'), status=$('#ahAMapStatus');
  if(!el||!latField||!lngField)return;
  if(typeof L==='undefined') { status.textContent='โหลดแผนที่ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตและเปิดเว็บใหม่';return; }
  const rawLat=Number(latField.value),rawLng=Number(lngField.value);
  const validInput=latField.value.trim()!==''&&lngField.value.trim()!==''&&Number.isFinite(rawLat)&&Number.isFinite(rawLng)&&Math.abs(rawLat)<=90&&Math.abs(rawLng)<=180;
  const initial=validInput?[rawLat,rawLng]:pickStart();
  // Limit fetched tile detail, but allow smooth visual zoom beyond native tile levels.
  // Esri at z=19 sometimes returns a grey 'Map data not yet available' tile (HTTP 200).
  adminHousePicker=L.map(el,{zoomControl:true,attributionControl:true,maxZoom:20}).setView(initial,validInput?18:16);
  const mapTiles={subdomains:'0123',maxZoom:20,maxNativeZoom:18,keepBuffer:3,updateWhenIdle:true};
  adminHouseRoad=L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=th&x={x}&y={y}&z={z}',
    Object.assign({attribution:'Map data © Google'},mapTiles));
  adminHouseSatellite=L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&hl=th&x={x}&y={y}&z={z}',
    Object.assign({attribution:'Imagery © Google'},mapTiles));
  const adminHouseRoadFallback=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    {maxZoom:20,maxNativeZoom:19,attribution:'© OpenStreetMap contributors',keepBuffer:3});
  adminHouseRoad.addTo(adminHousePicker);
  let satellite=false, roadFallback=false, tileFailures=0;
  const useRoadFallback=()=>{
    if(!adminHousePicker || adminHousePicker.hasLayer(adminHouseRoadFallback))return;
    roadFallback=true;satellite=false;tileFailures=0;
    if(adminHousePicker.hasLayer(adminHouseRoad))adminHousePicker.removeLayer(adminHouseRoad);
    if(adminHousePicker.hasLayer(adminHouseSatellite))adminHousePicker.removeLayer(adminHouseSatellite);
    adminHouseRoadFallback.addTo(adminHousePicker);
    const layerBtn=$('#ahAMapLayer');if(layerBtn)layerBtn.textContent='🛰️';
    status.textContent='แผนที่ภาพไม่พร้อมใช้งาน เปลี่ยนเป็นแผนที่ถนนสำรองแล้ว สามารถปักพิกัดได้ตามปกติ';
  };
  // Switch after several tile failures; avoid taking away a working map for 1 missing tile.
  [adminHouseRoad,adminHouseSatellite].forEach(layer=>{
    layer.on('tileload',()=>{tileFailures=0;});
    layer.on('tileerror',()=>{
      if(!adminHousePicker||!adminHousePicker.hasLayer(layer))return;
      if(++tileFailures>=3)useRoadFallback();
    });
  });
  const setPin=(lat,lng,message)=>{
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat < -90||lat>90||lng < -180||lng>180)return;
    latField.value=lat.toFixed(7);lngField.value=lng.toFixed(7);
    if(adminHousePin)adminHousePin.setLatLng([lat,lng]);
    else adminHousePin=L.marker([lat,lng],{draggable:true}).addTo(adminHousePicker);
    status.textContent=message||'เลือกพิกัดแล้ว สามารถลากหมุดเพื่อปรับตำแหน่งได้';
    adminHousePin.off('dragend');adminHousePin.on('dragend',()=>{
      const p=adminHousePin.getLatLng();setPin(p.lat,p.lng,'อัปเดตพิกัดจากตำแหน่งหมุดแล้ว');
    });
  };
  if(validInput)setPin(rawLat,rawLng,'แสดงพิกัดที่กรอกไว้');
  adminHousePicker.on('click',e=>setPin(e.latlng.lat,e.latlng.lng,'เลือกพิกัดจากแผนที่แล้ว ✓'));
  [latField,lngField].forEach(field=>field.addEventListener('change',()=>{
    const a=Number(latField.value),b=Number(lngField.value);
    if(latField.value.trim()&&lngField.value.trim()&&Math.abs(a)<=90&&Math.abs(b)<=180){setPin(a,b,'อัปเดตหมุดจากพิกัดที่กรอกแล้ว');adminHousePicker.setView([a,b],18);}
  }));
  $('#ahAMapLayer').addEventListener('click',()=>{
    if(!adminHousePicker)return;
    tileFailures=0;
    if(adminHousePicker.hasLayer(adminHouseRoadFallback))adminHousePicker.removeLayer(adminHouseRoadFallback);
    if(satellite){
      adminHousePicker.removeLayer(adminHouseSatellite);
      (roadFallback?adminHouseRoadFallback:adminHouseRoad).addTo(adminHousePicker);
      satellite=false;
    }else{
      if(adminHousePicker.hasLayer(adminHouseRoad))adminHousePicker.removeLayer(adminHouseRoad);
      adminHouseSatellite.addTo(adminHousePicker);satellite=true;
    }
    $('#ahAMapLayer').textContent=satellite?'🗺️':'🛰️';
    requestAnimationFrame(()=>{if(adminHousePicker)adminHousePicker.invalidateSize();});
  });
  $('#ahALocate').addEventListener('click',()=>{
    if(!navigator.geolocation){status.textContent='อุปกรณ์หรือเบราว์เซอร์นี้ไม่รองรับ GPS';return;}
    status.textContent='กำลังค้นหาตำแหน่งปัจจุบัน…';
    navigator.geolocation.getCurrentPosition(pos=>{
      if(!adminHousePicker)return;
      const a=pos.coords.latitude,b=pos.coords.longitude;
      setPin(a,b,'ปักตำแหน่งปัจจุบันแล้ว (ความแม่นยำประมาณ '+Math.round(pos.coords.accuracy)+' เมตร)');
      adminHousePicker.setView([a,b],19);
    },err=>{if(adminHousePicker)status.textContent='ระบุตำแหน่งไม่ได้: '+(err.message||'ตรวจสอบสิทธิ์ GPS');},
      {enableHighAccuracy:true,timeout:15000,maximumAge:0});
  });
  [120,400].forEach(ms=>setTimeout(()=>{if(adminHousePicker)adminHousePicker.invalidateSize({pan:false});},ms));
}
/* r53: Single searchable OSM combobox (no separate search field). */
function mountOsmNamePicker(inputId, listId, getItems, initialValue) {
  const input=document.getElementById(inputId),list=document.getElementById(listId);
  if(!input||!list)return {value:()=>'',clear:()=>{}};
  let selected=null,visible=[],active=-1;
  const norm=s=>String(s||'').trim().toLocaleLowerCase('th');
  function hide(){list.hidden=true;list.innerHTML='';input.setAttribute('aria-expanded','false');active=-1;}
  function choose(item){selected=item;input.value=String(item.name||'');hide();}
  function paint(){
    const q=norm(input.value),all=(getItems()||[]).filter(v=>v&&v.name);
    visible=all.filter(v=>norm(v.name+' '+(v.tambon||'')).includes(q)).slice(0,80);
    active=-1;
    list.innerHTML=visible.length?visible.map((v,i)=>`<button type="button" class="osm-pick-item" role="option" data-i="${i}" aria-selected="false">${esc(v.name)}${v.tambon?`<small>ต.${esc(v.tambon)}</small>`:''}</button>`).join(''):'<div class="osm-pick-empty">ไม่พบรายชื่อ อสม. ที่ตรงกับคำค้นหา</div>';
    list.hidden=false;input.setAttribute('aria-expanded','true');
  }
  function move(delta){if(list.hidden)paint();if(!visible.length)return;active=(active+delta+visible.length)%visible.length;list.querySelectorAll('.osm-pick-item').forEach((el,i)=>{el.classList.toggle('active',i===active);el.setAttribute('aria-selected',i===active?'true':'false');});list.querySelectorAll('.osm-pick-item')[active].scrollIntoView({block:'nearest'});}
  input.addEventListener('input',()=>{selected=null;paint();});
  input.addEventListener('focus',paint);
  input.addEventListener('click',paint);
  input.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'){e.preventDefault();move(1);}
    else if(e.key==='ArrowUp'){e.preventDefault();move(-1);}
    else if(e.key==='Enter'&&!list.hidden){e.preventDefault();if(active>=0&&visible[active])choose(visible[active]);else if(visible.length===1)choose(visible[0]);}
    else if(e.key==='Escape'){hide();}
  });
  list.addEventListener('pointerdown',e=>{if(e.target.closest('.osm-pick-item'))e.preventDefault();});
  list.addEventListener('click',e=>{const button=e.target.closest('.osm-pick-item');if(!button)return;const v=visible[Number(button.dataset.i)];if(v)choose(v);});
  input.addEventListener('blur',()=>{setTimeout(hide,160);});
  if(initialValue)choose(initialValue);
  return {
    value:()=>selected&&selected.ref?String(selected.ref):'',
    selected:()=>selected,
    text:()=>input.value.trim(),
    clear:()=>{selected=null;input.value='';hide();},
    resetIfInvalid:()=>{if(selected&&!(getItems()||[]).some(v=>String(v.ref)===String(selected.ref))){selected=null;input.value='';hide();}}
  };
}

function addAdminHouse(){
  if(!AH_DATA||!USER||USER.role!=='admin'){toast('กรุณาโหลดรายชื่อบ้านก่อน');return;}
  const fixed=USER.unitCode!=='00857';
  const all=AH_DATA.volunteers||[];
  const units=[...new Map([...all.map(v=>[v.unit,v.unitName||v.unit]),...(AH_DATA.houses||[]).map(h=>[h.unit,h.unitName||h.unit])].filter(a=>a[0])).entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  const select=`<select id="ahAUnit" ${fixed?'disabled':''} required>${fixed?`<option value="${esc(USER.unitCode)}">${esc(USER.unit||USER.unitCode)} (${esc(USER.unitCode)})</option>`:`<option value="">เลือกหน่วยบริการ</option>`+units.map(([id,name])=>`<option value="${esc(id)}">${esc(name)} (${esc(id)})</option>`).join('')}</select>`;
  const field=(id,label,required=false,other='')=>`<label>${esc(label)}<input id="${id}" ${required?'required':''} ${other} autocomplete="off"></label>`;
  showModal(`<form class="admin-add-form" id="ahAddForm"><h3>＋ เพิ่มบ้านในระบบ</h3><p>เพิ่มบ้านใหม่ลงฐานข้อมูล โดยระบบสร้างรหัสบ้านอัตโนมัติ พร้อมกำหนด อสม. ผู้ดูแลได้ทันที</p><div class="add-grid">
    <label class="add-full">หน่วยบริการ ${select}</label>
    ${field('ahAMoo','หมู่ที่',true,'inputmode="numeric"')}
    ${field('ahANo','บ้านเลขที่',true)}
    
    ${field('ahAOwner','ชื่อเจ้าของบ้าน',true)}
    ${field('ahAVillage','ชื่อหมู่บ้าน (ถ้ามี)')}
    ${field('ahAMembers','จำนวนสมาชิกในบ้าน',false,'type="number" min="0" max="999" value="0"')}
    ${field('ahALat','ละติจูด lat (ถ้ามี)',false,'inputmode="decimal"')}
    ${field('ahALng','ลองจิจูด lng (ถ้ามี)',false,'inputmode="decimal"')}
    <div class="add-full admin-pick-container">
      <strong>📍 ปักพิกัดบ้านบนแผนที่</strong>
      <div class="admin-map-wrap">
        <div id="ahAMap" role="application" aria-label="แผนที่เลือกพิกัดบ้าน"></div>
        <button type="button" id="ahAMapLayer" class="admin-map-float admin-map-float-layer" title="สลับแผนที่ถนนและดาวเทียม" aria-label="สลับแผนที่ถนนและดาวเทียม">🗺️</button>
        <button type="button" id="ahALocate" class="admin-map-float admin-map-float-locate" title="ปักหมุดจากตำแหน่งปัจจุบัน" aria-label="ปักหมุดจากตำแหน่งปัจจุบัน">📍</button>
      </div>
      <p class="hint" id="ahAMapStatus" role="status" aria-live="polite">แตะบนแผนที่เพื่อปักหมุด หรือลากหมุดเพื่อปรับพิกัด</p>
    </div>
    <label class="add-full">อสม. ผู้ดูแล (เลือกภายหลังได้)<span class="osm-pick-wrap"><input id="ahAOsm" type="search" placeholder="แตะหรือพิมพ์ชื่อ อสม. เพื่อเลือก" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="ahAOsmList" aria-expanded="false"><span class="osm-pick-arrow" aria-hidden="true">⌄</span><span id="ahAOsmList" class="osm-pick-list" role="listbox" hidden></span></span></label>
    </div><p style="font-size:12px;color:#765">ถ้าไม่มีพิกัด สามารถเว้นว่างได้ แต่การเช็คชื่อด้วย GPS ที่บ้านนั้นจะต้องบันทึกพิกัดก่อน</p>
    <div class="add-buttons"><button type="button" class="ad-button" id="ahACancel">ยกเลิก</button><button type="submit" class="ad-button" id="ahASubmit">บันทึกบ้าน</button></div></form>`);
  const volunteerPicker=mountOsmNamePicker('ahAOsm','ahAOsmList',()=>all.filter(v=>v.unit===$('#ahAUnit').value&&v.name));
  $('#ahAUnit').addEventListener('change',()=>volunteerPicker.clear());
  initAdminHousePicker();
  $('#ahACancel').addEventListener('click',closeModal);
  $('#ahAddForm').addEventListener('submit',async e=>{
    e.preventDefault();const b=$('#ahASubmit');b.disabled=true;
    const d={unit:$('#ahAUnit').value,moo:$('#ahAMoo').value,houseNo:$('#ahANo').value,owner:$('#ahAOwner').value,village:$('#ahAVillage').value,members:$('#ahAMembers').value,lat:$('#ahALat').value,lng:$('#ahALng').value,osmRef:volunteerPicker.value()};
    try{if(volunteerPicker.text()&&!volunteerPicker.value())throw new Error('กรุณาเลือกชื่อ อสม. จากรายการที่แสดง');const r=await call('api_adminCreateHouse',TOKEN,d);if(!r||!r.ok)throw new Error(r&&r.error||'เพิ่มบ้านไม่สำเร็จ');closeModal();toast('เพิ่มบ้าน '+d.houseNo+' แล้ว');AH_DATA=null;AD_DATA=null;await loadAdminHouseList(true);}
    catch(err){toast('บันทึกไม่ได้: '+(err.message||err));}finally{b.disabled=false;}
  });
}

function editOsmRecord(r){
  if(!r||!r.recordToken)return;
  const field=(id,label,value,readonly=false)=>`<label style="display:block;margin:10px 0">${label}<input id="${id}" value="${esc(value||'')}" ${readonly?'readonly':''} required style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #ddd;border-radius:8px"></label>`;
  const fixed=USER&&USER.unitCode!=='00857';
  showModal(`<form id="avEditForm" style="padding:18px;max-height:80vh;overflow:auto"><h3>แก้ไขข้อมูล อสม. ในฐานข้อมูล</h3>
    ${field('avEName','ชื่อ อสม.',r.name)}${field('avECode','รหัสหน่วยบริการ',r.unit,fixed)}${field('avEUnit','หน่วยบริการ',r.unitName)}${field('avETambon','ตำบล',r.tambon)}${field('avEAmphoe','อำเภอ',r.amphoe)}
    <p style="font-size:12px;color:#666">แก้ไขเฉพาะข้อมูลทะเบียน อสม. เท่านั้น ไม่ย้ายข้อมูลบ้านหรือประวัติการปฏิบัติงาน หากแก้ชื่อหรือหน่วยบริการ อาจต้องปรับข้อมูลการมอบหมายบ้านให้ตรงกัน</p>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="ad-button" id="avECancel">ยกเลิก</button><button type="submit" class="ad-button" id="avESave">บันทึก</button></div></form>`);
  $('#avECancel').addEventListener('click',closeModal);
  $('#avEditForm').addEventListener('submit',async e=>{
    e.preventDefault(); const btn=$('#avESave');btn.disabled=true;
    const data={name:$('#avEName').value,unit:$('#avECode').value,unitName:$('#avEUnit').value,tambon:$('#avETambon').value,amphoe:$('#avEAmphoe').value};
    try{const result=await call('api_adminUpdateOsm',TOKEN,r.recordToken,data);if(!result||!result.ok)throw new Error(result&&result.error||'บันทึกไม่สำเร็จ');closeModal();toast('บันทึกข้อมูล อสม. แล้ว');await loadAdminDashboard(true);AH_DATA=null;}
    catch(err){toast('บันทึกไม่ได้: '+(err.message||err));}finally{btn.disabled=false;}
  });
}
function deleteOsmRecord(r){
  if(!r||!r.recordToken)return;
  showModal(`<div style="padding:20px"><h3>ยืนยันลบรายชื่อ อสม.</h3><p>ลบ <strong>${esc(r.name)}</strong> ออกจากทะเบียน อสม. ในฐานข้อมูล ใช่หรือไม่?</p>
    <p style="font-size:12px;color:#b91c1c">การลบนี้ไม่ลบบัญชีผู้ใช้ ข้อมูลบ้าน หรือประวัติการเช็คชื่อและสำรวจลูกน้ำ</p>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="ad-button" id="avDCancel">ยกเลิก</button><button type="button" class="ad-button" id="avDConfirm" style="color:#b91c1c">ยืนยันลบ</button></div></div>`);
  $('#avDCancel').addEventListener('click',closeModal);
  $('#avDConfirm').addEventListener('click',async()=>{
    const btn=$('#avDConfirm');btn.disabled=true;
    try{const result=await call('api_adminDeleteOsm',TOKEN,r.recordToken);if(!result||!result.ok)throw new Error(result&&result.error||'ลบไม่สำเร็จ');closeModal();toast('ลบชื่อ อสม. จากทะเบียนแล้ว');await loadAdminDashboard(true);AH_DATA=null;}
    catch(err){toast('ลบไม่ได้: '+(err.message||err));}finally{btn.disabled=false;}
  });
}

function renderCurrentAdminPage(){
  if(!AD_DATA)return;
  const active=document.querySelector('#main .page.on');
  if(!active)return;
  if(active.id==='page-admin')renderAdmin();
  else if(active.id==='page-areas')renderAreaPerformance();
  else if(active.id==='page-volunteers')renderVolunteerDirectory();
}
async function loadAdminDashboard(force){
  if(!USER||USER.role!=='admin')return;
  if(!adminHasMarkup()){adminMarkupWarning();return;}
  const range=adminRange(), key=adminRangeKey(range);
  if(range.from>range.to){toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');return;}
  if(!force&&AD_DATA&&AD_PERIOD===key){renderCurrentAdminPage();return;}
  if(AD_LOADING&&!force) return AD_LOADING;
  adminSetHTML('#adCards','<div class="ad-note">กำลังโหลด Dashboard…</div>');
  adminSetHTML('#arTable','<div class="ad-note" style="padding:14px">กำลังโหลดผลงานพื้นที่…</div>');
  adminSetHTML('#avTable','<div class="ad-note" style="padding:14px">กำลังโหลดรายชื่อ…</div>');
  const request=(force?callFresh:call)('api_adminDashboard',TOKEN,range.from,range.to);
  AD_LOADING=request;
  try{
    const r=await request;
    if(!r||!r.ok)throw new Error(r&&r.error||'โหลดข้อมูลไม่สำเร็จ');
    if(adminRangeKey(adminRange())!==key) return; // ระหว่างโหลดอาจเปลี่ยนช่วงวันที่แล้ว
    AD_DATA=r;AD_PERIOD=key;renderCurrentAdminPage();
  }catch(e){
    const error='<div class="ad-note" style="padding:14px;color:#b91c1c">'+esc(e.message||e)+'</div>';
    adminSetHTML('#adCards',error);adminSetHTML('#arTable',error);adminSetHTML('#avTable',error);
  }finally{if(AD_LOADING===request)AD_LOADING=null;}
}
async function openAdminHistory(username){
  if(!USER||USER.role!=='admin')return;
  showModal('<div style="padding:18px">กำลังโหลดประวัติ อสม. …</div>');
  try{const r=await call('api_adminHistory',TOKEN,username,adminRange().from,adminRange().to);
    if(!r||!r.ok)throw new Error(r&&r.error||'ไม่สามารถโหลดประวัติ');
    const h=r.houses.map(x=>`<tr><td>${esc(x.moo)}</td><td>${esc(x.houseNo)}</td><td>${esc(x.owner)}</td></tr>`).join('');
    const c=r.visits.map(x=>`<tr><td>${fmtDT(x.time)}</td><td>${esc(x.houseNo)}</td></tr>`).join('');
    const l=r.larvae.map(x=>`<tr><td>${fmtDT(x.time)}</td><td>${esc(x.houseNo)}</td><td>${esc(x.area)}</td><td>${esc(x.found)}</td><td>${adminN(x.count)}</td><td>${adminN(x.positive)}</td></tr>`).join('');
    showModal(`<div class="history-detail-content"><div class="history-closebar"><button type="button" class="history-close-btn" aria-label="ปิดหน้าต่างประวัติ อสม." title="ปิด" onclick="closeModal()">✕</button></div><h3>อสม. ${esc(username)}</h3><p>ดูแลบ้าน ${r.houses.length} หลัง · เยี่ยมบ้าน ${r.visits.length} ครั้ง · สำรวจลูกน้ำ ${r.larvae.length} รายการ (ช่วงที่เลือก)</p>
      <div class="ad-sect">บ้านในความดูแล</div><div class="history-house-scroll"><table class="ad-table history-house-table"><thead><tr><th>หมู่</th><th>บ้านเลขที่</th><th>เจ้าของบ้าน</th></tr></thead><tbody>${h||'<tr><td colspan="3">ไม่มีข้อมูล</td></tr>'}</tbody></table></div>
      <div class="ad-sect">ประวัติการเยี่ยมบ้าน</div><div class="ad-tablewrap"><table class="ad-table"><tr><th>วันที่/เวลา</th><th>บ้านเลขที่</th></tr>${c||'<tr><td>ไม่มีข้อมูล</td></tr>'}</table></div>
      <div class="ad-sect">ประวัติการสำรวจลูกน้ำ</div><div class="ad-tablewrap"><table class="ad-table"><tr><th>วันที่/เวลา</th><th>บ้านเลขที่</th><th>บริเวณ</th><th>ผล</th><th>ภาชนะ</th><th>พบลูกน้ำ</th></tr>${l||'<tr><td>ไม่มีข้อมูล</td></tr>'}</table></div></div>`);
  }catch(e){showModal('<div style="padding:20px">'+esc(e.message||e)+'<br><button class="ad-button" onclick="closeModal()">ปิด</button></div>');}
}
function adminOn(id,event,fn){const el=$(id);if(el)el.addEventListener(event,fn);}
let AD_TIMER=null;
function adminOnRange(el){
  const d=adminMonthRange(), isFrom=/From$/.test(el.id), cur=adminRange();
  let from=isFrom?(el.value||d.from):cur.from, to=isFrom?cur.to:(el.value||d.to);
  if(from>to){toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');adminSyncRange(AD_LAST.from,AD_LAST.to);return;}
  adminSyncRange(from,to);
  clearTimeout(AD_TIMER);AD_TIMER=setTimeout(()=>loadAdminDashboard(true),250); // โหลดอัตโนมัติเมื่อเปลี่ยนวันที่
}
AD_FROM_IDS.concat(AD_TO_IDS).forEach(id=>adminOn(id,'change',function(){adminOnRange(this);}));
adminOn('#adOpenArea','click',()=>go('areas'));
adminOn('#arSearch','input',()=>renderAreaPerformance());
adminOn('#avSearch','input',()=>renderVolunteerDirectory());
adminOn('#avUnit','change',()=>renderVolunteerDirectory());
adminOn('#avTambon','change',()=>renderVolunteerDirectory());
adminOn('#avMoo','change',()=>renderVolunteerDirectory());
adminOn('#avStatus','change',()=>renderVolunteerDirectory());
adminOn('#avIncomplete','click',()=>{AV_INCOMPLETE_ONLY=!AV_INCOMPLETE_ONLY;renderVolunteerDirectory();});
adminOn('#avExport','click',avExportExcel);
adminOn('#arExport','click',arExportExcel);
adminOn('#avAdd','click',addVolunteerRecord);
document.querySelectorAll('#arTabs button').forEach(b=>b.addEventListener('click',()=>{AD_TAB=b.dataset.kind;renderAreaPerformance();}));
adminResetRange(); AD_F={unit:'',tambon:'',village:''}; // แสดงข้อมูลของเดือนปัจจุบันโดยอัตโนมัติ
// ตัวกรองบน Dashboard (หน่วยบริการ > ตำบล > หมู่บ้าน)
adminOn('#adFilterBtn','click',()=>{const p=$('#adFilterPanel'),b=$('#adFilterBtn');if(!p||!b)return;const open=p.hidden;p.hidden=!open;b.setAttribute('aria-expanded',String(open));});
adminOn('#adFUnit','change',function(){AD_F={unit:this.value,tambon:'',village:''};renderAdmin();});
adminOn('#adFTambon','change',function(){const k=this.value;AD_F={unit:k?k.split('|')[0]:AD_F.unit,tambon:k,village:''};renderAdmin();});
adminOn('#adFVillage','change',function(){const k=this.value;if(!k){AD_F.village='';renderAdmin();return;}const p=k.split('|');AD_F={unit:p[0],tambon:p[0]+'|'+p[1],village:k};renderAdmin();});
adminOn('#adFClear','click',()=>{AD_F={unit:'',tambon:'',village:''};renderAdmin();});


/* ===== r23: หน้ารายชื่อบ้านและการจับคู่ อสม. ===== */
let AH_DATA=null, AH_LOADING=null, AH_PAGE=0, AH_PAGE_SIZE=100;
async function loadAdminHouseList(force,keepPage){
  if(!USER||USER.role!=='admin')return;
  if(!force&&AH_DATA){renderAdminHouses();return;}
  if(AH_LOADING)return AH_LOADING;
  adminSetHTML('#ahTable','<div class="ad-note" style="padding:14px">กำลังโหลดรายชื่อบ้าน…</div>');
  const req=(force?callFresh:call)('api_adminHouseList',TOKEN);AH_LOADING=req;
  try{
    const r=await req;
    if(!r||!r.ok)throw new Error(r&&r.error||'โหลดรายชื่อบ้านไม่สำเร็จ');
    AH_DATA=r;if(!keepPage)AH_PAGE=0;const unit=$('#ahUnit'), selected=unit.value;
    const codes=[...new Set((r.houses||[]).map(h=>h.unit).filter(Boolean))].sort();
    unit.innerHTML='<option value="">ทุกหน่วยบริการ</option>'+codes.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    unit.value=codes.includes(selected)?selected:'';
    renderAdminHouses();
  }catch(e){adminSetHTML('#ahTable','<div class="ad-note" style="color:#b91c1c;padding:15px">'+esc(e.message||e)+'</div>');}
  finally{AH_LOADING=null;}
}
function adminHousesFiltered(){
  if(!AH_DATA)return [];
  const q=String($('#ahSearch').value||'').trim().toLocaleLowerCase('th'),unit=$('#ahUnit').value,status=$('#ahStatus').value;
  const tambon=(($('#ahTambon')||{}).value)||'',moo=(($('#ahMoo')||{}).value)||'';
  return (AH_DATA.houses||[]).filter(h=>(!unit||h.unit===unit)&&(!tambon||areaTambonName(h.tambon)===tambon)&&(!moo||areaMooName(h.moo)===moo)&&(!status||(status==='assigned'?!!h.volunteer:!h.volunteer))&&
    [h.id,h.unit,h.unitName,h.tambon,h.moo,h.houseNo,h.owner,h.volunteer,h.username].join(' ').toLocaleLowerCase('th').includes(q));
}
/* r76: ตารางรายชื่อบ้าน — อสม. เป็นดรอปดาวพิมพ์ค้นหาได้ + ปุ่มบันทึก + ปุ่มแก้ไข/ลบ */
let AH_VISIBLE=[], AH_DROP=null, AH_DROP_STATE=null;
const AH_PENDING=new Map(); // house.id -> {item, text} (ค่าที่เลือกไว้แต่ยังไม่บันทึก)
function ahChoices(h){
  const all=((AH_DATA&&AH_DATA.volunteers)||[]).filter(v=>v&&v.name);
  const own=all.filter(v=>v.unit===h.unit);
  // หน่วยบริการ 00857 เลือกได้ทุกคน (รายชื่อในหน่วยเดียวกับบ้านขึ้นก่อน) ส่วนหน่วยอื่นเลือกได้เฉพาะหน่วยของบ้าน
  return (AH_DATA&&AH_DATA.allUnits)?own.concat(all.filter(v=>v.unit!==h.unit)):own;
}
function ahDropEnsure(){
  if(AH_DROP)return AH_DROP;
  const d=document.createElement('div');d.className='ah-drop osm-pick-list';d.hidden=true;d.setAttribute('role','listbox');
  document.body.appendChild(d);AH_DROP=d;
  d.addEventListener('pointerdown',e=>e.preventDefault()); // ไม่ให้ช่องค้นหาเสียโฟกัส
  d.addEventListener('click',e=>{const b=e.target.closest('.osm-pick-item');if(b&&AH_DROP_STATE)ahChoose(Number(b.dataset.k));});
  document.addEventListener('scroll',e=>{if(!AH_DROP||AH_DROP.hidden)return;if(e.target===AH_DROP||(e.target.nodeType===1&&AH_DROP.contains(e.target)))return;ahDropHide();},true);
  window.addEventListener('resize',ahDropHide);
  return d;
}
function ahDropHide(){if(AH_DROP)AH_DROP.hidden=true;if(AH_DROP_STATE&&AH_DROP_STATE.input)AH_DROP_STATE.input.setAttribute('aria-expanded','false');AH_DROP_STATE=null;}
function ahDropPlace(input){
  const d=AH_DROP,r=input.getBoundingClientRect(),w=Math.max(r.width,280);
  const below=window.innerHeight-r.bottom-10,above=r.top-10;
  d.style.left=Math.max(8,Math.min(r.left,window.innerWidth-w-8))+'px';d.style.width=w+'px';
  if(below<170&&above>below){d.style.top='auto';d.style.bottom=(window.innerHeight-r.top+4)+'px';d.style.maxHeight=Math.min(260,above)+'px';}
  else{d.style.bottom='auto';d.style.top=(r.bottom+4)+'px';d.style.maxHeight=Math.min(260,Math.max(130,below))+'px';}
}
function ahDropShow(input,typed){
  const h=AH_VISIBLE[Number(input.dataset.i)];if(!h)return;
  const d=ahDropEnsure();
  const q=typed?String(input.value||'').trim().toLocaleLowerCase('th'):'';
  const all=ahChoices(h);
  const vis=(q?all.filter(v=>[v.name,v.tambon,v.unitName,v.unit].join(' ').toLocaleLowerCase('th').includes(q)):all).slice(0,80);
  AH_DROP_STATE={input,h,vis,active:-1};
  const cross=v=>AH_DATA&&AH_DATA.allUnits&&v.unit!==h.unit;
  d.innerHTML=(h.volunteer?'<button type="button" class="osm-pick-item ah-drop-clear" data-k="-1">— ไม่กำหนดผู้ดูแล —</button>':'')+
    (vis.length?vis.map((v,i)=>`<button type="button" class="osm-pick-item" role="option" data-k="${i}">${esc(v.name)}<small>${cross(v)?esc(v.unitName||v.unit)+' · ':''}${v.tambon?'ต.'+esc(v.tambon):esc(v.unit||'')}</small></button>`).join(''):'<div class="osm-pick-empty">ไม่พบรายชื่อ อสม. ที่ตรง</div>');
  d.hidden=false;d.scrollTop=0;input.setAttribute('aria-expanded','true');ahDropPlace(input);
}
function ahSyncRow(input){
  const h=AH_VISIBLE[Number(input.dataset.i)],row=input.closest('tr');if(!h||!row)return;
  const box=row.querySelector('.ah-osm-actions');
  if(box)box.hidden=String(input.value||'').trim()===String(h.volunteer||'').trim();
}
function ahChoose(k){
  const st=AH_DROP_STATE;if(!st)return;
  const {input,h}=st;
  if(k<0){AH_PENDING.set(h.id,{item:null,text:''});input.value='';}
  else{const v=st.vis[k];if(!v)return;AH_PENDING.set(h.id,{item:v,text:v.name});input.value=v.name;}
  input.dataset.typed='0';ahDropHide();ahSyncRow(input);
}
function ahMove(delta){
  const st=AH_DROP_STATE;if(!st||!AH_DROP||AH_DROP.hidden)return;
  const items=[...AH_DROP.querySelectorAll('.osm-pick-item')];if(!items.length)return;
  st.active=(st.active+delta+items.length)%items.length;
  items.forEach((el,i)=>el.classList.toggle('active',i===st.active));
  items[st.active].scrollIntoView({block:'nearest'});
}
function renderAdminHouses(){
  if(!AH_DATA)return;
  ahDropHide();
  ahFillArea();
  const all=AH_DATA.houses||[],data=adminHousesFiltered();
  const totalPages=Math.max(1,Math.ceil(data.length/AH_PAGE_SIZE));AH_PAGE=Math.max(0,Math.min(AH_PAGE,totalPages-1));
  const visible=data.slice(AH_PAGE*AH_PAGE_SIZE,(AH_PAGE+1)*AH_PAGE_SIZE);AH_VISIBLE=visible;
  adminSetText('#ahScope',AH_DATA.allUnits?'สิทธิ์ส่วนกลาง · ทุกหน่วยบริการ (เลือก อสม. ได้ทุกหน่วย)':'สิทธิ์หน่วยบริการ '+AH_DATA.unitCode+' (เลือก อสม. ได้เฉพาะหน่วยบริการนี้)');
  adminSetText('#ahCount','แสดง '+data.length+' จาก '+all.length+' หลัง · ยังไม่มี อสม. '+all.filter(h=>!h.volunteer).length+' หลัง');
  const html=visible.map((h,i)=>{
    const p=AH_PENDING.get(h.id),val=p?p.text:(h.volunteer||''),dirty=String(val).trim()!==String(h.volunteer||'').trim();
    return `<tr data-i="${i}"><td data-label="หน่วยบริการ">${esc(h.unitName||h.unit||'-')}<small style="display:block;color:#788">${esc(h.unit||'')}</small></td><td data-label="ตำบล">${esc(h.tambon||'ไม่ระบุตำบล')}</td><td data-label="หมู่ที่">${esc(h.moo||'-')}</td><td data-label="บ้านเลขที่ / รหัสบ้าน"><strong>${esc(h.houseNo||'-')}</strong><small style="display:block;color:#788">${esc(h.id||'-')}</small></td><td data-label="เจ้าของบ้าน">${esc(h.owner||'-')}</td>`+
      `<td class="ah-osm-cell" data-label="อสม. ผู้ดูแล"><div class="ah-osm-wrap"><input class="ah-osm-input" data-i="${i}" value="${esc(val)}" placeholder="เลือกหรือพิมพ์ชื่อ อสม." autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="อสม. ผู้ดูแลบ้านเลขที่ ${esc(h.houseNo||'')}"><span class="ah-osm-arrow" aria-hidden="true">⌄</span></div>`+
      `${h.volunteer&&!h.username?'<small class="ah-warn">ยังไม่เชื่อมบัญชีผู้ใช้</small>':''}`+
      `<div class="ah-osm-actions" ${dirty?'':'hidden'}><button type="button" class="ah-action ah-save" data-i="${i}">💾 บันทึก</button><button type="button" class="ah-action ah-cancel" data-i="${i}">ยกเลิก</button></div></td>`+
      `<td class="ah-actions" data-label="จัดการ"><button type="button" class="ah-action ah-edit" data-i="${i}">✏️ แก้ไข</button><button type="button" class="ah-action ah-del" data-i="${i}">🗑️ ลบ</button></td></tr>`;
  }).join('');
  adminSetHTML('#ahTable',`<div class="ah-pager"><span>หน้า ${AH_PAGE+1} / ${totalPages} · แสดง ${data.length.toLocaleString('th-TH')} หลัง (หน้าละ ${AH_PAGE_SIZE})</span><span class="ah-pager-buttons"><button type="button" class="ah-prev" ${AH_PAGE===0?'disabled':''}>ก่อนหน้า</button><button type="button" class="ah-next" ${AH_PAGE>=totalPages-1?'disabled':''}>ถัดไป</button></span></div><table class="ad-table ah-directory"><thead><tr><th>หน่วยบริการ</th><th>ตำบล</th><th>หมู่ที่</th><th>บ้านเลขที่ / รหัสบ้าน</th><th>เจ้าของบ้าน</th><th>อสม. ผู้ดูแล</th><th>จัดการ</th></tr></thead><tbody>${html||'<tr><td colspan="7">ไม่พบบ้านตามเงื่อนไข</td></tr>'}</tbody></table>`);
  const table=$('#ahTable');
  const prev=table.querySelector('.ah-prev'),next=table.querySelector('.ah-next');
  if(prev)prev.onclick=()=>{AH_PAGE--;renderAdminHouses();};
  if(next)next.onclick=()=>{AH_PAGE++;renderAdminHouses();};
}
function ahExportExcel(){
  if(!AH_DATA){toast('กรุณาโหลดรายชื่อบ้านก่อนส่งออก');return;}
  const houses=adminHousesFiltered();
  if(!houses.length){toast('ไม่มีข้อมูลบ้านตามตัวกรองสำหรับส่งออก');return;}
  // Prevent CSV formula injection; quote all values and preserve leading zeros for Excel.
  const safe=v=>{let s=String(v==null?'':v);if(/^[\s]*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const headers=['หน่วยบริการ','ตำบล','หมู่ที่','บ้านเลขที่','รหัสบ้าน','เจ้าของบ้าน','อสม. ผู้ดูแล'];
  const rows=houses.map(h=>[h.unitName||h.unit||'',h.tambon||'ไม่ระบุตำบล',h.moo||'',h.houseNo||'',h.id||'',h.owner||'',h.volunteer||'ยังไม่กำหนด']);
  const csv='\ufeff'+[headers,...rows].map(row=>row.map(safe).join(',')).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  const day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Bangkok'});
  a.href=url;a.download='รายชื่อบ้าน_'+day+'.csv';document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},1000);
  toast('ส่งออก '+houses.length+' หลัง (เปิดด้วย Excel ได้)');
}
async function ahSaveRow(i){
  const h=AH_VISIBLE[i];if(!h)return;
  const row=$('#ahTable').querySelector(`tr[data-i="${i}"]`),input=row&&row.querySelector('.ah-osm-input'),btn=row&&row.querySelector('.ah-save');
  if(!input||!btn)return;
  const text=String(input.value||'').trim(),p=AH_PENDING.get(h.id);
  try{
    if(text&&!(p&&p.item&&p.item.name===text))throw new Error('กรุณาเลือกชื่อ อสม. จากรายการที่แสดง');
    btn.disabled=true;btn.textContent='กำลังบันทึก…';
    const r=await call('api_adminAssignHouse',TOKEN,h.ref,text?p.item.ref:'');
    if(!r||!r.ok)throw new Error(r&&r.error||'ไม่สามารถบันทึกได้');
    h.volunteer=r.volunteer||'';h.username=r.username||'';if(r.ref)h.ref=r.ref;
    AH_PENDING.delete(h.id);AD_DATA=null;HM_DATA=null;
    toast(r.linkedAccount?'เชื่อมบ้านกับ อสม. สำเร็จ ✓':(r.volunteer?'บันทึกชื่อ อสม. แล้ว (ยังไม่มีบัญชีผู้ใช้)':'ยกเลิกผู้ดูแลบ้านแล้ว'));
    renderAdminHouses();
  }catch(e){toast('บันทึกไม่สำเร็จ: '+(e.message||e));btn.disabled=false;btn.textContent='💾 บันทึก';}
}
function ahCancelRow(i){
  const h=AH_VISIBLE[i],row=$('#ahTable').querySelector(`tr[data-i="${i}"]`),input=row&&row.querySelector('.ah-osm-input');
  if(!h||!input)return;
  AH_PENDING.delete(h.id);input.value=h.volunteer||'';input.dataset.typed='0';ahDropHide();ahSyncRow(input);
}
function ahEditHouse(h,onDone){
  if(!h)return;
  const field=(fid,label,value,other='',required=false)=>`<label>${esc(label)}<input id="${fid}" value="${esc(value==null?'':value)}" ${required?'required':''} ${other} autocomplete="off"></label>`;
  showModal(`<form class="admin-add-form" id="ahEditForm"><h3>✏️ แก้ไขข้อมูลบ้านเลขที่ ${esc(h.houseNo||'-')}</h3><p>รหัสบ้าน ${esc(h.id)} · หน่วยบริการ ${esc(h.unit)}${h.volunteer?' · อสม. '+esc(h.volunteer):''}</p><div class="add-grid">
    ${field('ahAMoo','หมู่ที่',h.moo,'inputmode="numeric"')}
    ${field('ahANo','บ้านเลขที่',h.houseNo,'',true)}
    ${field('ahAOwner','ชื่อเจ้าของบ้าน',h.owner,'',true)}
    ${field('ahAVillage','ชื่อหมู่บ้าน (ถ้ามี)',h.village)}
    ${field('ahAMembers','จำนวนสมาชิกในบ้าน',h.members!=null?h.members:0,'type="number" min="0" max="999"')}
    ${field('ahALat','ละติจูด lat',h.lat,'inputmode="decimal"')}
    ${field('ahALng','ลองจิจูด lng',h.lng,'inputmode="decimal"')}
    <div class="add-full admin-pick-container">
      <strong>📍 ปรับพิกัดบ้านบนแผนที่</strong>
      <div class="admin-map-wrap">
        <div id="ahAMap" role="application" aria-label="แผนที่เลือกพิกัดบ้าน"></div>
        <button type="button" id="ahAMapLayer" class="admin-map-float admin-map-float-layer" title="สลับแผนที่ถนนและดาวเทียม" aria-label="สลับแผนที่ถนนและดาวเทียม">🗺️</button>
        <button type="button" id="ahALocate" class="admin-map-float admin-map-float-locate" title="ปักหมุดจากตำแหน่งปัจจุบัน" aria-label="ปักหมุดจากตำแหน่งปัจจุบัน">📍</button>
      </div>
      <p class="hint" id="ahAMapStatus" role="status" aria-live="polite">แตะบนแผนที่หรือลากหมุดเพื่อเปลี่ยนพิกัด · ถ้าเว้นว่างทั้ง lat/lng ระบบจะคงพิกัดเดิม</p>
    </div></div>
    <p style="font-size:12px;color:#765">ชื่อเจ้าของบ้านแสดงแบบปกปิด หากไม่แก้ไขช่องนี้ ระบบจะคงชื่อเต็มเดิมในฐานข้อมูล</p>
    <div class="add-buttons"><button type="button" class="ad-button" id="ahECancel">ยกเลิก</button><button type="submit" class="ad-button" id="ahESave">บันทึกการแก้ไข</button></div></form>`);
  initAdminHousePicker();
  $('#ahECancel').addEventListener('click',()=>{if(onDone){disposeAdminHousePicker();onDone(false);}else closeModal();});
  $('#ahEditForm').addEventListener('submit',async e=>{
    e.preventDefault();const b=$('#ahESave');b.disabled=true;b.textContent='กำลังบันทึก…';
    const d={moo:$('#ahAMoo').value,houseNo:$('#ahANo').value,owner:$('#ahAOwner').value,village:$('#ahAVillage').value,members:$('#ahAMembers').value,lat:$('#ahALat').value,lng:$('#ahALng').value};
    try{
      const r=await call('api_adminUpdateHouse',TOKEN,h.ref,d);
      if(!r||!r.ok)throw new Error(r&&r.error||'บันทึกไม่สำเร็จ');
      Object.assign(h,{ref:r.ref,moo:r.moo,village:r.village,houseNo:r.houseNo,owner:r.owner,members:r.members,lat:r.lat,lng:r.lng});
      AD_DATA=null;HM_DATA=null;closeModal();toast('แก้ไขข้อมูลบ้านสำเร็จ ✓');renderAdminHouses();if(onDone)onDone(true);
    }catch(err){toast('บันทึกไม่ได้: '+(err.message||err));b.disabled=false;b.textContent='บันทึกการแก้ไข';}
  });
}
function ahDeleteHouse(h,onDone){
  if(!h)return;
  showModal(`<div style="padding:18px;text-align:left"><h3>🗑️ ลบบ้านออกจากระบบ</h3>
    <p>บ้านเลขที่ <b>${esc(h.houseNo||'-')}</b> · หมู่ ${esc(h.moo||'-')} · หน่วยบริการ ${esc(h.unitName||h.unit||'-')}<br>เจ้าของบ้าน: ${esc(h.owner||'-')}<br>อสม. ผู้ดูแล: ${esc(h.volunteer||'ยังไม่กำหนด')}</p>
    <p class="ad-note" style="color:#b91c1c">การลบจะนำบ้านนี้ออกจากฐานข้อมูล และกู้คืนไม่ได้ ประวัติเช็คชื่อ/สำรวจลูกน้ำเดิมยังคงอยู่ในฐานข้อมูลแต่จะไม่แสดงในรายงานอีก</p>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px"><button type="button" class="ad-button" id="ahDelCancel">ยกเลิก</button><button type="button" class="ad-button" id="ahDelOk" style="background:#dc2626!important;border-color:#dc2626!important">ลบบ้านนี้</button></div></div>`);
  $('#ahDelCancel').addEventListener('click',()=>{if(onDone)onDone(false);else closeModal();});
  $('#ahDelOk').addEventListener('click',async()=>{
    const b=$('#ahDelOk');b.disabled=true;b.textContent='กำลังลบ…';
    try{
      const r=await call('api_adminDeleteHouse',TOKEN,h.ref);
      if(!r||!r.ok)throw new Error(r&&r.error||'ลบไม่สำเร็จ');
      AH_PENDING.delete(h.id);closeModal();toast('ลบบ้านเลขที่ '+(r.houseNo||h.houseNo)+' แล้ว');
      AH_DATA=null;AD_DATA=null;HM_DATA=null;await loadAdminHouseList(true,true); // แถวในชีตเลื่อน ต้องโหลดรายการใหม่
      if(onDone)onDone(true);
    }catch(err){toast('ลบไม่สำเร็จ: '+(err.message||err));b.disabled=false;b.textContent='ลบบ้านนี้';}
  });
}
(function ahBindTable(){
  const t=$('#ahTable');if(!t)return;
  t.addEventListener('input',e=>{const el=e.target;if(!el.classList||!el.classList.contains('ah-osm-input'))return;
    const h=AH_VISIBLE[Number(el.dataset.i)];if(!h)return;
    AH_PENDING.set(h.id,{item:null,text:el.value});el.dataset.typed='1';ahDropShow(el,true);ahSyncRow(el);});
  t.addEventListener('focusin',e=>{const el=e.target;if(el.classList&&el.classList.contains('ah-osm-input'))ahDropShow(el,el.dataset.typed==='1');});
  t.addEventListener('focusout',e=>{const el=e.target;if(el.classList&&el.classList.contains('ah-osm-input'))setTimeout(()=>{if(document.activeElement!==el)ahDropHide();},160);});
  t.addEventListener('keydown',e=>{const el=e.target;if(!el.classList||!el.classList.contains('ah-osm-input'))return;
    if(e.key==='ArrowDown'){e.preventDefault();if(!AH_DROP_STATE||AH_DROP.hidden)ahDropShow(el,el.dataset.typed==='1');ahMove(1);}
    else if(e.key==='ArrowUp'){e.preventDefault();ahMove(-1);}
    else if(e.key==='Enter'){e.preventDefault();const st=AH_DROP_STATE;if(st&&AH_DROP&&!AH_DROP.hidden){const act=AH_DROP.querySelectorAll('.osm-pick-item')[st.active];if(act)ahChoose(Number(act.dataset.k));else if(st.vis.length===1)ahChoose(0);}else if(!el.closest('tr').querySelector('.ah-osm-actions').hidden)ahSaveRow(Number(el.dataset.i));}
    else if(e.key==='Escape'){ahDropHide();}});
  t.addEventListener('click',e=>{
    const el=e.target.closest('button');
    if(!el){const inp=e.target.closest('.ah-osm-input');if(inp&&(!AH_DROP||AH_DROP.hidden))ahDropShow(inp,inp.dataset.typed==='1');return;}
    const i=Number(el.dataset.i);
    if(el.classList.contains('ah-save'))ahSaveRow(i);
    else if(el.classList.contains('ah-cancel'))ahCancelRow(i);
    else if(el.classList.contains('ah-edit'))ahEditHouse(AH_VISIBLE[i]);
    else if(el.classList.contains('ah-del'))ahDeleteHouse(AH_VISIBLE[i]);
  });
})();
adminOn('#ahSearch','input',()=>{AH_PAGE=0;renderAdminHouses();});
adminOn('#ahUnit','change',()=>{AH_PAGE=0;renderAdminHouses();});
adminOn('#ahTambon','change',()=>{AH_PAGE=0;renderAdminHouses();});
adminOn('#ahMoo','change',()=>{AH_PAGE=0;renderAdminHouses();});
adminOn('#ahStatus','change',()=>{AH_PAGE=0;renderAdminHouses();});
adminOn('#ahExport','click',ahExportExcel);
adminOn('#ahAdd','click',addAdminHouse);

/* ===== หน้าแผนที่จุดพบลูกน้ำ + วงรัศมี 100 เมตร (ใช้ได้ทั้ง อสม. และ admin) ===== */
const LV_R = 100;
function lvRange(){ const d = adminMonthRange(), f = $('#lvFrom'), t = $('#lvTo'); return { from: (f && f.value) || d.from, to: (t && t.value) || d.to }; }
function lvSync(from, to){ lvLast = { from: from, to: to }; const f = $('#lvFrom'), t = $('#lvTo'); if (f) { f.value = from; f.max = to || ''; } if (t) { t.value = to; t.min = from || ''; } }
function lvSetSum(html, isErr){ const el = $('#lvSum'); if (!el) return; el.innerHTML = html; el.classList.toggle('err', !!isErr); if (typeof lvPlaceCtl === 'function') lvPlaceCtl(); }
function lvInitMap(){
  if (lvMap) return;
  if (typeof L === 'undefined') { toast('โหลดแผนที่ไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วรีเฟรช'); return; }
  lvMap = L.map('lvmap', { zoomControl: false, attributionControl: false }).setView([7.47, 100.44], 16);
  const opt = { subdomains: '0123', maxZoom: 21, maxNativeZoom: 20 };
  lvSat = L.tileLayer('https://mt{s}.google.com/vt/lyrs=s&hl=th&x={x}&y={y}&z={z}', opt);
  lvRoad = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=th&x={x}&y={y}&z={z}', opt);
  lvSat.addTo(lvMap);
  lvCircles = L.featureGroup().addTo(lvMap);   // วงรัศมี (อยู่ใต้หมุด)
  lvZone = L.layerGroup().addTo(lvMap);        // บ้านอื่นในรัศมี
  lvPins = L.layerGroup().addTo(lvMap);        // หมุดบ้านที่พบลูกน้ำ
  $('#lvZin').onclick = () => lvMap.zoomIn();
  $('#lvZout').onclick = () => lvMap.zoomOut();
  $('#lvFitBtn').onclick = () => lvFit();
  $('#lvLayerBtn').onclick = () => {
    lvIsSat = !lvIsSat;
    if (lvIsSat) { lvMap.removeLayer(lvRoad); lvSat.addTo(lvMap); } else { lvMap.removeLayer(lvSat); lvRoad.addTo(lvMap); }
    $('#lvLayerBtn').textContent = lvIsSat ? '🛰️' : '🗺️';
  };
  $('#lvCircleBtn').onclick = () => {
    const b = $('#lvCircleBtn'), on = lvMap.hasLayer(lvCircles);
    if (on) lvMap.removeLayer(lvCircles); else lvCircles.addTo(lvMap).bringToBack();
    b.classList.toggle('lvoff', on); b.setAttribute('aria-pressed', String(!on));
    toast(on ? 'ซ่อนวงรัศมี 100 เมตร' : 'แสดงวงรัศมี 100 เมตร');
  };
}
function lvFit(){
  if (!lvMap || !lvCircles) return;
  lvMap.invalidateSize();
  const ls = lvCircles.getLayers();
  if (!ls.length) { toast('ไม่มีจุดที่พบลูกน้ำในช่วงวันที่นี้'); return; }
  lvMap.fitBounds(L.featureGroup(ls).getBounds(), { padding: [40, 40], maxZoom: 18 });
}
function lvPopup(h){
  const part = (icon, label, f, c) => f == null ? '' : `<div class="r">${icon} ${label}: <b style="color:#dc2626">พบ ${adminN(f)}/${adminN(c)} ภาชนะ</b></div>`;
  return `<div class="pop">
    <h4>🏠 ${esc(h.owner)}</h4>
    <div class="r">บ้านเลขที่ ${esc(h.houseNo)}</div>
    <div class="r">หมู่ที่ ${esc(h.moo || '-')}${h.village ? ' · ' + esc(h.village) : ''}</div>
    <div class="r">ตำบล ${esc(h.tambon || '-')}</div>
    <div class="r">หน่วยบริการ ${esc(h.unitName || h.unit || '-')}</div>
    ${USER && USER.role === 'admin' && h.volunteer ? `<div class="r">อสม.: ${esc(h.volunteer)}</div>` : ''}
    <div class="r" style="margin-top:6px;font-weight:600">🦟 ผลสำรวจที่พบลูกน้ำ</div>
    ${part('🏠', 'ภายในบ้าน', h.inFound, h.inCount)}${part('🌳', 'ภายนอกบ้าน', h.outFound, h.outCount)}
    ${(h.types || []).filter(x => !/^[A-Za-z0-9_-]{25,}$/.test(x)).length ? `<div class="r">ภาชนะ: ${h.types.filter(x => !/^[A-Za-z0-9_-]{25,}$/.test(x)).map(esc).join(', ')}</div>` : ''}
    <div class="r" style="color:#81758D">พบล่าสุด ${fmtDT(h.last)} · พบ ${adminN(h.records)} ครั้งในช่วงที่เลือก</div>
    <div class="r" style="margin-top:6px">⭕ รัศมี ${LV_R} ม.: มีบ้านอื่น <b>${adminN(h.neighbors)}</b> หลัง</div>
    <div class="r">พิกัด ${Number(h.lat).toFixed(6)}, ${Number(h.lng).toFixed(6)}</div>
    <div class="r"><a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(h.lat + ',' + h.lng)}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer">🧭 นำทางไปบ้านหลังนี้</a></div>
    ${h.image ? `<img src="${esc(h.image)}" alt="" onerror="this.remove()">` : ''}
  </div>`;
}
function lvZonePopup(z){
  return `<div class="pop"><h4>🏠 ${esc(z[3])}</h4>
    <div class="r">บ้านเลขที่ ${esc(z[2])}</div>
    <div class="r">หมู่ที่ ${esc(z[5] || '-')}${z[6] ? ' · ' + esc(z[6]) : ''}</div>
    <div class="r">ตำบล ${esc(z[7] || '-')}</div>
    <div class="r">หน่วยบริการ ${esc(z[9] || z[8] || '-')}</div>
    <div class="r" style="color:#b45309">อยู่ในรัศมี ${LV_R} ม. ของบ้านที่พบลูกน้ำ</div>
    <div class="r">พิกัด ${Number(z[0]).toFixed(6)}, ${Number(z[1]).toFixed(6)}</div>
    <div class="r"><a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(z[0] + ',' + z[1])}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer">🧭 นำทางไปบ้านหลังนี้</a></div>
  </div>`;
}
function lvPopupOpts(){
  const b = $('#lvBar'), top = b ? b.offsetTop + b.offsetHeight + 12 : 120;
  return { autoPanPaddingTopLeft: [12, top], autoPanPaddingBottomRight: [12, 90], maxHeight: Math.max(180, window.innerHeight - top - 170) };
}
function lvRender(fit){
  if (!lvMap || !lvData) return;
  lvPins.clearLayers(); lvZone.clearLayers(); lvCircles.clearLayers();
  const R = lvData.radius || LV_R;
  const items = lvVisible(), ids = {}; items.forEach(h => { ids[h.id] = 1; });
  const zone = (lvData.zone || []).filter(z => (z[4] || []).some(id => ids[id]));
  zone.forEach(z => {
    L.circleMarker([z[0], z[1]], { radius: 6, color: '#fff', weight: 2, fillColor: '#f59e0b', fillOpacity: .95 })
      .bindPopup(lvZonePopup(z), lvPopupOpts()).addTo(lvZone);
  });
  items.forEach(h => {
    L.circle([h.lat, h.lng], { radius: R, color: '#dc2626', weight: 2, dashArray: '6 4', fillColor: '#ef4444', fillOpacity: .14, interactive: false }).addTo(lvCircles);
    L.marker([h.lat, h.lng], { icon: pinIcon('#dc2626', '⌂') }).bindPopup(() => lvPopup(h), lvPopupOpts()).addTo(lvPins);
  });
  const n = items.length, z = zone.length, all = (lvData.items || []).length;
  lvSetSum(n
    ? `🔴 พบลูกน้ำ <b style="color:#dc2626">${adminN(n)}</b> หลัง${n !== all ? ' (จาก ' + adminN(all) + ')' : ''} · บ้านในรัศมี ${R} ม. <b>${adminN(z)}</b> หลัง<br><span style="font-weight:400;color:#81758D">สำรวจ ${adminN(lvData.surveyed)} จาก ${adminN(lvData.houses)} หลัง</span>`
    : `ไม่พบบ้านที่พบลูกน้ำในช่วงวันที่นี้<br><span style="font-weight:400;color:#81758D">สำรวจ ${adminN(lvData.surveyed)} จาก ${adminN(lvData.houses)} หลัง</span>`);
  if (fit && n) lvFit();
}
async function lvLoad(force){
  if (!TOKEN || !USER) return;
  const range = lvRange(), key = range.from + '|' + range.to;
  if (range.from > range.to) { toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); return; }
  lvInitMap();
  if (!lvMap) return;
  if (!force && lvData && lvKey === key && Date.now() - lvAt < 60000) { lvRender(false); return; }
  if (lvLoading && !force) return lvLoading;
  lvSetSum('กำลังโหลดจุดที่พบลูกน้ำ…');
  const req = call('api_larvaeMap', TOKEN, range.from, range.to);
  lvLoading = req;
  try {
    const r = await req;
    if (!r || !r.ok) throw new Error(r && r.error || 'โหลดข้อมูลไม่สำเร็จ');
    const cur = lvRange(); if (cur.from + '|' + cur.to !== key) return; // เปลี่ยนช่วงวันที่ระหว่างโหลด
    lvData = r; lvKey = key; lvAt = Date.now(); lvFillFilters(); lvRender(true);
  } catch (e) {
    lvSetSum(esc(e.message || e), true);
  } finally { if (lvLoading === req) lvLoading = null; }
}
function lvOpen(){
  lvInitMap();
  if (!lvLast) { const d = adminMonthRange(); lvSync(d.from, d.to); }
  setTimeout(() => { if (lvMap) lvMap.invalidateSize(); }, 80);
  lvLoad(false);
}
['#lvFrom', '#lvTo'].forEach(id => adminOn(id, 'change', function(){
  const d = adminMonthRange(), cur = lvRange(), isFrom = id === '#lvFrom';
  const from = isFrom ? (this.value || d.from) : cur.from, to = isFrom ? cur.to : (this.value || d.to);
  if (from > to) { toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); if (lvLast) lvSync(lvLast.from, lvLast.to); return; }
  lvSync(from, to);
  clearTimeout(lvTimer); lvTimer = setTimeout(() => lvLoad(true), 250);
}));
(function(){ const d = adminMonthRange(); lvSync(d.from, d.to); })();

/* ---- ตัวกรอง หน่วยบริการ > ตำบล > หมู่ที่ ของหน้าจุดพบลูกน้ำ ---- */
function lvMooKey(h){ return h.moo + '|' + h.village; }
function lvVisible(){
  return ((lvData && lvData.items) || []).filter(h => (!LV_F.unit || h.unit === LV_F.unit) && (!LV_F.tambon || h.unit + '|' + h.tambon === LV_F.tambon) && (!LV_F.moo || h.unit + '|' + h.tambon + '|' + lvMooKey(h) === LV_F.moo));
}
function lvPlaceCtl(){ const b = document.querySelector('.lvbar'), c = document.querySelector('.lvctl'); if (b && c) c.style.top = (b.offsetTop + b.offsetHeight + 10) + 'px'; }
function lvFillFilters(){
  const items = (lvData && lvData.items) || [], U = $('#lvFUnit'), T = $('#lvFTambon'), M = $('#lvFMoo'); if (!U || !T || !M) return;
  const uniq = (arr, k) => { const m = {}; arr.forEach(x => { if (!m[k(x)]) m[k(x)] = x; }); return Object.keys(m).map(k => m[k]); };
  const units = uniq(items, h => h.unit), tambons = uniq(items.filter(h => !LV_F.unit || h.unit === LV_F.unit), h => h.unit + '|' + h.tambon);
  const moos = uniq(items.filter(h => (!LV_F.unit || h.unit === LV_F.unit) && (!LV_F.tambon || h.unit + '|' + h.tambon === LV_F.tambon)), h => h.unit + '|' + h.tambon + '|' + lvMooKey(h));
  if (LV_F.unit && !units.some(h => h.unit === LV_F.unit)) LV_F.unit = '';
  const opt = (v, t, sel) => '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(t) + '</option>';
  U.innerHTML = opt('', 'ทุกหน่วยบริการ', !LV_F.unit) + units.map(h => opt(h.unit, h.unit + (h.unitName ? ' · ' + h.unitName : ''), LV_F.unit === h.unit)).join('');
  if (LV_F.tambon && !tambons.some(h => h.unit + '|' + h.tambon === LV_F.tambon)) LV_F.tambon = '';
  T.innerHTML = opt('', 'ทุกตำบล', !LV_F.tambon) + tambons.map(h => { const k = h.unit + '|' + h.tambon; return opt(k, h.tambon, LV_F.tambon === k); }).join('');
  if (LV_F.moo && !moos.some(h => h.unit + '|' + h.tambon + '|' + lvMooKey(h) === LV_F.moo)) LV_F.moo = '';
  M.innerHTML = opt('', 'ทุกหมู่ที่', !LV_F.moo) + moos.map(h => { const k = h.unit + '|' + h.tambon + '|' + lvMooKey(h); return opt(k, 'หมู่ ' + (h.moo || '-') + (h.village ? ' ' + h.village : ''), LV_F.moo === k); }).join('');
  const n = (LV_F.unit ? 1 : 0) + (LV_F.tambon ? 1 : 0) + (LV_F.moo ? 1 : 0), bd = $('#lvFBadge');
  if (bd) { bd.hidden = !n; bd.textContent = String(n); }
}
function lvApplyFilter(){ lvFillFilters(); lvRender(true); lvPlaceCtl(); }
adminOn('#lvFBtn', 'click', () => { const p = $('#lvFPanel'), b = $('#lvFBtn'); if (!p || !b) return; const open = p.hidden; p.hidden = !open; b.setAttribute('aria-expanded', String(open)); lvPlaceCtl(); });
adminOn('#lvFUnit', 'change', function(){ LV_F = { unit: this.value, tambon: '', moo: '' }; lvApplyFilter(); });
adminOn('#lvFTambon', 'change', function(){ const k = this.value; LV_F = { unit: k ? k.split('|')[0] : LV_F.unit, tambon: k, moo: '' }; lvApplyFilter(); });
adminOn('#lvFMoo', 'change', function(){ const k = this.value; if (!k) { LV_F.moo = ''; lvApplyFilter(); return; } const p = k.split('|'); LV_F = { unit: p[0], tambon: p[0] + '|' + p[1], moo: k }; lvApplyFilter(); });
adminOn('#lvFClear', 'click', () => { LV_F = { unit: '', tambon: '', moo: '' }; lvApplyFilter(); });
/* ---- ปุ่มย่อ/ขยายแถบด้านบนของหน้าจุดพบลูกน้ำ ---- */
adminOn('#lvMinBtn', 'click', () => {
  const bar = $('#lvBar'), b = $('#lvMinBtn'); if (!bar || !b) return;
  const min = !bar.classList.contains('lvmin');
  bar.classList.toggle('lvmin', min);
  b.textContent = min ? '▼' : '▲'; b.setAttribute('aria-expanded', String(!min));
  b.setAttribute('aria-label', min ? 'ขยายแถบด้านบน' : 'ย่อแถบด้านบน');
  lvPlaceCtl(); lvRender(false);
});
/* ---- รวมปุ่มเครื่องมือแผนที่ (วงรัศมี/ดูทุกจุด/สลับแผนที่/ซูม) ไว้ในปุ่มย่อ ---- */
adminOn('#lvToolBtn', 'click', () => {
  const b = $('#lvToolBtn'), items = $('#lvToolItems'); if (!b || !items) return;
  const expanded = b.getAttribute('aria-expanded') === 'true';
  b.setAttribute('aria-expanded', String(!expanded));
  b.setAttribute('aria-label', expanded ? 'แสดงเครื่องมือแผนที่' : 'ซ่อนเครื่องมือแผนที่');
  b.textContent = expanded ? '☰' : '✕';
  items.hidden = expanded;
});


/* ===== หน้าประวัติการเช็คชื่อ อสม. (เฉพาะผู้ดูแล) ===== */
let CK_DATA = null, CK_KEY = '', CK_LOADING = null, CK_LAST = null, CK_TIMER = null, CK_F = { unit: '', tambon: '', village: '' };
function ckRange() { const d = adminMonthRange(), f = $('#ckFrom'), t = $('#ckTo'); return { from: (f && f.value) || d.from, to: (t && t.value) || d.to }; }
function ckSync(from, to) { CK_LAST = { from: from, to: to }; const f = $('#ckFrom'), t = $('#ckTo'); if (f) { f.value = from; f.max = to || ''; } if (t) { t.value = to; t.min = from || ''; } }
function ckSet(id, html) { const el = $(id); if (el) el.innerHTML = html; }
function ckDayKey(ms) { return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }); }
function ckTime(ms) { return new Date(ms).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) + ' น.'; }
function ckDayLabel(ms) { return new Date(ms).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
function ckVKey(v) { return v.unit + '|' + v.tambon + '|' + v.moo + '|' + v.village; }
function ckFillFilters() {
  const d = CK_DATA, U = $('#ckFUnit'), T = $('#ckFTambon'), V = $('#ckFVillage'); if (!d || !d.areas || !U || !T || !V) return;
  const A = d.areas;
  if (CK_F.unit && !A.units.some(u => u.code === CK_F.unit)) CK_F.unit = '';
  if (CK_F.tambon && !A.tambons.some(t => t.unit + '|' + t.tambon === CK_F.tambon)) CK_F.tambon = '';
  if (CK_F.village && !A.villages.some(v => ckVKey(v) === CK_F.village)) CK_F.village = '';
  const opt = (v, t, sel) => '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(t) + '</option>';
  U.innerHTML = opt('', 'ทุกหน่วยบริการ', !CK_F.unit) + A.units.map(u => opt(u.code, u.code + (u.name && u.name !== u.code ? ' · ' + u.name : ''), CK_F.unit === u.code)).join('');
  T.innerHTML = opt('', 'ทุกตำบล', !CK_F.tambon) + A.tambons.filter(t => !CK_F.unit || t.unit === CK_F.unit).map(t => { const k = t.unit + '|' + t.tambon; return opt(k, t.tambon, CK_F.tambon === k); }).join('');
  V.innerHTML = opt('', 'ทุกหมู่บ้าน', !CK_F.village) + A.villages.filter(v => (!CK_F.unit || v.unit === CK_F.unit) && (!CK_F.tambon || v.unit + '|' + v.tambon === CK_F.tambon)).map(v => { const k = ckVKey(v); return opt(k, 'หมู่ ' + v.moo + (v.village ? ' ' + v.village : ''), CK_F.village === k); }).join('');
  const n = (CK_F.unit ? 1 : 0) + (CK_F.tambon ? 1 : 0) + (CK_F.village ? 1 : 0), bd = $('#ckFBadge');
  if (bd) { bd.hidden = !n; bd.textContent = String(n); }
}

/* r47: Recover Drive thumbnails only when required; never refetch images that already display. */
const CHECKIN_IMAGE_MEM = new Map();
const CHECKIN_IMAGE_PENDING = new Map();
function checkinImageMarkup(r, cls) {
  const id=String(r.photoId||'').trim(), url=r.photo||'';
  if(!id&&!url)return '<div class="'+cls+' ck-nophoto">ไม่มีรูปที่บันทึกไว้</div>';
  const attrs=' data-photo-id="'+esc(id)+'" data-house-id="'+esc(r.houseId||'')+'" data-owner="'+esc(r.username||(USER&&USER.username)||'')+'" data-time="'+esc(r.time||'')+'"';
  // ให้โหลด thumbnail ตามปกติ (ประหยัด Apps Script quota) และใช้ fallback เฉพาะเมื่อภาพพัง
  return '<a href="'+esc(r.photoFull||url||(id?'https://drive.google.com/file/d/'+id+'/view':'#'))+'" target="_blank" rel="noopener">'
    +'<img class="'+cls+'" loading="lazy" decoding="async" src="'+esc(url||('https://drive.google.com/thumbnail?id='+encodeURIComponent(id)+'&sz=w240'))+'" alt="รูปเช็คชื่อ"'
    +attrs+' onerror="recoverCheckinPhoto(this)"></a>';
}
async function recoverCheckinPhoto(img) {
  if(!img||img.dataset.recovering==='1')return;
  const id=img.dataset.photoId||'', hid=img.dataset.houseId||'',owner=img.dataset.owner||'',time=Number(img.dataset.time);
  img.dataset.recovering='1';img.onerror=null;
  const driveLink=id?'https://drive.google.com/file/d/'+encodeURIComponent(id)+'/view':'';
  function fail(message){
    const box=document.createElement('div');box.className=img.className+' ck-nophoto';
    box.textContent='โหลดรูปไม่ได้';box.title=message;
    const wrap=document.createElement('span');wrap.className='ck-photo-error';wrap.appendChild(box);
    if(driveLink){const link=document.createElement('a');link.href=driveLink;link.target='_blank';link.rel='noopener';link.textContent='เปิดรูป';link.title='เปิดไฟล์ใน Google Drive เพื่อตรวจสอบสิทธิ์';wrap.appendChild(link);}
    const a=img.parentElement;if(a&&a.tagName==='A')a.replaceWith(wrap);else img.replaceWith(wrap);
    console.warn('[MARK] โหลดรูปเช็คชื่อไม่สำเร็จ:',message,'imageId:',id);
  }
  if(!id||!hid||!owner||!Number.isFinite(time)||!time){fail('ข้อมูล imageId / houseId / username / timestamp ไม่ครบ โปรดรีเฟรชข้อมูล');return;}
  const key=owner+'|'+hid+'|'+id+'|'+time;
  try{
    let url=CHECKIN_IMAGE_MEM.get(key);
    if(!url){
      if(!CHECKIN_IMAGE_PENDING.has(key)) CHECKIN_IMAGE_PENDING.set(key,
        call('api_checkinPhotoFallback',TOKEN,id,hid,owner,time).finally(()=>CHECKIN_IMAGE_PENDING.delete(key)));
      const result=await CHECKIN_IMAGE_PENDING.get(key);
      if(!result||!result.ok||!result.data)throw new Error((result&&result.error)||'เซิร์ฟเวอร์ไม่ส่งข้อมูลรูป');
      url='data:'+result.mime+';base64,'+result.data;
      if(CHECKIN_IMAGE_MEM.size>=24)CHECKIN_IMAGE_MEM.delete(CHECKIN_IMAGE_MEM.keys().next().value);
      CHECKIN_IMAGE_MEM.set(key,url);
    }
    img.onerror=()=>fail('ข้อมูลรูปจาก API แสดงไม่ได้');img.onload=()=>{img.dataset.recovering='0';};img.src=url;
    const a=img.parentElement;if(a&&a.tagName==='A')a.href=url;
  }catch(err){fail(String(err&&err.message||err));}
}
function ckItem(r) {
  const place = 'บ้านเลขที่ ' + esc(r.houseNo || '-') + (r.moo && r.moo !== '-' ? ' · หมู่ ' + esc(r.moo) : '') + (r.village ? ' ' + esc(r.village) : '') + (r.tambon ? ' · ต.' + esc(r.tambon) : '');
  const far = Number(r.distance) > (Number(MAXD) || 15);
  const thumb = checkinImageMarkup(r,'ck-th');
  const map = (r.lat || r.lng) ? '<span class="ck-chip"><a href="https://www.google.com/maps?q=' + encodeURIComponent(r.lat + ',' + r.lng) + '" target="_blank" rel="noopener">📍 ดูแผนที่</a></span>' : '';
  return '<div class="ck-item">' + thumb + '<div class="ck-b">'
    + '<div class="ck-t"><b>' + esc(r.name || r.username) + '</b><span>' + esc(ckTime(r.time)) + '</span></div>'
    + '<div class="ck-s">' + place + '<br>เจ้าของบ้าน: ' + esc(r.owner || '-') + '</div>'
    + '<div class="ck-chips"><span class="ck-chip ' + (far ? 'warn' : 'ok') + '">ห่างบ้าน ' + Number(r.distance || 0).toLocaleString('th-TH') + ' ม.</span>'
    + '<span class="ck-chip">GPS ±' + Number(r.accuracy || 0).toLocaleString('th-TH') + ' ม.</span>' + map + '</div>'
    + '</div></div>';
}
function renderCheckins() {
  const d = CK_DATA; if (!d || !$('#ckCards')) return;
  ckFillFilters();
  ckSet('#ckScope', adminScope(d));
  const s = d.summary || {};
  ckSet('#ckCards', [adminCard('ครั้งเช็คชื่อ', adminN(s.checkins), 'ครั้ง'), adminCard('อสม. ที่เช็คชื่อ', adminN(s.volunteers), 'คน'),
    adminCard('บ้านที่เยี่ยม', adminN(s.houses), 'หลัง'), adminCard('ระยะห่างเฉลี่ย', s.avgDistance == null ? '—' : Number(s.avgDistance).toLocaleString('th-TH'), 'เมตร')].join(''));
  ckSet('#ckNote', d.truncated ? 'ส่งออก CSV ได้ ' + adminN(d.limit) + ' รายการล่าสุดจากทั้งหมด ' + adminN(d.total) + ' รายการ — กรุณาเลือกตัวกรองพื้นที่หรือลดช่วงวันที่เพื่อส่งออกให้ครบ' : '');
}
function ckKey() { const r = ckRange(); return CK_F.unit + '~' + CK_F.tambon + '~' + CK_F.village + '|' + r.from + '|' + r.to; }
async function loadCheckins(force) {
  if (!USER || USER.role !== 'admin') return;
  if (!$('#ckCards')) { toast('เวอร์ชันหน้าเว็บไม่ตรงกับสคริปต์ กรุณาอัปเดต Index.html และ Appbundle.gs พร้อมกัน'); return; }
  const range = ckRange(), key = ckKey();
  if (range.from > range.to) { toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); return; }
  if (!force && CK_DATA && CK_KEY === key) { renderCheckins(); return; }
  if (CK_LOADING && !force) return CK_LOADING;
  ckSet('#ckCards', '<div class="ad-note" style="padding:14px">กำลังโหลดข้อมูล…</div>');
  const request = (force?callFresh:call)('api_adminCheckins', TOKEN, CK_F.unit, CK_F.tambon, CK_F.village, range.from, range.to);
  CK_LOADING = request;
  try {
    const r = await request;
    if (!r || !r.ok) throw new Error((r && r.error) || 'โหลดข้อมูลไม่สำเร็จ');
    if (ckKey() !== key) return; // ระหว่างโหลดมีการเปลี่ยนตัวกรอง
    CK_DATA = r; CK_KEY = key; renderCheckins();
  } catch (e) {
    ckSet('#ckCards', '<div class="ad-note" style="padding:14px;color:#b91c1c">' + esc(e.message || e) + '</div>');
  } finally { if (CK_LOADING === request) CK_LOADING = null; }
}
function ckExport() {
  const rows = (CK_DATA && CK_DATA.items) || [];
  if (!rows.length) { toast('ไม่มีข้อมูลให้ส่งออก'); return; }
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const head = ['วันที่', 'เวลา', 'username', 'ชื่อ อสม.', 'ตำบล', 'บ้านเลขที่', 'หมู่', 'หมู่บ้าน', 'เจ้าของบ้าน', 'ระยะห่าง(ม.)', 'ความแม่นยำ GPS(ม.)', 'lat', 'lng', 'ลิงก์รูป'];
  const lines = [head].concat(rows.map(r => [ckDayKey(r.time), new Date(r.time).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false }),
    r.username, r.name, r.tambon, r.houseNo, r.moo, r.village, r.owner, r.distance, r.accuracy, r.lat, r.lng, r.photoFull || ''])).map(a => a.map(q).join(','));
  const rg = ckRange(), blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ประวัติเช็คชื่อ_' + rg.from + '_' + rg.to + '.csv';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
}
function ckReload() { clearTimeout(CK_TIMER); CK_TIMER = setTimeout(() => { loadCheckins(true); loadCkWeeks(true); }, 150); }
function ckOnRange(el) {
  const d = adminMonthRange(), isFrom = el.id === 'ckFrom', cur = ckRange();
  const from = isFrom ? (el.value || d.from) : cur.from, to = isFrom ? cur.to : (el.value || d.to);
  if (from > to) { toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด'); ckSync(CK_LAST.from, CK_LAST.to); return; }
  ckSync(from, to); ckReload();
}
adminOn('#ckFrom', 'change', function () { ckOnRange(this); });
adminOn('#ckTo', 'change', function () { ckOnRange(this); });
adminOn('#ckFUnit', 'change', function () { CK_F = { unit: this.value, tambon: '', village: '' }; ckFillFilters(); ckReload(); });
adminOn('#ckFTambon', 'change', function () { const k = this.value; CK_F = { unit: k ? k.split('|')[0] : CK_F.unit, tambon: k, village: '' }; ckFillFilters(); ckReload(); });
adminOn('#ckFVillage', 'change', function () { const k = this.value; if (!k) { CK_F.village = ''; } else { const p = k.split('|'); CK_F = { unit: p[0], tambon: p[0] + '|' + p[1], village: k }; } ckFillFilters(); ckReload(); });
adminOn('#ckFBtn', 'click', function () { const p = $('#ckFPanel'); if (!p) return; const open = p.hidden; p.hidden = !open; this.setAttribute('aria-expanded', String(open)); });
adminOn('#ckFClear', 'click', function () { CK_F = { unit: '', tambon: '', village: '' }; ckFillFilters(); ckReload(); });
adminOn('#ckExport', 'click', ckExport);
/* ---- สรุปเช็คชื่อรายสัปดาห์ (สัปดาห์ที่ 1-4): อสม. ที่เช็คชื่อแล้ว / ยังไม่เช็คชื่อ ---- */
let CKW = null, CKW_KEY = '', CKW_OPEN = {}, CKW_VOPEN = {}, CKW_HIST = {};
function ckwMonth() { const el = $('#ckWMonth'); return (el && el.value) || adminMonthRange().from.slice(0, 7); }
function ckwKey() { return CK_F.unit + '~' + CK_F.tambon + '~' + CK_F.village + '|' + ckwMonth(); }
function ckwRangeText(w) {
  const m = new Date(w.fromDate + 'T12:00:00+07:00').toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', month: 'long', year: 'numeric' });
  return 'วันที่ ' + Number(w.fromDate.slice(8)) + '-' + Number(w.toDate.slice(8)) + ' ' + m;
}
function ckwThumb(r) { return checkinImageMarkup(r,'ck-th'); }
function ckNav(r) {
  const la = Number(r.hLat) || Number(r.lat) || 0, ln = Number(r.hLng) || Number(r.lng) || 0;
  if (!la && !ln) return '';
  return '<span class="ck-chip"><a href="https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(la + ',' + ln) + '&travelmode=driving" target="_blank" rel="noopener">🧭 นำทางไปบ้าน</a></span>';
}
function ckwItem(r) {
  const dt = new Date(r.time).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + ckTime(r.time);
  const far = Number(r.distance) > (Number(MAXD) || 15);
  return '<div class="ck-item">' + ckwThumb(r) + '<div class="ck-b">'
    + '<div class="ck-t"><b>' + esc(dt) + '</b></div>'
    + '<div class="ck-s">บ้านเลขที่ ' + esc(r.houseNo || '-') + (r.moo && r.moo !== '-' ? ' · หมู่ ' + esc(r.moo) : '') + (r.village ? ' ' + esc(r.village) : '') + '<br>เจ้าของบ้าน: ' + esc(r.owner || '-') + '</div>'
    + '<div class="ck-chips"><span class="ck-chip ' + (far ? 'warn' : 'ok') + '">ห่างบ้าน ' + Number(r.distance || 0).toLocaleString('th-TH') + ' ม.</span>' + ckNav(r) + '</div>'
    + '</div></div>';
}
/* r82: สรุปจำนวนบ้านที่ อสม. ดูแล และจำนวนครั้งเช็คชื่อของแต่ละบ้าน */
function ckwHouseSummary(h) {
  const hs = h.houses || []; if (!hs.length) return '';
  const rows = hs.map(x => '<div class="ckw-hr' + (x.count ? '' : ' zero') + '"><span>บ้านเลขที่ ' + esc(x.houseNo || '-') + (x.moo && x.moo !== '-' ? ' · หมู่ ' + esc(x.moo) : '') + (x.village ? ' ' + esc(x.village) : '') + '</span><b>' + adminN(x.count) + ' ครั้ง</b></div>').join('');
  return '<div class="ckw-sum"><div class="ckw-sumh"><span>ดูแล <b>' + adminN(h.totalHouses) + '</b> หลัง</span><span>เช็คชื่อแล้ว <b>' + adminN(h.visitedHouses) + '</b> หลัง</span><span>รวม <b>' + adminN(h.total) + '</b> ครั้ง</span></div>'
    + '<details class="ckw-hd"><summary>ดูจำนวนครั้งรายบ้าน (' + adminN(hs.length) + ' หลัง)</summary>' + rows + '</details></div>';
}
function ckwHist(h) {
  if (!h) return '<div class="ad-note" style="padding:8px">กำลังโหลดประวัติ…</div>';
  if (h.error) return '<div class="ad-note" style="padding:8px;color:#b91c1c">' + esc(h.error) + '</div>';
  if (!h.items.length && !(h.houses && h.houses.length)) return '<div class="ad-note" style="padding:8px">ไม่พบประวัติการเช็คชื่อ</div>';
  return ckwHouseSummary(h) + h.items.map(ckwItem).join('') + (h.truncated ? '<div class="ad-note">แสดง ' + adminN(h.limit) + ' รายการล่าสุดจากทั้งหมด ' + adminN(h.total) + ' รายการ</div>' : '');
}
/* r85: ครบ = เช็คชื่อบ้านที่ดูแลครบทุกหลังในสัปดาห์นั้น */
function ckwFull(v) { return Number(v.houses) > 0 && Number(v.visitedHouses) >= Number(v.houses); }
function ckwList(w, kind) {
  if (kind === 'not') {
    if (!w.notDone.length) return '<div class="ad-note" style="padding:8px">ทุกคนเช็คชื่อแล้วในสัปดาห์นี้ 🎉</div>';
    return w.notDone.map(v => '<div class="ckw-nv"><b>' + esc(v.name) + '</b><small>ต.' + esc(v.tambon) + ' · ' + esc(v.unitName) + ' · ดูแล ' + adminN(v.houses || 0) + ' หลัง' + (v.reason ? ' · ' + esc(v.reason) : '') + '</small></div>').join('');
  }
  const list = w.done.filter(v => ckwFull(v) === (kind === 'full'));
  if (!list.length) return '<div class="ad-note" style="padding:8px">' + (kind === 'full' ? 'ยังไม่มี อสม. ที่เช็คชื่อบ้านครบในสัปดาห์นี้' : 'ไม่มี อสม. ที่เช็คชื่อบ้านยังไม่ครบในสัปดาห์นี้') + '</div>';
  return list.map(v => {
    const key = w.n + '|' + v.username, open = !!CKW_VOPEN[key];
    return '<div class="ckw-v"><button type="button" class="ckw-vb" data-w="' + w.n + '" data-u="' + esc(v.username) + '" aria-expanded="' + open + '">'
      + '<span><b>' + esc(v.name) + '</b><small>ต.' + esc(v.tambon) + ' · ' + esc(v.unitName) + '</small>'
      + '<small class="ckw-hs">ดูแล ' + adminN(v.houses || 0) + ' หลัง · เช็คชื่อแล้ว ' + adminN(v.visitedHouses || 0) + ' หลัง' + (kind === 'part' ? ' · เหลือ ' + adminN(Math.max(0, (v.houses || 0) - (v.visitedHouses || 0))) + ' หลัง' : '') + '</small></span>'
      + '<em>' + adminN(v.count) + ' ครั้ง<br>' + adminN(v.days) + ' วัน</em><i aria-hidden="true">▼</i></button>'
      + (open ? '<div class="ckw-vh">' + ckwHist(CKW_HIST[key]) + '</div>' : '') + '</div>';
  }).join('');
}
function renderCkWeeks() {
  const d = CKW, box = $('#ckWeeks'); if (!d || !box) return;
  box.innerHTML = '<div class="ad-note">อสม. ตามฐานข้อมูลในพื้นที่ที่เลือก ' + adminN(d.total) + ' คน · ดูแลบ้านรวม ' + adminN(d.totalHouses || 0) + ' หลัง · แตะตัวเลขเพื่อดูรายชื่อ และแตะชื่อ อสม. เพื่อดูประวัติเช็คชื่อรายวัน</div>'
    + d.weeks.map(w => {
      const o = CKW_OPEN[w.n] || '';
      return '<div class="ckw-card"><div class="ckw-h"><b>สัปดาห์ที่ ' + w.n + '</b><small>' + esc(ckwRangeText(w)) + '</small></div>'
        + '<div class="ckw-btns">'
        + '<button type="button" class="ckw-b ok' + (o === 'full' ? ' on' : '') + '" data-w="' + w.n + '" data-k="full"><b>' + adminN(w.done.filter(ckwFull).length) + '</b><span>เช็คชื่อบ้านครบแล้ว (คน)</span></button>'
        + '<button type="button" class="ckw-b part' + (o === 'part' ? ' on' : '') + '" data-w="' + w.n + '" data-k="part"><b>' + adminN(w.done.filter(v => !ckwFull(v)).length) + '</b><span>เช็คชื่อบ้านยังไม่ครบ (คน)</span></button>'
        + '<button type="button" class="ckw-b no' + (o === 'not' ? ' on' : '') + '" data-w="' + w.n + '" data-k="not"><b>' + adminN(w.notDone.length) + '</b><span>ยังไม่เช็คชื่อ (คน)</span></button>'
        + '</div>' + (o ? '<div class="ckw-list">' + ckwList(w, o) + '</div>' : '') + '</div>';
    }).join('');
}
async function ckwLoadHist(w, u) {
  const key = w.n + '|' + u; if (CKW_HIST[key]) return;
  try {
    const r = await call('api_adminCheckinUser', TOKEN, u, w.fromDate, w.toDate);
    if (!r || !r.ok) throw new Error((r && r.error) || 'โหลดประวัติไม่สำเร็จ');
    CKW_HIST[key] = { items: r.items || [], truncated: !!r.truncated, total: r.total, limit: r.limit,
      houses: r.houses || [], totalHouses: r.totalHouses || 0, visitedHouses: r.visitedHouses || 0 };
  } catch (e) { CKW_HIST[key] = { error: e.message || String(e) }; }
  renderCkWeeks();
}
async function loadCkWeeks(force) {
  if (!USER || USER.role !== 'admin') return;
  const box = $('#ckWeeks'); if (!box) return;
  const key = ckwKey();
  if (!force && CKW && CKW_KEY === key) { renderCkWeeks(); return; }
  box.innerHTML = '<div class="ad-note" style="padding:14px">กำลังโหลดสรุปรายสัปดาห์…</div>';
  try {
    const r = await (force?callFresh:call)('api_adminCheckinWeeks', TOKEN, CK_F.unit, CK_F.tambon, CK_F.village, ckwMonth());
    if (!r || !r.ok) throw new Error((r && r.error) || 'โหลดสรุปรายสัปดาห์ไม่สำเร็จ');
    if (ckwKey() !== key) return; // ระหว่างโหลดมีการเปลี่ยนตัวกรอง/เดือน
    CKW = r; CKW_KEY = key; CKW_OPEN = {}; CKW_VOPEN = {}; CKW_HIST = {}; renderCkWeeks();
  } catch (e) {
    box.innerHTML = '<div class="ad-note" style="padding:14px;color:#b91c1c">' + esc(e.message || e) + '</div>';
  }
}
adminOn('#ckWMonth', 'change', function () { loadCkWeeks(true); });
adminOn('#ckWeeks', 'click', function (ev) {
  const b = ev.target.closest('.ckw-b');
  if (b) { const n = b.dataset.w; CKW_OPEN[n] = CKW_OPEN[n] === b.dataset.k ? '' : b.dataset.k; renderCkWeeks(); return; }
  const v = ev.target.closest('.ckw-vb');
  if (v && CKW) {
    const w = CKW.weeks.filter(x => String(x.n) === v.dataset.w)[0]; if (!w) return;
    const key = w.n + '|' + v.dataset.u; CKW_VOPEN[key] = !CKW_VOPEN[key]; renderCkWeeks();
    if (CKW_VOPEN[key]) ckwLoadHist(w, v.dataset.u);
  }
});
(function () { const el = $('#ckWMonth'); if (el) el.value = adminMonthRange().from.slice(0, 7); })();
(function () { const r = adminMonthRange(); ckSync(r.from, r.to); })();

console.info("MARK.SATHINGPHRA frontend build:", window.__MARK_ADMIN_APP_VERSION__);


/* r39: Show explicit cues when more mobile navigation items are offscreen. */
(function initNavigationOverflowCues(){
  const root=document.querySelector('#main');
  const nav=root && root.querySelector('.nav');
  if(!root || !nav || root.querySelector('.nav-hint'))return;
  function makeCue(direction,label){
    const b=document.createElement('button'); b.type='button';
    b.className='nav-hint nav-hint-'+direction;
    b.setAttribute('aria-label',label);
    b.setAttribute('title',label);
    b.innerHTML= direction==='right'
      ? '<span>เมนูอื่น</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg><span>ย้อนเมนู</span>';
    b.addEventListener('click',()=>nav.scrollBy({left:(direction==='right'?1:-1)*Math.max(160,nav.clientWidth*.65),behavior:'smooth'}));
    root.appendChild(b);return b;
  }
  const right=makeCue('right','เลื่อนไปดูเมนูถัดไป');
  const left=makeCue('left','เลื่อนกลับไปดูเมนูก่อนหน้า');
  let pending=false;
  function update(){
    if(pending)return;pending=true;
    requestAnimationFrame(()=>{
      pending=false;
      const mobile=window.innerWidth<900 && getComputedStyle(root).display!=='none';
      const max=Math.max(0,nav.scrollWidth-nav.clientWidth);
      const overflow=mobile && max>8;
      right.dataset.visible=String(overflow && nav.scrollLeft<max-5);
      left.dataset.visible=String(overflow && nav.scrollLeft>5);
    });
  }
  nav.addEventListener('scroll',update,{passive:true});
  window.addEventListener('resize',update,{passive:true});
  const mo=new MutationObserver(update);
  mo.observe(nav,{attributes:true,subtree:true,attributeFilter:['style','class']});
  mo.observe(root,{attributes:true,attributeFilter:['style','class']});
  update();requestAnimationFrame(update);
})();


/* ===== r56: Admin house map — same look as the volunteer map, pins coloured by village no., edit button ===== */
let HM_DATA=null, HM_LOADING=null, HM_MAP=null, HM_POINTS=null, HM_MOO='', HM_LABELS=false, HM_ME=null;
const HM_PALETTE=['#e11d48','#2563eb','#16a34a','#f59e0b','#7c3aed','#0891b2','#ea580c','#db2777','#65a30d','#0d9488','#4f46e5','#b45309','#9333ea','#0284c7','#be123c','#15803d'];
function hmMooKey(h){const m=String(h.moo==null?'':h.moo).trim();return m;}
function hmColor(h){
  const m=hmMooKey(h),n=parseInt(m,10);
  if(!m||!isFinite(n)||n<1)return '#6b7280';
  return HM_PALETTE[(n-1)%HM_PALETTE.length];
}
function hmInit(){
  if(HM_MAP)return true;
  if(typeof L==='undefined'){$('#hmShown').textContent='ไม่พบ Leaflet กรุณาตรวจสอบอินเทอร์เน็ต';return false;}
  HM_MAP=L.map('houseAdminMap',{zoomControl:false,attributionControl:false}).setView([7.47,100.44],14);
  const opt={subdomains:'0123',maxZoom:21,maxNativeZoom:20};
  const sat=L.tileLayer('https://mt{s}.google.com/vt/lyrs=s&hl=th&x={x}&y={y}&z={z}',opt);
  const lab=L.tileLayer('https://mt{s}.google.com/vt/lyrs=h&hl=th&x={x}&y={y}&z={z}',Object.assign({pane:'overlayPane'},opt));
  const road=L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=th&x={x}&y={y}&z={z}',opt);
  let isSat=true,placeOn=ls.get('plc')!=='0';sat.addTo(HM_MAP);
  const applyPlace=()=>{
    $('#hmPlace').classList.toggle('lblon',placeOn);
    if(isSat&&placeOn){if(!HM_MAP.hasLayer(lab))lab.addTo(HM_MAP);}else if(HM_MAP.hasLayer(lab))HM_MAP.removeLayer(lab);
  };
  applyPlace();
  $('#hmLayer').onclick=()=>{
    isSat=!isSat;
    if(isSat){HM_MAP.removeLayer(road);sat.addTo(HM_MAP);}else{HM_MAP.removeLayer(sat);road.addTo(HM_MAP);}
    $('#hmLayer').textContent=isSat?'🛰️':'🗺️';applyPlace();
  };
  $('#hmPlace').onclick=()=>{
    if(!isSat){toast('แผนที่ถนนมีชื่อสถานที่ในตัว สลับเป็นดาวเทียมเพื่อปิดชื่อ');return;}
    placeOn=!placeOn;ls.set('plc',placeOn?'1':'0');applyPlace();
    toast(placeOn?'เปิดชื่อสถานที่':'ปิดชื่อสถานที่');
  };
  $('#hmLabel').onclick=()=>{
    HM_LABELS=!HM_LABELS;$('#hmLabel').classList.toggle('lblon',HM_LABELS);hmRender(false);
    toast(HM_LABELS?'แสดงเลขที่บ้านบนหมุด':'ซ่อนเลขที่บ้าน');
  };
  const tg=$('#hmTools'),items=$('#hmToolItems');
  tg.onclick=()=>{
    const expanded=tg.getAttribute('aria-expanded')==='true';
    tg.setAttribute('aria-expanded',String(!expanded));
    tg.setAttribute('aria-label',expanded?'แสดงเครื่องมือแผนที่':'ซ่อนเครื่องมือแผนที่');
    tg.textContent=expanded?'☰':'✕';items.hidden=expanded;
  };
  $('#hmZin').onclick=()=>HM_MAP.zoomIn();
  $('#hmZout').onclick=()=>HM_MAP.zoomOut();
  $('#hmLoc').onclick=()=>{
    if(!navigator.geolocation){toast('อุปกรณ์นี้ไม่รองรับ GPS');return;}
    toast('กำลังหาตำแหน่ง…');
    navigator.geolocation.getCurrentPosition(p=>{
      const ll=[p.coords.latitude,p.coords.longitude];
      if(HM_ME)HM_ME.setLatLng(ll);
      else HM_ME=L.circleMarker(ll,{radius:8,weight:3,color:'#fff',fillColor:'#2563eb',fillOpacity:1}).addTo(HM_MAP);
      HM_MAP.setView(ll,Math.max(HM_MAP.getZoom(),18));
    },err=>toast('ระบุตำแหน่งไม่ได้: '+(err.message||'ตรวจสอบสิทธิ์ GPS')),{enableHighAccuracy:true,timeout:15000,maximumAge:0});
  };
  $('#hmFBtn').onclick=()=>{
    const p=$('#hmFPanel'),open=p.hidden;p.hidden=!open;$('#hmFBtn').setAttribute('aria-expanded',String(open));
  };
  HM_POINTS=hmMakeGroup().addTo(HM_MAP);
  return true;
}
/* r57: หมุดแบบกลุ่ม (cluster) วงกลมเขียว/เหลือง/ส้ม พร้อมตัวเลข */
function hmClusterIcon(cluster){
  const n=cluster.getChildCount();
  const cls=n<10?'hmc-s':n<100?'hmc-m':'hmc-l';
  const size=n<10?40:n<100?44:n<1000?50:56;
  const core=size-10;
  return L.divIcon({
    html:'<div class="hmc-halo"><div class="hmc-core" style="width:'+core+'px;height:'+core+'px">'+n.toLocaleString('th-TH')+'</div></div>',
    className:'hm-cluster '+cls,iconSize:L.point(size,size)
  });
}
function hmMakeGroup(){
  if(typeof L.markerClusterGroup!=='function')return L.layerGroup();
  return L.markerClusterGroup({
    iconCreateFunction:hmClusterIcon,
    showCoverageOnHover:false,
    spiderfyOnMaxZoom:true,
    zoomToBoundsOnClick:true,
    removeOutsideVisibleBounds:true,
    maxClusterRadius:60,
    disableClusteringAtZoom:19,
    chunkedLoading:true
  });
}
function hmField(id){return String($(id)?.value||'').trim();}
function hmBaseFiltered(upto){
  if(!HM_DATA)return [];
  const unit=hmField('#hmUnit'),tambon=hmField('#hmTambon'),village=hmField('#hmVillage');
  return HM_DATA.houses.filter(h=>(!unit||h.unit===unit)
    &&(upto<1||!tambon||String(h.tambon||'')===tambon)
    &&(upto<2||!village||String(h.village||'')===village));
}
function hmSetOptions(id,vals,emptyText){
  const el=$(id),previous=el.value;
  el.replaceChildren();const base=document.createElement('option');base.value='';base.textContent=emptyText;el.append(base);
  [...new Set(vals.map(v=>String(v||'').trim()).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,'th',{numeric:true})).forEach(v=>{
      const option=document.createElement('option');option.value=v;option.textContent=v;el.append(option);
    });
  el.value=[...el.options].some(o=>o.value===previous)?previous:'';
}
function hmRefreshFilters(changed){
  if(!HM_DATA)return;
  if(changed==='unit'){$('#hmTambon').value='';$('#hmVillage').value='';$('#hmVolunteer').value='';}
  if(changed==='tambon'){$('#hmVillage').value='';$('#hmVolunteer').value='';}
  if(changed==='village')$('#hmVolunteer').value='';
  if(changed!=='data')HM_MOO='';
  hmSetOptions('#hmTambon',hmBaseFiltered(0).map(h=>h.tambon),'ทุกตำบล');
  hmSetOptions('#hmVillage',hmBaseFiltered(1).map(h=>h.village),'ทุกหมู่บ้าน');
  hmSetOptions('#hmVolunteer',hmBaseFiltered(2).map(h=>h.volunteer),'อสม. ทุกคน');
  hmRender(true);
}
/* รายการที่ผ่านตัวกรองทั้งหมด ยกเว้นตัวกรองหมู่ที่ (ใช้สร้างคำอธิบายสี) */
function hmFilterNoMoo(){
  if(!HM_DATA)return [];
  const q=hmField('#hmSearch').toLocaleLowerCase('th'),volunteer=hmField('#hmVolunteer');
  return hmBaseFiltered(2).filter(h=>(!volunteer||String(h.volunteer||'')===volunteer)
    &&(!q||[h.id,h.unit,h.moo,h.village,h.houseNo,h.owner,h.volunteer,h.tambon]
      .join(' ').toLocaleLowerCase('th').includes(q)));
}
function hmFilter(){
  const list=hmFilterNoMoo();
  return HM_MOO===''?list:list.filter(h=>hmMooKey(h)===(HM_MOO==='-'?'':HM_MOO));
}
function hmPopupHtml(h){
  const members=h.members!=null&&h.members!==''?h.members:'-';
  return `<div class="pop">
    <button class="btn ghost" style="margin:0 0 8px" onclick="hmEdit('${esc(h.id)}')">✏️ แก้ไขข้อมูลบ้าน</button>
    <h4>🏠 ${esc(h.owner||'-')}</h4>
    <div class="r">บ้านเลขที่ ${esc(h.houseNo||'-')}${h.moo?' · หมู่ที่ '+esc(h.moo):''}</div>
    ${h.village?`<div class="r">${esc(h.village)}</div>`:''}
    <div class="r">สมาชิกในบ้านทั้งหมด <b>${esc(members)}</b> คน</div>
    <div class="r">หน่วยบริการ: ${esc(h.unit)}${h.tambon?' · ตำบล'+esc(h.tambon):''}</div>
    <div class="r">อสม. ผู้ดูแล: ${esc(h.volunteer||'-')}</div>
    <div class="r">รหัสบ้าน: ${esc(h.id)}</div>
    <div class="r"><a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(h.lat+','+h.lng)}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer">🧭 นำทางไปบ้านหลังนี้</a></div>
    ${h.image?`<img src="${esc(h.image)}" alt="" onerror="this.remove()">`:''}
  </div>`;
}
function hmRenderLegend(){
  const box=$('#hmLegend');if(!box)return;
  const counts={};
  hmFilterNoMoo().forEach(h=>{const k=hmMooKey(h)||'-';counts[k]=(counts[k]||0)+1;});
  const keys=Object.keys(counts).sort((a,b)=>a==='-'?1:b==='-'?-1:a.localeCompare(b,'th',{numeric:true}));
  if(!keys.length){box.hidden=true;box.innerHTML='';return;}
  box.hidden=false;
  box.innerHTML='<div class="hml-t">สีหมุดตามหมู่ที่ <small>(แตะเพื่อกรอง)</small></div>'+keys.map(k=>{
    const color=hmColor({moo:k==='-'?'':k});
    return `<button type="button" class="hml-i${HM_MOO===k?' on':''}" data-moo="${esc(k)}"><i class="dot" style="background:${color}"></i>${k==='-'?'ไม่ระบุหมู่':'หมู่ '+esc(k)} <b>${counts[k].toLocaleString('th-TH')}</b></button>`;
  }).join('');
}
function hmRender(fit){
  if(!HM_DATA||!hmInit())return;
  HM_POINTS.clearLayers();const list=hmFilter(),bounds=[],markersToAdd=[];
  list.forEach(h=>{
    const m=L.marker([h.lat,h.lng],{icon:pinIcon(hmColor(h),'⌂'),keyboard:false});
    m.bindPopup(()=>hmPopupHtml(h),{closeButton:true});
    if(HM_LABELS)m.bindTooltip(String(h.houseNo||'-'),{permanent:true,direction:'top',offset:[0,-26],className:'hm-tip'});
    markersToAdd.push(m);bounds.push([h.lat,h.lng]);
  });
  if(typeof HM_POINTS.addLayers==='function')HM_POINTS.addLayers(markersToAdd);
  else markersToAdd.forEach(m=>m.addTo(HM_POINTS));
  hmRenderLegend();
  $('#hmShown').textContent='แสดง '+list.length.toLocaleString('th-TH')+' หลัง'+(list.length?'':' · ไม่พบพิกัดที่ตรงกับตัวกรอง');
  setTimeout(()=>{
    if(!HM_MAP)return;HM_MAP.invalidateSize();
    if(fit&&bounds.length)HM_MAP.fitBounds(bounds,{padding:[50,80],maxZoom:18});
  },70);
}
async function loadAdminHouseMap(force){
  if(!USER||USER.role!=='admin')return;
  if(!force&&HM_DATA){hmRender(false);setTimeout(()=>HM_MAP&&HM_MAP.invalidateSize(),60);return;}
  if(HM_LOADING)return HM_LOADING;
  hmInit();
  $('#hmShown').textContent='กำลังอ่านพิกัดบ้าน…';
  HM_LOADING=(async()=>{
    try{
      const r=await (force?callFresh:call)('api_adminHouseMap',TOKEN);
      if(!r||!r.ok)throw new Error(r&&r.error||'โหลดพิกัดไม่สำเร็จ');
      HM_DATA=r;
      $('#hmScope').textContent=r.allUnits?'สิทธิ์ผู้ดูแล 00857 · แสดงข้อมูลทุกหน่วยบริการ':
        'สิทธิ์ผู้ดูแล '+r.unitCode+' · เฉพาะหน่วยบริการของท่าน';
      $('#hmTotal').textContent='บ้านทั้งหมด: '+r.counts.houses.toLocaleString('th-TH');
      $('#hmValid').textContent='มีพิกัด: '+r.counts.withCoords.toLocaleString('th-TH');
      $('#hmMissing').textContent='ไม่มีพิกัด: '+r.counts.withoutCoords.toLocaleString('th-TH');
      hmSetOptions('#hmUnit',r.houses.map(h=>h.unit),r.allUnits?'ทุกหน่วยบริการ':'หน่วยบริการของท่าน');
      hmRefreshFilters('data');
    }catch(e){$('#hmShown').textContent='โหลดพิกัดไม่สำเร็จ: '+String(e&&e.message||e);}
    finally{HM_LOADING=null;}
  })();return HM_LOADING;
}
/* แก้ไขข้อมูลบ้านจากแผนที่ (ผู้ดูแลระบบ) */
function hmEdit(id){
  const h=HM_DATA&&HM_DATA.houses.find(x=>String(x.id)===String(id));
  if(!h){toast('ไม่พบข้อมูลบ้าน');return;}
  if(HM_MAP)HM_MAP.closePopup();
  const field=(fid,label,value,other='',required=false)=>`<label>${esc(label)}<input id="${fid}" value="${esc(value==null?'':value)}" ${required?'required':''} ${other} autocomplete="off"></label>`;
  showModal(`<form class="admin-add-form" id="hmEditForm"><h3>✏️ แก้ไขข้อมูลบ้านเลขที่ ${esc(h.houseNo||'-')}</h3><p>รหัสบ้าน ${esc(h.id)} · หน่วยบริการ ${esc(h.unit)}${h.volunteer?' · อสม. '+esc(h.volunteer):''}</p><div class="add-grid">
    ${field('ahAMoo','หมู่ที่',h.moo,'inputmode="numeric"')}
    ${field('ahANo','บ้านเลขที่',h.houseNo,'',true)}
    ${field('ahAOwner','ชื่อเจ้าของบ้าน',h.owner,'',true)}
    ${field('ahAVillage','ชื่อหมู่บ้าน (ถ้ามี)',h.village)}
    ${field('ahAMembers','จำนวนสมาชิกในบ้าน',h.members!=null?h.members:0,'type="number" min="0" max="999"')}
    ${field('ahALat','ละติจูด lat',h.lat,'inputmode="decimal"',true)}
    ${field('ahALng','ลองจิจูด lng',h.lng,'inputmode="decimal"',true)}
    <div class="add-full admin-pick-container">
      <strong>📍 ปรับพิกัดบ้านบนแผนที่</strong>
      <div class="admin-map-wrap">
        <div id="ahAMap" role="application" aria-label="แผนที่เลือกพิกัดบ้าน"></div>
        <button type="button" id="ahAMapLayer" class="admin-map-float admin-map-float-layer" title="สลับแผนที่ถนนและดาวเทียม" aria-label="สลับแผนที่ถนนและดาวเทียม">🗺️</button>
        <button type="button" id="ahALocate" class="admin-map-float admin-map-float-locate" title="ปักหมุดจากตำแหน่งปัจจุบัน" aria-label="ปักหมุดจากตำแหน่งปัจจุบัน">📍</button>
      </div>
      <p class="hint" id="ahAMapStatus" role="status" aria-live="polite">แตะบนแผนที่หรือลากหมุดเพื่อเปลี่ยนพิกัด</p>
    </div></div>
    <p style="font-size:12px;color:#765">ชื่อเจ้าของบ้านแสดงแบบปกปิด หากไม่แก้ไขช่องนี้ ระบบจะคงชื่อเต็มเดิมในฐานข้อมูล</p>
    <div class="add-buttons"><button type="button" class="ad-button" id="hmECancel">ยกเลิก</button><button type="submit" class="ad-button" id="hmESave">บันทึกการแก้ไข</button></div></form>`);
  initAdminHousePicker();
  $('#hmECancel').addEventListener('click',closeModal);
  $('#hmEditForm').addEventListener('submit',async e=>{
    e.preventDefault();const b=$('#hmESave');b.disabled=true;b.textContent='กำลังบันทึก…';
    const d={moo:$('#ahAMoo').value,houseNo:$('#ahANo').value,owner:$('#ahAOwner').value,village:$('#ahAVillage').value,members:$('#ahAMembers').value,lat:$('#ahALat').value,lng:$('#ahALng').value};
    try{
      const r=await call('api_adminUpdateHouse',TOKEN,h.ref,d);
      if(!r||!r.ok)throw new Error(r&&r.error||'บันทึกไม่สำเร็จ');
      const saved={moo:r.moo,village:r.village,houseNo:r.houseNo,owner:r.owner,members:r.members,lat:r.lat,lng:r.lng,ref:r.ref};
      // ข้อมูลอาจถูกอัปเดตเบื้องหลังระหว่างแก้ไข จึงอัปเดตรายการปัจจุบันด้วย
      const cur=HM_DATA&&HM_DATA.houses.find(x=>String(x.id)===String(h.id));
      Object.assign(h,saved);if(cur&&cur!==h)Object.assign(cur,saved);
      closeModal();toast('แก้ไขข้อมูลบ้านสำเร็จ ✓');
      AH_DATA=null;AD_DATA=null;hmRender(false);
      if(HM_MAP)HM_MAP.setView([h.lat,h.lng],Math.max(HM_MAP.getZoom(),18));
    }catch(err){toast('บันทึกไม่ได้: '+(err.message||err));b.disabled=false;b.textContent='บันทึกการแก้ไข';}
  });
}
$('#hmSearch').addEventListener('input',()=>{HM_MOO='';hmRender(true);});
$('#hmUnit').addEventListener('change',()=>hmRefreshFilters('unit'));
$('#hmTambon').addEventListener('change',()=>hmRefreshFilters('tambon'));
$('#hmVillage').addEventListener('change',()=>hmRefreshFilters('village'));
$('#hmVolunteer').addEventListener('change',()=>{HM_MOO='';hmRender(true);});
$('#hmLegend').addEventListener('click',e=>{
  const b=e.target.closest('.hml-i');if(!b)return;
  HM_MOO=HM_MOO===b.dataset.moo?'':b.dataset.moo;hmRender(true);
});

/* ===== r60: แผนที่พิกัดผู้ป่วยไข้เลือดออกในพื้นที่ (ผู้ดูแลระบบ) ===== */
let DG_DATA=null, DG_LOADING=null, DG_MAP=null, DG_LAYER=null, DG_ME=null, DG_ZONE=null, DG_RINGON=ls.get('dgring')!=='0';
let DG_ZONEMODE=(['all','osm','unit','off'].indexOf(ls.get('dgzone'))>=0?ls.get('dgzone'):'all'), DG_LEGMIN=ls.get('dglegmin')==='1', DG_LABELS=ls.get('dglab')!=='0', DG_NEARON=ls.get('dgnear')!=='0', DG_NEAR=null;
const DG_NEAR_COLOR='#64748b';
const DG_ZONE_LABEL={all:'บ้านอื่นในรัศมี',osm:'บ้านของ อสม.รับผิดชอบ',unit:'บ้านของหน่วยบริการ'};
function dgNameKey(v){return String(v||'').replace(/[\s\u200b]+/g,'').toLocaleLowerCase('th');}
/* r64: บ้าน z (จากชีต Houses) ตรงเงื่อนไขกับผู้ป่วย c หรือไม่ */
function dgZoneMatch(c,z,mode){
  if(mode==='all')return true;
  if(mode==='unit')return !!(c.unit&&z[8]&&String(c.unit)===String(z[8]));
  if(mode==='osm'){
    if(c.username&&z[11])return String(c.username)===String(z[11]);
    const a=dgNameKey(c.volunteer),b=dgNameKey(z[9]);return !!(a&&b&&a===b);
  }
  return false;
}
const DG_RING_M=100; /* รัศมีควบคุมโรคไข้เลือดออก 100 เมตร */
const DG_ZONE_COLOR='#f59e0b';
const DG_BANDS=[
  {max:7,color:'#dc2626',label:'เริ่มป่วย ≤ 7 วัน'},
  {max:14,color:'#f97316',label:'8–14 วัน'},
  {max:28,color:'#16a34a',label:'15–28 วัน'},
  {max:Infinity,color:'#6b7280',label:'ไม่ระบุวันที่เริ่มป่วย'}
];
function dgDays(c){
  if(!c.onset||!DG_DATA)return null;
  const a=Date.parse(c.onset+'T00:00:00Z'),b=Date.parse(DG_DATA.today+'T00:00:00Z');
  if(!isFinite(a)||!isFinite(b))return null;
  return Math.max(0,Math.round((b-a)/86400000));
}
function dgBandIdx(c){
  const d=dgDays(c);
  if(d===null)return DG_BANDS.length-1;
  return DG_BANDS.findIndex(b=>d<=b.max);
}
function dgIso(s){return s?fmtD(Date.parse(s+'T00:00:00+07:00')):'-';}
/* r74: หมุดผู้ป่วยใช้ไอคอนรูปคน (หน้าอื่นยังใช้หมุดรูปบ้านจาก pinIcon) */
const DG_PERSON_SVG='<svg width="18" height="18" viewBox="0 0 24 24" fill="white" aria-hidden="true"><circle cx="12" cy="7" r="4.5"/><path d="M3.5 22c0-5 3.8-8.5 8.5-8.5s8.5 3.5 8.5 8.5z"/></svg>';
function dgPin(color){return L.divIcon({className:'',iconSize:[30,30],iconAnchor:[15,30],popupAnchor:[0,-28],html:`<div class="pin" style="background:${color}"><span>${DG_PERSON_SVG}</span></div>`});}
function dgInit(){
  if(DG_MAP)return true;
  if(typeof L==='undefined'){$('#dgShown').textContent='ไม่พบ Leaflet กรุณาตรวจสอบอินเทอร์เน็ต';return false;}
  DG_MAP=L.map('dengueMap',{zoomControl:false,attributionControl:false}).setView([7.47,100.44],14);
  const opt={subdomains:'0123',maxZoom:21,maxNativeZoom:20};
  const sat=L.tileLayer('https://mt{s}.google.com/vt/lyrs=s&hl=th&x={x}&y={y}&z={z}',opt);
  const lab=L.tileLayer('https://mt{s}.google.com/vt/lyrs=h&hl=th&x={x}&y={y}&z={z}',Object.assign({pane:'overlayPane'},opt));
  const road=L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=th&x={x}&y={y}&z={z}',opt);
  let isSat=true,placeOn=ls.get('plc')!=='0';sat.addTo(DG_MAP);
  const applyPlace=()=>{
    $('#dgPlace').classList.toggle('lblon',placeOn);
    if(isSat&&placeOn){if(!DG_MAP.hasLayer(lab))lab.addTo(DG_MAP);}else if(DG_MAP.hasLayer(lab))DG_MAP.removeLayer(lab);
  };
  applyPlace();
  $('#dgRing').classList.toggle('lblon',DG_RINGON);
  $('#dgLabel').classList.toggle('lblon',DG_LABELS);
  $('#dgNear').classList.toggle('lblon',DG_NEARON);
  $('#dgNear').onclick=()=>{
    DG_NEARON=!DG_NEARON;ls.set('dgnear',DG_NEARON?'1':'0');
    $('#dgNear').classList.toggle('lblon',DG_NEARON);dgRender(false);
    toast(DG_NEARON?'แสดงบ้านใกล้เคียง (ไม่ใช่ผู้ป่วย)':'ซ่อนบ้านใกล้เคียง');
  };
  $('#dgLabel').onclick=()=>{
    DG_LABELS=!DG_LABELS;ls.set('dglab',DG_LABELS?'1':'0');
    $('#dgLabel').classList.toggle('lblon',DG_LABELS);dgRender(false);
    toast(DG_LABELS?'แสดงเลขที่บ้านบนหมุด':'ซ่อนเลขที่บ้าน');
  };
  $('#dgLayer').onclick=()=>{
    isSat=!isSat;
    if(isSat){DG_MAP.removeLayer(road);sat.addTo(DG_MAP);}else{DG_MAP.removeLayer(sat);road.addTo(DG_MAP);}
    $('#dgLayer').textContent=isSat?'🛰️':'🗺️';applyPlace();
  };
  $('#dgPlace').onclick=()=>{
    if(!isSat){toast('แผนที่ถนนมีชื่อสถานที่ในตัว สลับเป็นดาวเทียมเพื่อปิดชื่อ');return;}
    placeOn=!placeOn;ls.set('plc',placeOn?'1':'0');applyPlace();
    toast(placeOn?'เปิดชื่อสถานที่':'ปิดชื่อสถานที่');
  };
  $('#dgRing').onclick=()=>{
    DG_RINGON=!DG_RINGON;ls.set('dgring',DG_RINGON?'1':'0');
    $('#dgRing').classList.toggle('lblon',DG_RINGON);dgRender(false);
    toast(DG_RINGON?'แสดงวงรัศมีควบคุมโรค '+DG_RING_M+' เมตร':'ซ่อนวงรัศมี');
  };
  const tg=$('#dgTools'),items=$('#dgToolItems');
  tg.onclick=()=>{
    const expanded=tg.getAttribute('aria-expanded')==='true';
    tg.setAttribute('aria-expanded',String(!expanded));
    tg.setAttribute('aria-label',expanded?'แสดงเครื่องมือแผนที่':'ซ่อนเครื่องมือแผนที่');
    tg.textContent=expanded?'☰':'✕';items.hidden=expanded;
  };
  $('#dgZin').onclick=()=>DG_MAP.zoomIn();
  $('#dgZout').onclick=()=>DG_MAP.zoomOut();
  $('#dgLoc').onclick=()=>{
    if(!navigator.geolocation){toast('อุปกรณ์นี้ไม่รองรับ GPS');return;}
    toast('กำลังหาตำแหน่ง…');
    navigator.geolocation.getCurrentPosition(p=>{
      const ll=[p.coords.latitude,p.coords.longitude];
      if(DG_ME)DG_ME.setLatLng(ll);
      else DG_ME=L.circleMarker(ll,{radius:8,weight:3,color:'#fff',fillColor:'#2563eb',fillOpacity:1}).addTo(DG_MAP);
      DG_MAP.setView(ll,Math.max(DG_MAP.getZoom(),18));
    },err=>toast('ระบุตำแหน่งไม่ได้: '+(err.message||'ตรวจสอบสิทธิ์ GPS')),{enableHighAccuracy:true,timeout:15000,maximumAge:0});
  };
  $('#dgFBtn').onclick=()=>{
    const p=$('#dgFPanel'),open=p.hidden;p.hidden=!open;dgPlaceCtl();$('#dgFBtn').setAttribute('aria-expanded',String(open));
  };
  DG_LAYER=L.layerGroup().addTo(DG_MAP);   // วงรัศมี + หมุดผู้ป่วย
  DG_NEAR=L.layerGroup().addTo(DG_MAP);    // บ้านใกล้เคียง (นอกรัศมี)
  DG_ZONE=L.layerGroup().addTo(DG_MAP);    // บ้านอื่นในรัศมี
  return true;
}
function dgField(id){return String($(id)?.value||'').trim();}
function dgFilter(){
  if(!DG_DATA)return [];
  const q=dgField('#dgSearch').toLocaleLowerCase('th'),range=Number(dgField('#dgRange'))||0;
  const unit=dgField('#dgUnit'),tambon=dgField('#dgTambon'),village=dgField('#dgVillage'),status=dgField('#dgStatus'),ptype=dgField('#dgType');
  return DG_DATA.cases.filter(c=>{
    if(unit&&c.unit!==unit)return false;
    if(tambon&&c.tambon!==tambon)return false;
    if(village&&c.village!==village)return false;
    if(status&&c.status!==status)return false;
    if(ptype&&String(c.patientType||'').trim()!==ptype)return false;
    if(range){const d=dgDays(c);if(d===null||d>range)return false;}
    if(q&&![c.patient,c.patientType,c.houseNo,c.village,c.volunteer,c.status,c.tambon,c.moo].join(' ').toLocaleLowerCase('th').includes(q))return false;
    return true;
  });
}
function dgSetOptions(id,vals,emptyText){
  const el=$(id),previous=el.value;
  el.replaceChildren();const base=document.createElement('option');base.value='';base.textContent=emptyText;el.append(base);
  [...new Set(vals.map(v=>String(v||'').trim()).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,'th',{numeric:true})).forEach(v=>{
      const o=document.createElement('option');o.value=v;o.textContent=v;el.append(o);
    });
  el.value=[...el.options].some(o=>o.value===previous)?previous:'';
}
function dgPopupHtml(c){
  const i=dgBandIdx(c),band=DG_BANDS[i],d=dgDays(c);
  const tel=String(c.phone||'').replace(/[^\d+]/g,'');
  return `<div class="pop">
    <span class="dg-badge" style="background:${band.color}">${d===null?'ไม่ระบุวันที่เริ่มป่วย':d===0?'เริ่มป่วยวันนี้':'เริ่มป่วย '+d+' วันที่แล้ว'}</span>
    <h4>🦟 ${esc(c.patient||'-')}</h4>
    <div class="r">ประเภทผู้ป่วย: <b>${esc(c.patientType||'-')}</b></div>
    ${c.own===false?'<div class="r" style="color:#b45309">ℹ️ ผู้ป่วยบ้านอื่น อยู่ในรัศมี '+((DG_DATA&&DG_DATA.radius)||DG_RING_M)+' ม. ของบ้านที่ท่านดูแล</div>':''}
    <div class="r">บ้านเลขที่ ${esc(c.houseNo||'-')}${c.moo?' · หมู่ที่ '+esc(c.moo):''}</div>
    ${c.village?`<div class="r">${esc(c.village)}</div>`:''}
    <div class="r">${c.tambon?'ตำบล'+esc(c.tambon)+' · ':''}หน่วยบริการ ${esc(c.unit||'-')}</div>
    <div class="r">วันที่เริ่มป่วย: <b>${esc(dgIso(c.onset))}</b></div>
    <div class="r">วันที่ติดตาม: ${esc(dgIso(c.followUp))}</div>
    <div class="r">สถานะ: <b>${esc(c.status||'-')}</b></div>
    <div class="r">อสม. ผู้ดูแล: ${esc(c.volunteer||'-')}</div>
    ${c.owner?`<div class="r">เจ้าของบ้าน: ${esc(c.owner)}</div>`:''}
    <div class="r" style="margin-top:6px">⭕ รัศมี ${(DG_DATA&&DG_DATA.radius)||DG_RING_M} ม.: มีบ้านอื่น <b>${(c.neighbors||0).toLocaleString('th-TH')}</b> หลัง${c.nearest!=null?' · ใกล้สุดห่าง '+c.nearest+' ม.':''}</div>
    ${c.source==='house'?'<div class="r" style="color:#81758D;font-size:12px">พิกัดอ้างอิงจากฐานข้อมูล</div>':''}
    <div class="r" style="color:#81758D;font-size:12px">พิกัด ${Number(c.lat).toFixed(6)}, ${Number(c.lng).toFixed(6)}</div>
    <div class="r">${tel?`<a class="dg-tel" href="tel:${esc(tel)}">📞 ${esc(c.phone)}</a>`:''}<a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(c.lat+','+c.lng)}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer">🧭 นำทาง</a></div>
  </div>`;
}
function dgZonePopup(z,vis){
  const near=(z[4]||[]).filter(r=>vis[r]).length;
  return `<div class="pop"><h4>🏠 ${esc(z[3]||'-')}</h4>
    <div class="r">บ้านเลขที่ ${esc(z[2]||'-')}</div>
    <div class="r">หมู่ที่ ${esc(z[5]||'-')}${z[6]?' · '+esc(z[6]):''}</div>
    <div class="r">ตำบล ${esc(z[7]||'-')}</div>
    <div class="r">หน่วยบริการ ${esc(z[8]||'-')}</div>
    ${USER&&USER.role==='admin'&&z[9]?`<div class="r">อสม.: ${esc(z[9])}</div>`:''}
    <div class="r" style="color:#b45309">อยู่ในรัศมี ${(DG_DATA&&DG_DATA.radius)||DG_RING_M} ม. ของผู้ป่วย ${near.toLocaleString('th-TH')} ราย</div>
    <div class="r">พิกัด ${Number(z[0]).toFixed(6)}, ${Number(z[1]).toFixed(6)}</div>
    <div class="r"><a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(z[0]+','+z[1])}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer">🧭 นำทางไปบ้านหลังนี้</a></div>
  </div>`;
}
function dgNearPopup(z,mv){
  const rows=Object.keys(mv).length;
  return `<div class="pop"><h4>🏠 ${esc(z[3]||'-')}</h4>
    <div class="r">บ้านเลขที่ ${esc(z[2]||'-')}</div>
    <div class="r">หมู่ที่ ${esc(z[5]||'-')}${z[6]?' · '+esc(z[6]):''}</div>
    <div class="r">ตำบล ${esc(z[7]||'-')} · หน่วยบริการ ${esc(z[8]||'-')}</div>
    <div class="r" style="color:#475569">บ้านใกล้เคียง (ไม่ใช่ผู้ป่วย) ห่างผู้ป่วยที่ใกล้สุด ${Number(z[12]||0).toLocaleString('th-TH')} ม. · อยู่นอกรัศมี ${(DG_DATA&&DG_DATA.radius)||DG_RING_M} ม.${rows>1?' · ใกล้ผู้ป่วย '+rows+' ราย':''}</div>
    <div class="r">พิกัด ${Number(z[0]).toFixed(6)}, ${Number(z[1]).toFixed(6)}</div>
    <div class="r"><a class="nav-route" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(z[0]+','+z[1])}&amp;travelmode=driving" target="_blank" rel="noopener noreferrer">🧭 นำทางไปบ้านหลังนี้</a></div>
  </div>`;
}
function dgRenderLegend(list,zoneN,nearN){
  const box=$('#dgLegend');if(!box)return;
  if(!DG_DATA||!DG_DATA.cases.length){box.hidden=true;box.innerHTML='';return;}
  const counts=DG_BANDS.map(()=>0);list.forEach(c=>counts[dgBandIdx(c)]++);
  const R=(DG_DATA&&DG_DATA.radius)||DG_RING_M;
  box.hidden=false;box.classList.toggle('dgmin',DG_LEGMIN);
  const head='<div class="hml-t dg-lh"><span>'+(DG_LEGMIN?'🎨 สีหมุด':'สีหมุดตามวันที่เริ่มป่วย')+'</span>'+
    '<button type="button" class="dg-legbtn" id="dgLegToggle" aria-expanded="'+(!DG_LEGMIN)+'" aria-label="'+(DG_LEGMIN?'ขยายคำอธิบายสีหมุด':'ย่อคำอธิบายสีหมุด')+'" title="'+(DG_LEGMIN?'ขยาย':'ย่อ')+'">'+(DG_LEGMIN?'＋':'－')+'</button></div>';
  const zoneRow=DG_ZONEMODE==='off'?'':
    `<div class="hml-i"><i class="dot" style="background:${DG_ZONE_COLOR}"></i>${DG_ZONE_LABEL[DG_ZONEMODE]} ${R} ม. <b>${(zoneN||0).toLocaleString('th-TH')}</b></div>`;
  const nearRow=(DG_NEARON&&nearN)?`<div class="hml-i"><i class="dot" style="background:${DG_NEAR_COLOR}"></i>บ้านใกล้เคียง ≤ ${(DG_DATA&&DG_DATA.nearRadius)||300} ม. <b>${(nearN||0).toLocaleString('th-TH')}</b></div>`:'';
  box.innerHTML=head+DG_BANDS.map((b,i)=>
    `<div class="hml-i"><i class="dot" style="background:${b.color}"></i>${b.label} <b>${counts[i].toLocaleString('th-TH')}</b></div>`).join('')+zoneRow+nearRow+
    (DG_RINGON?`<div class="hml-n">วงกลม = รัศมีควบคุมโรค ${R} ม.</div>`:'');
}
function dgPlaceCtl(){
  const b=$('#dgBar'),c=document.querySelector('#page-denguemap .mctl'),p=$('#dgFPanel');
  if(b&&c)c.style.top=(b.offsetTop+b.offsetHeight+10)+'px';
  if(b&&p)p.style.top=(b.offsetTop+b.offsetHeight+8)+'px';
}
function dgRender(fit){
  if(!DG_DATA||!dgInit())return;
  DG_LAYER.clearLayers();DG_ZONE.clearLayers();DG_NEAR.clearLayers();
  const list=dgFilter(),bounds=[];
  /* บ้านในรัศมี (จากชีต Houses): แสดงเฉพาะที่อยู่ใกล้ผู้ป่วยที่ผ่านตัวกรอง ไม่ซ้ำกับหมุดผู้ป่วย และตรงโหมดที่เลือก (ทั้งหมด / อสม.รับผิดชอบ / หน่วยบริการ) */
  const cmap={},caseHouse={};list.forEach(c=>{cmap[c.row]=c;if(c.houseId)caseHouse[c.houseId]=1;});
  const zone=[];
  if(DG_ZONEMODE!=='off')((DG_DATA&&DG_DATA.zone)||[]).forEach(z=>{
    if(caseHouse[z[10]])return;
    const mv={};let n=0;
    (z[4]||[]).forEach(r=>{const c=cmap[r];if(c&&dgZoneMatch(c,z,DG_ZONEMODE)){mv[r]=1;n++;}});
    if(n)zone.push({z:z,mv:mv});
  });
  zone.forEach(o=>{
    const z=o.z;
    const zm=L.circleMarker([z[0],z[1]],{radius:6,color:'#fff',weight:2,fillColor:DG_ZONE_COLOR,fillOpacity:.95});
    zm      .bindPopup(()=>dgZonePopup(z,o.mv),{closeButton:true}).addTo(DG_ZONE);
    if(DG_LABELS)zm.bindTooltip(String(z[2]||'-'),{permanent:true,direction:'top',offset:[0,-6],className:'hm-tip'});
  });
  /* r71: บ้านใกล้เคียง (จากชีต Houses) ที่ไม่ใช่ผู้ป่วยและอยู่นอกรัศมี: แสดงเป็นจุดสีเทา เปิด/ปิดได้ด้วยปุ่ม 🏘️ */
  const zoneIds={};zone.forEach(o=>{zoneIds[o.z[10]]=1;});
  const nearList=[];
  if(DG_NEARON)((DG_DATA&&DG_DATA.nearby)||[]).forEach(z=>{
    if(caseHouse[z[10]]||zoneIds[z[10]])return;
    const mv={};let k=0;
    (z[4]||[]).forEach(r=>{const c=cmap[r];if(c&&dgZoneMatch(c,z,DG_ZONEMODE==='off'?'all':DG_ZONEMODE)){mv[r]=1;k++;}});
    if(k)nearList.push({z:z,mv:mv});
  });
  nearList.forEach(o=>{
    const z=o.z;
    const nm=L.circleMarker([z[0],z[1]],{radius:5,color:'#fff',weight:2,fillColor:DG_NEAR_COLOR,fillOpacity:.9})
      .bindPopup(()=>dgNearPopup(z,o.mv),{closeButton:true}).addTo(DG_NEAR);
    if(DG_LABELS)nm.bindTooltip(String(z[2]||'-'),{permanent:true,direction:'top',offset:[0,-6],className:'hm-tip'});
  });
  /* วาดวงรัศมีก่อน เพื่อให้หมุดอยู่ด้านบน */
  if(DG_RINGON)list.forEach(c=>{
    const col=DG_BANDS[dgBandIdx(c)].color;
    L.circle([c.lat,c.lng],{radius:DG_RING_M,color:col,weight:2,dashArray:'6 4',fillColor:col,fillOpacity:.14,interactive:false}).addTo(DG_LAYER);
  });
  list.forEach(c=>{
    const m=L.marker([c.lat,c.lng],{icon:dgPin(DG_BANDS[dgBandIdx(c)].color),keyboard:false});
    m.bindPopup(()=>dgPopupHtml(c),{closeButton:true});
    if(DG_LABELS)m.bindTooltip(String(c.houseNo||'-'),{permanent:true,direction:'top',offset:[0,-26],className:'hm-tip'});
    m.addTo(DG_LAYER);bounds.push([c.lat,c.lng]);
  });
  dgRenderLegend(list,zone.length,nearList.length);
  {
    const nAll=((DG_DATA&&DG_DATA.cases)||[]).length,n=list.length,R=(DG_DATA&&DG_DATA.radius)||DG_RING_M,N=v=>Number(v||0).toLocaleString('th-TH');
    const cnt=(DG_DATA&&DG_DATA.counts)||{},sub='<span style="font-weight:400;color:#81758D">ผู้ป่วยไม่เกิน 28 วัน (รวมไม่ระบุวันที่) '+N(cnt.cases)+' ราย · ไม่มีพิกัด '+N(cnt.withoutCoords)+' ราย'+(DG_DATA&&DG_DATA.diag?'<br>บ้านในฐานข้อมูลตามสิทธิ์ท่าน '+N(DG_DATA.diag.scoped)+' หลัง (มีพิกัด '+N(DG_DATA.diag.geo)+')'+(DG_DATA.diag.nearest!=null?' · บ้านใกล้สุดห่างผู้ป่วย '+N(DG_DATA.diag.nearest)+' ม.':'')+(DG_DATA.diag.scoped===0?'<br>🔎 ตรวจสอบ: '+(DG_DATA.diag.vol?'อสม.':'ผู้ดูแล')+' · อสม. หน่วยนี้ '+N(DG_DATA.diag.osmUnit)+' คน (ชื่อตรง '+N(DG_DATA.diag.osmByName)+') · บ้านหน่วยนี้ '+N(DG_DATA.diag.unitHouses)+' หลัง (ชื่อตรง '+N(DG_DATA.diag.housesByName)+', เลขบัตรตรง '+N(DG_DATA.diag.housesByCit)+')':''):'')+'</span>';
    $('#dgShown').innerHTML=n
      ?'🦟 ผู้ป่วย <b style="color:#dc2626">'+N(n)+'</b> ราย'+(n!==nAll?' (จาก '+N(nAll)+')':'')+(DG_ZONEMODE==='off'?'':' · '+DG_ZONE_LABEL[DG_ZONEMODE]+' '+R+' ม. <b>'+N(zone.length)+'</b> หลัง')+'<br>'+sub
      :'ไม่พบผู้ป่วยที่ตรงกับตัวกรอง<br>'+sub;
  }
  dgPlaceCtl();
  setTimeout(()=>{
    if(!DG_MAP)return;DG_MAP.invalidateSize();
    if(fit&&bounds.length===1)DG_MAP.setView(bounds[0],17);
    else if(fit&&bounds.length)DG_MAP.fitBounds(bounds,{padding:[60,90],maxZoom:17});
  },70);
}
function dgShowMissing(){
  if(!DG_DATA||!DG_DATA.noCoord.length)return;
  const rows=DG_DATA.noCoord.map(n=>`<div><b>${esc(n.patient||'-')}</b>${n.patientType?' ('+esc(n.patientType)+')':''} · บ้านเลขที่ ${esc(n.houseNo||'-')}${n.moo?' หมู่ '+esc(n.moo):''}<small>${n.tambon?'ตำบล'+esc(n.tambon)+' · ':''}แถวที่ ${n.row} ในฐานข้อมูล · เริ่มป่วย ${esc(dgIso(n.onset))}</small></div>`).join('');
  showModal(`<h3>⚠️ ผู้ป่วยที่ยังไม่มีพิกัด (${DG_DATA.noCoord.length} ราย)</h3><p style="font-size:13px;color:#81758D">ใส่ lat/lng หรือรหัสบ้านในฐานข้อมูล หรือให้ หมู่ที่ + บ้านเลขที่ ตรงกับข้อมูลบ้านในฐานข้อมูลเพียงหลังเดียว หมุดจะขึ้นอัตโนมัติ</p><div class="dg-nolist">${rows}</div><div class="add-buttons"><button type="button" class="ad-button" id="dgNoClose">ปิด</button></div>`);
  $('#dgNoClose').addEventListener('click',closeModal);
}
async function loadDengueMap(force){
  if(!USER)return;
  if(!force&&DG_DATA){dgRender(false);setTimeout(()=>DG_MAP&&DG_MAP.invalidateSize(),60);return;}
  if(DG_LOADING)return DG_LOADING;
  dgInit();
  $('#dgShown').textContent='กำลังอ่านพิกัดผู้ป่วย…';
  DG_LOADING=(async()=>{
    try{
      const r=await (force?callFresh:call)('api_adminDengueMap',TOKEN);
      if(!r||!r.ok)throw new Error(r&&r.error||'โหลดพิกัดผู้ป่วยไม่สำเร็จ');
      DG_DATA=r;
      $('#dgScope').textContent=r.scope==='osm'?('แสดงผู้ป่วยในบ้านที่ท่านดูแล และผู้ป่วยที่อยู่ในรัศมี '+r.radius+' ม. ของบ้านที่ท่านดูแล'):USER.role==='admin'?((r.allUnits?'สิทธิ์ผู้ดูแล 00857 · แสดงข้อมูลทุกหน่วยบริการ':'สิทธิ์ผู้ดูแล '+r.unitCode+' · เฉพาะหน่วยบริการของท่าน')):('แสดงเฉพาะหน่วยบริการของท่าน ('+r.unitCode+')');
      $('#dgTotal').textContent='ผู้ป่วย: '+r.counts.cases.toLocaleString('th-TH');
      $('#dgValid').textContent='มีพิกัด: '+r.counts.withCoords.toLocaleString('th-TH');
      const miss=$('#dgMissing');miss.textContent='ไม่มีพิกัด: '+r.counts.withoutCoords.toLocaleString('th-TH');miss.disabled=!r.counts.withoutCoords;
      dgSetOptions('#dgUnit',r.cases.map(c=>c.unit),r.allUnits?'ทุกหน่วยบริการ':'หน่วยบริการของท่าน');
      dgSetOptions('#dgTambon',r.cases.map(c=>c.tambon),'ทุกตำบล');
      dgSetOptions('#dgVillage',r.cases.map(c=>c.village),'ทุกหมู่บ้าน');
      dgSetOptions('#dgType',r.cases.map(c=>c.patientType),'ทุกประเภทผู้ป่วย');
      dgSetOptions('#dgStatus',r.cases.map(c=>c.status),'ทุกสถานะ');
      dgRender(true);
      if(!r.counts.cases)$('#dgShown').textContent='ไม่มีผู้ป่วยที่เริ่มป่วยภายใน 28 วันให้แสดง';
    }catch(e){$('#dgShown').textContent='โหลดพิกัดผู้ป่วยไม่สำเร็จ: '+String(e&&e.message||e);}
    finally{DG_LOADING=null;}
  })();return DG_LOADING;
}
$('#dgSearch').addEventListener('input',()=>dgRender(true));
['#dgRange','#dgUnit','#dgTambon','#dgVillage','#dgType','#dgStatus'].forEach(id=>$(id).addEventListener('change',()=>dgRender(true)));
$('#dgMissing').addEventListener('click',dgShowMissing);
$('#dgMinBtn').addEventListener('click',()=>{
  const bar=$('#dgBar'),b=$('#dgMinBtn'),min=!bar.classList.contains('lvmin');
  bar.classList.toggle('lvmin',min);b.textContent=min?'▼':'▲';b.setAttribute('aria-expanded',String(!min));
  b.setAttribute('aria-label',min?'ขยายแถบด้านบน':'ย่อแถบด้านบน');
  if(min){$('#dgFPanel').hidden=true;$('#dgFBtn').setAttribute('aria-expanded','false');}
  dgPlaceCtl();
});
$('#dgZoneMode').value=DG_ZONEMODE;
$('#dgZoneMode').addEventListener('change',e=>{DG_ZONEMODE=e.target.value;ls.set('dgzone',DG_ZONEMODE);dgRender(false);});
$('#dgLegend').addEventListener('click',e=>{
  if(!e.target.closest('#dgLegToggle'))return;
  DG_LEGMIN=!DG_LEGMIN;ls.set('dglegmin',DG_LEGMIN?'1':'0');
  dgRender(false);
});
$('#dgBack').addEventListener('click',()=>go('track'));
$('#mAdd').addEventListener('click',()=>go('form'));

$('#ahMapBtn').addEventListener('click',()=>go('adminmap'));
$('#hmBack').addEventListener('click',()=>go(window.__hmFrom||'settings'));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.go)));
