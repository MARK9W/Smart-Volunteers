/* ติดตั้งเป็นแอป + แจ้งเตือนออฟไลน์ */
(function () {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW', e); }); });
  }
  var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var inApp = /Line\/|FBAN|FBAV|Instagram/i.test(navigator.userAgent);
  var promptEvent = null, bar = null;
  function hidden() { try { return Date.now() - Number(localStorage.getItem('mark_install_hide') || 0) < 7 * 864e5; } catch (e) { return false; } }
  function close(remember) {
    if (bar) { bar.remove(); bar = null; }
    if (remember) try { localStorage.setItem('mark_install_hide', String(Date.now())); } catch (e) {}
  }
  function box(css) {
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:10px;right:10px;max-width:520px;margin:0 auto;z-index:9998;border-radius:14px;padding:10px 12px;font:14px/1.45 "Noto Sans Thai",sans-serif;box-shadow:0 8px 28px #2a165040;' + css;
    return d;
  }
  function show(text, action) {
    if (standalone || bar || hidden()) return;
    bar = box('top:calc(10px + env(safe-area-inset-top));background:#2A1650;color:#fff;display:flex;gap:10px;align-items:center');
    bar.id = 'installBar';
    var t = document.createElement('span'); t.style.flex = '1'; t.textContent = text; bar.appendChild(t);
    if (action) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = 'ติดตั้ง';
      b.style.cssText = 'border:0;border-radius:10px;background:#F0A04B;color:#2A1650;font:700 14px inherit;padding:10px 14px';
      b.onclick = action; bar.appendChild(b);
    }
    var x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.setAttribute('aria-label', 'ปิด');
    x.style.cssText = 'border:0;background:transparent;color:#fff;font-size:18px;padding:8px';
    x.onclick = function () { close(true); }; bar.appendChild(x);
    document.body.appendChild(bar);
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); promptEvent = e;
    show('ติดตั้งแอปไว้บนหน้าจอมือถือ', function () { promptEvent.prompt(); promptEvent.userChoice.then(function () { close(true); }); });
  });
  window.addEventListener('appinstalled', function () { close(true); });
  window.addEventListener('load', function () {
    if (inApp) show('กรุณาเปิดลิงก์นี้ใน Chrome หรือ Safari เพื่อติดตั้งแอป');
    else if (ios) show('ติดตั้งแอป: แตะปุ่มแชร์ แล้วเลือก “เพิ่มไปยังหน้าจอโฮม”');
    var off = null;
    function net() {
      if (navigator.onLine) { if (off) { off.remove(); off = null; } return; }
      if (off) return;
      off = box('top:calc(10px + env(safe-area-inset-top));background:#991b1b;color:#fff;text-align:center;pointer-events:none');
      off.id = 'offlineBar'; off.textContent = 'ไม่มีอินเทอร์เน็ต ข้อมูลจะยังไม่ถูกส่ง';
      document.body.appendChild(off);
    }
    window.addEventListener('online', net); window.addEventListener('offline', net); net();
  });
})();
