/**
 * BMS Insurance Partner — backend for the registration / video pages.
 * Database = this script's bound Google Sheet. Video files = a Drive folder.
 * Deploy as a Web App (Execute as: Me, Who has access: Anyone) and paste
 * the resulting /exec URL into _runtime/config.js on the frontend.
 */

var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var PHONE_RE = /^\d{9,10}$/;
var VIDEO_FOLDER_NAME = 'BMS Insurance Partner Videos';

// ---------- sheet helpers ----------

function getSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
  }
  return sheet;
}

function registrantsSheet_() {
  return getSheet_('Registrants', ['ID', 'Name', 'Company', 'Role', 'Email', 'Phone', 'Consent', 'CreatedAt']);
}
function videosSheet_() {
  return getSheet_('Videos', ['ID', 'Title', 'DriveFileId', 'SizeBytes', 'IsLive', 'CreatedAt']);
}
function videoEventsSheet_() {
  return getSheet_('VideoEvents', ['ID', 'Email', 'VideoId', 'Event', 'CreatedAt']);
}

function sheetRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = {};
    for (var c = 0; c < headers.length; c++) row[headers[c]] = values[i][c];
    row._rowIndex = i + 1; // 1-based sheet row, for updates/deletes
    rows.push(row);
  }
  return rows;
}

function getVideoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('VIDEO_FOLDER_ID');
  if (id) {
    try {
      return DriveApp.getFolderById(id);
    } catch (e) {
      // fall through and recreate
    }
  }
  var it = DriveApp.getFoldersByName(VIDEO_FOLDER_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(VIDEO_FOLDER_NAME);
  props.setProperty('VIDEO_FOLDER_ID', folder.getId());
  return folder;
}

// ---------- JSON response helper ----------

function json_(obj, statusHint) {
  var out = ContentService.createTextOutput(JSON.stringify(obj));
  out.setMimeType(ContentService.MimeType.JSON);
  return out;
}

// ---------- web app entry points ----------

function doGet(e) {
  var action = (e.parameter.action || '').toLowerCase();
  try {
    if (action === 'health') return json_({ ok: true });
    if (action === 'videos') return json_(apiListVideos_());
    if (action === 'unlock') return json_(apiUnlock_(e.parameter.email || ''));
    if (action === 'download') return json_(apiDownload_(e.parameter.videoId || '', e.parameter.email || ''));
    if (action === 'admin_videos') return json_(apiAdminListVideos_());
    if (action === 'admin_registrants') return json_(apiAdminRegistrants_(e.parameter.q || ''));
    if (action === 'admin_summary') return json_(apiAdminSummary_(Number(e.parameter.days) || 14));
    return json_({ error: 'unknown_action' });
  } catch (err) {
    return json_({ error: 'server_error', message: String(err) });
  }
}

function doPost(e) {
  var body = {};
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ error: 'invalid_json' });
  }
  var action = (body.action || '').toLowerCase();
  try {
    if (action === 'register') return json_(apiRegister_(body));
    if (action === 'admin_add_video') return json_(apiAdminAddVideo_(body));
    if (action === 'admin_add_video_link') return json_(apiAdminAddVideoByLink_(body));
    if (action === 'admin_toggle_video') return json_(apiAdminToggleVideo_(body.id, !!body.isLive));
    if (action === 'admin_delete_video') return json_(apiAdminDeleteVideo_(body.id));
    return json_({ error: 'unknown_action' });
  } catch (err) {
    return json_({ error: 'server_error', message: String(err) });
  }
}

// ---------- registration ----------

function apiRegister_(body) {
  var name = String(body.name || '').trim();
  var company = String(body.company || '').trim();
  var role = String(body.role || '').trim();
  var email = String(body.email || '').trim().toLowerCase();
  var phone = String(body.phone || '').replace(/[\s-]/g, '');
  var consent = body.consent === true;

  var valid = !!name && !!company && EMAIL_RE.test(email) && PHONE_RE.test(phone) && consent;
  if (!valid) return { error: 'invalid' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = registrantsSheet_();
    var rows = sheetRows_(sheet);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Email).toLowerCase() === email) {
        return { error: 'duplicate_email' };
      }
    }
    var id = Utilities.getUuid();
    var createdAt = new Date();
    sheet.appendRow([id, name, company, role, email, phone, consent, createdAt]);
    return { id: id, name: name, company: company, role: role, email: email, phone: phone, consent: consent };
  } finally {
    lock.releaseLock();
  }
}

function findRegistrantByEmail_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) return null;
  var rows = sheetRows_(registrantsSheet_());
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].Email).toLowerCase() === email) return rows[i];
  }
  return null;
}

function apiUnlock_(email) {
  var r = findRegistrantByEmail_(email);
  if (!r) return { ok: false };
  return { ok: true };
}

// ---------- videos (public) ----------

function apiListVideos_() {
  var rows = sheetRows_(videosSheet_()).filter(function (r) { return r.IsLive === true; });
  rows.sort(function (a, b) { return new Date(a.CreatedAt) - new Date(b.CreatedAt); });
  return rows.map(function (r) {
    return { id: r.ID, title: r.Title, sizeBytes: r.SizeBytes, driveFileId: r.DriveFileId };
  });
}

function apiDownload_(videoId, email) {
  var registrant = findRegistrantByEmail_(email);
  if (!registrant) return { error: 'not_registered' };

  var rows = sheetRows_(videosSheet_());
  var video = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].ID) === String(videoId)) { video = rows[i]; break; }
  }
  if (!video || video.IsLive !== true) return { error: 'not_available' };

  var file = DriveApp.getFileById(video.DriveFileId);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    // sharing may already be set; ignore
  }

  videoEventsSheet_().appendRow([Utilities.getUuid(), registrant.Email, video.ID, 'download', new Date()]);

  return {
    url: 'https://drive.google.com/uc?export=download&id=' + video.DriveFileId,
    title: video.Title
  };
}

// ---------- admin: videos ----------

function apiAdminListVideos_() {
  var rows = sheetRows_(videosSheet_());
  rows.sort(function (a, b) { return new Date(b.CreatedAt) - new Date(a.CreatedAt); });
  return rows.map(function (r) {
    return { id: r.ID, title: r.Title, sizeBytes: r.SizeBytes, isLive: r.IsLive === true };
  });
}

function apiAdminAddVideo_(body) {
  var title = String(body.title || '').trim();
  var isLive = body.isLive === true;
  var base64 = body.fileBase64;
  var mimeType = body.mimeType || 'video/mp4';
  var fileName = body.fileName || (title + '.mp4');

  if (!title) return { error: 'invalid', message: 'missing_title' };
  if (!base64 || !/^video\//.test(mimeType)) return { error: 'not_video' };

  var bytes;
  try {
    bytes = Utilities.base64Decode(base64);
  } catch (e) {
    return { error: 'invalid', message: 'bad_base64' };
  }

  var blob = Utilities.newBlob(bytes, mimeType, fileName);
  var folder = getVideoFolder_();
  var file = folder.createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    // ignore
  }

  var id = Utilities.getUuid();
  var sizeBytes = bytes.length;
  videosSheet_().appendRow([id, title, file.getId(), sizeBytes, isLive, new Date()]);
  return { id: id, title: title, sizeBytes: sizeBytes, isLive: isLive };
}

function extractDriveFileId_(input) {
  input = String(input || '').trim();
  var patterns = [/\/d\/([a-zA-Z0-9_-]{15,})/, /[?&]id=([a-zA-Z0-9_-]{15,})/];
  for (var i = 0; i < patterns.length; i++) {
    var m = input.match(patterns[i]);
    if (m) return m[1];
  }
  if (/^[a-zA-Z0-9_-]{15,}$/.test(input)) return input;
  return null;
}

function apiAdminAddVideoByLink_(body) {
  var title = String(body.title || '').trim();
  var isLive = body.isLive === true;
  var fileId = extractDriveFileId_(body.driveUrl);

  if (!title) return { error: 'invalid', message: 'missing_title' };
  if (!fileId) return { error: 'invalid', message: 'bad_drive_link' };

  var file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (e) {
    return { error: 'invalid', message: 'file_not_found' };
  }
  if (!/^video\//.test(file.getMimeType())) return { error: 'not_video' };

  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    // ignore
  }

  var id = Utilities.getUuid();
  var sizeBytes = file.getSize();
  videosSheet_().appendRow([id, title, file.getId(), sizeBytes, isLive, new Date()]);
  return { id: id, title: title, sizeBytes: sizeBytes, isLive: isLive };
}

function findVideoRow_(id) {
  var sheet = videosSheet_();
  var rows = sheetRows_(sheet);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].ID) === String(id)) return rows[i];
  }
  return null;
}

function apiAdminToggleVideo_(id, isLive) {
  var row = findVideoRow_(id);
  if (!row) return { error: 'not_found' };
  var sheet = videosSheet_();
  var headers = sheet.getDataRange().getValues()[0];
  var col = headers.indexOf('IsLive') + 1;
  sheet.getRange(row._rowIndex, col).setValue(isLive);
  return { id: id, isLive: isLive };
}

function apiAdminDeleteVideo_(id) {
  var row = findVideoRow_(id);
  if (!row) return { error: 'not_found' };
  try {
    DriveApp.getFileById(row.DriveFileId).setTrashed(true);
  } catch (e) {
    // ignore
  }
  videosSheet_().deleteRow(row._rowIndex);
  return { ok: true };
}

// ---------- admin: registrants ----------

function apiAdminRegistrants_(q) {
  q = String(q || '').trim().toLowerCase();
  var registrants = sheetRows_(registrantsSheet_());
  var downloadedEmails = {};
  sheetRows_(videoEventsSheet_()).forEach(function (ev) {
    if (ev.Event === 'download') downloadedEmails[String(ev.Email).toLowerCase()] = true;
  });

  var rows = registrants
    .filter(function (r) {
      if (!q) return true;
      var hay = (String(r.Name) + String(r.Company)).toLowerCase();
      return hay.indexOf(q) !== -1;
    })
    .sort(function (a, b) { return new Date(b.CreatedAt) - new Date(a.CreatedAt); })
    .map(function (r) {
      return {
        name: r.Name,
        company: r.Company,
        email: r.Email,
        downloaded: !!downloadedEmails[String(r.Email).toLowerCase()]
      };
    });
  return rows;
}

// ---------- admin: summary ----------

function apiAdminSummary_(days) {
  days = days === 7 ? 7 : 14;
  var registrants = sheetRows_(registrantsSheet_());
  var events = sheetRows_(videoEventsSheet_());
  var videos = sheetRows_(videosSheet_());

  var downloadedEmails = {};
  events.forEach(function (ev) {
    if (ev.Event === 'download') downloadedEmails[String(ev.Email).toLowerCase()] = true;
  });

  var total = registrants.length;
  var downloaded = Object.keys(downloadedEmails).length;

  var dayBuckets = {};
  var today = new Date();
  today.setHours(0, 0, 0, 0);
  var daily = [];
  for (var i = days - 1; i >= 0; i--) {
    var d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    var key = Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    dayBuckets[key] = 0;
    daily.push({ date: key, count: 0 });
  }
  registrants.forEach(function (r) {
    var created = new Date(r.CreatedAt);
    var key = Utilities.formatDate(created, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    if (dayBuckets.hasOwnProperty(key)) dayBuckets[key] += 1;
  });
  daily.forEach(function (row) { row.count = dayBuckets[row.date]; });

  var downloadCounts = {};
  events.forEach(function (ev) {
    if (ev.Event !== 'download') return;
    downloadCounts[ev.VideoId] = (downloadCounts[ev.VideoId] || 0) + 1;
  });
  var videoDownloads = videos
    .map(function (v) { return { title: v.Title, count: downloadCounts[v.ID] || 0 }; })
    .sort(function (a, b) { return b.count - a.count; });

  var recent = registrants
    .slice()
    .sort(function (a, b) { return new Date(b.CreatedAt) - new Date(a.CreatedAt); })
    .slice(0, 4)
    .map(function (r) {
      return {
        name: r.Name,
        company: r.Company,
        downloaded: !!downloadedEmails[String(r.Email).toLowerCase()]
      };
    });

  return {
    total: total,
    downloaded: downloaded,
    notDownloaded: total - downloaded,
    daily: daily,
    videoDownloads: videoDownloads,
    recent: recent
  };
}
