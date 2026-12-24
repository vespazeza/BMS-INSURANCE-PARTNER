// Google Apps Script Web App URL (ends in /exec). Fill in after deploying
// google-apps-script/Code.gs — see google-apps-script/README.md.
window.API_URL = 'PUT_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE';

// POST as text/plain so the browser skips a CORS preflight (Apps Script
// web apps cannot answer an OPTIONS preflight request).
window.apiPost = function (action, data) {
  return fetch(window.API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ action: action }, data))
  }).then(function (r) { return r.json(); });
};

window.apiGet = function (action, params) {
  var qs = new URLSearchParams(Object.assign({ action: action }, params || {}));
  return fetch(window.API_URL + '?' + qs.toString()).then(function (r) { return r.json(); });
};
