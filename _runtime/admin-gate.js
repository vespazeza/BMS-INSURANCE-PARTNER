// Simple password gate for admin pages — not real authentication (this is
// client-side only, visible in page source to anyone who looks), just a
// casual lock to keep random visitors with the link from poking around.
// Change ADMIN_PASSWORD below to whatever you want the passphrase to be.
(function () {
  var ADMIN_PASSWORD = 'BMSadmin2026';
  var KEY = 'bms_admin_ok';

  if (localStorage.getItem(KEY) === '1') return;

  function showGate() {
    var overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:99999;background:#10264D;display:flex;' +
      'align-items:center;justify-content:center;padding:16px;' +
      'font-family:"IBM Plex Sans Thai","Noto Sans Thai",sans-serif;';
    overlay.innerHTML =
      '<form style="background:#FFFFFF;padding:32px;border-radius:8px;display:flex;' +
      'flex-direction:column;gap:14px;width:100%;max-width:320px;' +
      'box-shadow:0 20px 50px rgba(0,0,0,.35)">' +
      '<div style="font-weight:600;font-size:19px;color:#10264D">สำหรับผู้ดูแลระบบ</div>' +
      '<div style="font-size:14px;color:#4A5A75">กรอกรหัสผ่านเพื่อเข้าใช้งาน</div>' +
      '<input type="password" placeholder="รหัสผ่าน" style="height:48px;padding:0 14px;' +
      'border:1px solid #8391A8;border-radius:6px;font-size:16px;box-sizing:border-box">' +
      '<div class="bms-gate-err" style="color:#B3261E;font-size:14px;min-height:20px"></div>' +
      '<button type="submit" style="height:48px;border:0;border-radius:6px;background:#10264D;' +
      'color:#FFFFFF;font-weight:600;font-size:16px;cursor:pointer">เข้าสู่ระบบ</button>' +
      '</form>';
    document.body.appendChild(overlay);

    var form = overlay.querySelector('form');
    var input = overlay.querySelector('input');
    var err = overlay.querySelector('.bms-gate-err');
    input.focus();

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (input.value === ADMIN_PASSWORD) {
        localStorage.setItem(KEY, '1');
        overlay.remove();
      } else {
        err.textContent = 'รหัสผ่านไม่ถูกต้อง';
        input.value = '';
        input.focus();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', showGate);
  } else {
    showGate();
  }
})();
