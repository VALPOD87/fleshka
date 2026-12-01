/* Хранилище контент-плана NEW BLENDER (страница valpod87.github.io/fleshka/nb-kp/).
   Вкладки feed / ideas / shoots: в каждой строке id, данные (JSON) и время правки.
   Установка: Расширения → Apps Script → вставить этот код → запустить setup()
   → Развернуть → Новое развёртывание → Веб-приложение (запуск от моего имени, доступ: все).
   Ключ доступа setup() пишет в журнал (Ctrl+Enter / «Журнал выполнения»). */

const SEED_URL = 'https://valpod87.github.io/fleshka/nb-kp/seed.json';
const COLS = ['feed', 'ideas', 'shoots'];

function setup() {
  COLS.forEach(sheet_);
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('KP_KEY')) p.setProperty('KP_KEY', Utilities.getUuid().replace(/-/g, '').slice(0, 10));
  seed_();
  Logger.log('Ключ для ссылки: #k=' + p.getProperty('KP_KEY'));
}

function sheet_(name) {
  const ss = SpreadsheetApp.getActive();
  let s = ss.getSheetByName(name);
  if (!s) s = ss.insertSheet(name);
  if (s.getLastRow() === 0) { s.appendRow(['id', 'data', 'updated']); s.setFrozenRows(1); }
  return s;
}

function seed_() {
  const r = UrlFetchApp.fetch(SEED_URL, {muteHttpExceptions: true});
  if (r.getResponseCode() !== 200) { Logger.log('seed.json недоступен: ' + r.getResponseCode()); return; }
  const data = JSON.parse(r.getContentText());
  COLS.forEach(c => {
    const s = sheet_(c);
    if (s.getLastRow() > 1) return;
    const rows = Object.entries(data[c] || {}).map(([id, v]) => [id, JSON.stringify(v), new Date()]);
    if (rows.length) s.getRange(2, 1, rows.length, 3).setValues(rows);
  });
}

function ok_(k) {
  const key = PropertiesService.getScriptProperties().getProperty('KP_KEY');
  return key && k === key;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function read_(c) {
  const s = sheet_(c);
  const vals = s.getDataRange().getValues();
  const res = {};
  for (let i = 1; i < vals.length; i++) {
    const id = String(vals[i][0] || '');
    if (!id) continue;
    try { res[id] = JSON.parse(vals[i][1] || '{}'); } catch (e) { res[id] = {}; }
  }
  return res;
}

function doGet(e) {
  if (!ok_(e.parameter.k)) return out_({error: 'key'});
  const res = {};
  COLS.forEach(c => { res[c] = read_(c); });
  return out_(res);
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return out_({error: 'json'}); }
  if (!ok_(b.k)) return out_({error: 'key'});
  if (COLS.indexOf(b.c) < 0) return out_({error: 'collection'});
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const s = sheet_(b.c);
    if (b.op === 'add') {
      const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      s.appendRow([id, JSON.stringify(b.data || {}), new Date()]);
      return out_({ok: true, id: id});
    }
    const vals = s.getDataRange().getValues();
    let row = -1;
    for (let i = 1; i < vals.length; i++) if (String(vals[i][0]) === String(b.id)) { row = i + 1; break; }
    if (b.op === 'delete') { if (row > 0) s.deleteRow(row); return out_({ok: true}); }
    let cur = {};
    if (row > 0) { try { cur = JSON.parse(vals[row - 1][1] || '{}'); } catch (x) {} }
    const next = b.op === 'set' ? (b.data || {}) : Object.assign(cur, b.data || {});
    if (row > 0) s.getRange(row, 2, 1, 2).setValues([[JSON.stringify(next), new Date()]]);
    else s.appendRow([b.id, JSON.stringify(next), new Date()]);
    return out_({ok: true});
  } finally {
    lock.releaseLock();
  }
}
