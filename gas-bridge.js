/* สะพานเชื่อม: ทำให้ google.script.run ใช้งานได้นอก Apps Script โดยส่งคำสั่งไปที่ doPost ของ Web App */
(function () {
  var url = String((window.MARK_CONFIG || {}).API_URL || '').trim();
  var valid = /^https:\/\/script\.google\.com\/(?:macros|a\/macros\/[^\/]+|a\/[^\/]+\/macros)\/s\/[\w-]+\/exec$/.test(url);
  if (!valid) {
    window.MARK_BRIDGE_ERROR = url ? 'ลิงก์ใน config.js ไม่ถูกต้อง ต้องเป็นลิงก์ Web App ที่ลงท้ายด้วย /exec'
      : 'ยังไม่ได้ตั้งค่าระบบ: กรุณาใส่ลิงก์ Web App ในไฟล์ config.js';
  }
  function send(fn, args) {
    if (!valid) return Promise.reject(new Error(window.MARK_BRIDGE_ERROR));
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, 120000);
    // ใช้ text/plain เพื่อไม่ให้เบราว์เซอร์ส่ง preflight ซึ่ง Apps Script ไม่รองรับ
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn: fn, args: args }),
      redirect: 'follow', credentials: 'omit', cache: 'no-store', signal: ctl.signal })
      .then(function (r) { if (!r.ok) throw new Error('เซิร์ฟเวอร์ตอบกลับผิดพลาด (' + r.status + ')'); return r.text(); })
      .then(function (t) {
        var d;
        try { d = JSON.parse(t); } catch (e) { throw new Error('เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง กรุณาติดต่อผู้ดูแลระบบ'); }
        if (d && d.__error) throw new Error(d.__error);
        return d;
      }, function (e) {
        if (e && e.name === 'AbortError') throw new Error('เซิร์ฟเวอร์ตอบช้าเกินไป กรุณาตรวจสอบผลก่อนลองใหม่');
        if (e instanceof TypeError) throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต');
        throw e;
      })
      .finally(function () { clearTimeout(timer); });
  }
  function runner(onOk, onFail) {
    return new Proxy({}, { get: function (_, name) {
      if (name === 'withSuccessHandler') return function (f) { return runner(f, onFail); };
      if (name === 'withFailureHandler') return function (f) { return runner(onOk, f); };
      return function () {
        send(name, Array.prototype.slice.call(arguments)).then(
          function (r) { if (onOk) onOk(r); },
          function (e) { if (onFail) onFail(e); else console.error(e); });
      };
    } });
  }
  window.google = { script: { run: runner() } };
})();
