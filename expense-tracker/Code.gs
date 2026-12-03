/**
 * Money Tracker — Google Apps Script backend.
 *
 * Bound to a Google Sheet. The sheet is the database:
 *   Transactions — every money movement (expense, income, investment, EMI)
 *   Categories   — categories per type/bucket, with optional monthly budgets
 *   Recurring    — templates that auto-create transactions (rent, SIPs, EMIs, salary)
 *
 * Run `setup` once from the Apps Script editor, then deploy as a web app.
 */

var SHEET_TX = 'Transactions';
var SHEET_CAT = 'Categories';
var SHEET_REC = 'Recurring';

var HEADERS = {
  Transactions: ['id', 'date', 'amount', 'type', 'bucket', 'category', 'note', 'recurringId', 'createdAt'],
  Categories: ['type', 'bucket', 'category', 'monthlyBudget'],
  Recurring: ['id', 'name', 'amount', 'type', 'bucket', 'category', 'note', 'frequency', 'startDate', 'nextDate', 'active']
};

var TYPES = ['Expense', 'Income', 'Investment', 'EMI'];
var FREQUENCIES = ['Monthly', 'Weekly', 'Yearly'];

/** Fixed bucket for non-expense types; expenses choose between EXPENSE_BUCKETS. */
var TYPE_BUCKET = { Income: 'Income', Investment: 'Investments', EMI: 'Loans' };
var EXPENSE_BUCKETS = ['Home & Family', 'Personal'];

var DEFAULT_CATEGORIES = [
  ['Expense', 'Home & Family', 'Rent/Maintenance'],
  ['Expense', 'Home & Family', 'Groceries'],
  ['Expense', 'Home & Family', 'Medical'],
  ['Expense', 'Home & Family', 'Electricity'],
  ['Expense', 'Home & Family', 'Internet/Phone'],
  ['Expense', 'Home & Family', 'Household help'],
  ['Expense', 'Home & Family', 'Repairs'],
  ['Expense', 'Home & Family', 'Other'],
  ['Expense', 'Personal', 'Petrol'],
  ['Expense', 'Personal', 'Food outside'],
  ['Expense', 'Personal', 'Shopping'],
  ['Expense', 'Personal', 'Entertainment'],
  ['Expense', 'Personal', 'Subscriptions'],
  ['Expense', 'Personal', 'Other'],
  ['Income', 'Income', 'Salary'],
  ['Income', 'Income', 'Bonus'],
  ['Income', 'Income', 'Interest/Dividends'],
  ['Income', 'Income', 'Other'],
  ['Investment', 'Investments', 'Mutual fund SIP'],
  ['Investment', 'Investments', 'Stocks'],
  ['Investment', 'Investments', 'PPF/EPF'],
  ['Investment', 'Investments', 'FD/RD'],
  ['Investment', 'Investments', 'Gold'],
  ['EMI', 'Loans', 'Home loan'],
  ['EMI', 'Loans', 'Car loan'],
  ['EMI', 'Loans', 'Personal loan']
];

// ---------------------------------------------------------------------------
// Web app entry points
// ---------------------------------------------------------------------------

function doGet() {
  ensureSetup_();
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Money Tracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/** Used by Index.html to inline the CSS/JS partials. */
function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** Run once from the editor: creates the sheets and the daily recurring trigger. */
function setup() {
  ensureSetup_();
  var exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'processRecurring';
  });
  if (!exists) {
    ScriptApp.newTrigger('processRecurring').timeBased().everyDays(1).atHour(6).create();
  }
}

// ---------------------------------------------------------------------------
// API called from the client via google.script.run
// ---------------------------------------------------------------------------

function getAppData() {
  return withLock_(getAppData_);
}

function getAppData_() {
  processRecurring_();
  return {
    today: today_(),
    sheetUrl: ss_().getUrl(),
    categories: readObjects_(SHEET_CAT).map(function (c) {
      return {
        type: String(c.type),
        bucket: String(c.bucket),
        category: String(c.category),
        monthlyBudget: toNumber_(c.monthlyBudget)
      };
    }),
    recurring: readObjects_(SHEET_REC).map(function (r) {
      r.amount = toNumber_(r.amount);
      r.active = r.active === true || String(r.active).toUpperCase() === 'TRUE';
      return r;
    }),
    transactions: readObjects_(SHEET_TX).map(function (t) {
      t.amount = toNumber_(t.amount);
      return t;
    })
  };
}

function addTransaction(input) {
  return withLock_(function () {
    var t = validateTransaction_(input);
    var row = [newId_(), t.date, t.amount, t.type, t.bucket, t.category, t.note, '', new Date().toISOString()];
    appendRows_(SHEET_TX, [row]);
    return getAppData_();
  });
}

function updateTransaction(input) {
  return withLock_(function () {
    var t = validateTransaction_(input);
    var found = findRow_(SHEET_TX, input && input.id);
    var old = found.values;
    var row = [old[0], t.date, t.amount, t.type, t.bucket, t.category, t.note, old[7], old[8]];
    writeRow_(SHEET_TX, found.rowNumber, row);
    return getAppData_();
  });
}

function deleteTransaction(id) {
  return withLock_(function () {
    var found = findRow_(SHEET_TX, id);
    sheet_(SHEET_TX).deleteRow(found.rowNumber);
    return getAppData_();
  });
}

/** Replaces the whole category list (used by the Budgets & categories screen). */
function saveCategories(list) {
  return withLock_(function () {
    if (!Array.isArray(list) || list.length === 0) throw new Error('Category list is empty.');
    var seen = {};
    var rows = list.map(function (c) {
      var type = String(c.type);
      if (TYPES.indexOf(type) < 0) throw new Error('Unknown type: ' + type);
      var bucket = type === 'Expense' ? String(c.bucket) : TYPE_BUCKET[type];
      if (type === 'Expense' && EXPENSE_BUCKETS.indexOf(bucket) < 0) throw new Error('Unknown bucket: ' + bucket);
      var name = cleanText_(c.category, 40);
      if (!name) throw new Error('Category name cannot be empty.');
      var key = type + '|' + bucket + '|' + name.toLowerCase();
      if (seen[key]) throw new Error('Duplicate category: ' + name);
      seen[key] = true;
      var budget = toNumber_(c.monthlyBudget);
      if (budget < 0) throw new Error('Budget cannot be negative.');
      return [type, bucket, name, budget || ''];
    });
    replaceRows_(SHEET_CAT, rows);
    return getAppData_();
  });
}

function saveRecurring(input) {
  return withLock_(function () {
    var t = validateTransaction_(input);
    var name = cleanText_(input.name, 60) || t.category;
    var frequency = String(input.frequency);
    if (FREQUENCIES.indexOf(frequency) < 0) throw new Error('Unknown frequency: ' + frequency);
    var active = input.active !== false;

    if (input.id) {
      var found = findRow_(SHEET_REC, input.id);
      var old = rowToObject_(HEADERS.Recurring, found.values);
      // Keep the schedule unless the start date changed.
      var start = t.date;
      var next = start === formatDateCell_(old.startDate) ? formatDateCell_(old.nextDate) : start;
      writeRow_(SHEET_REC, found.rowNumber,
        [input.id, name, t.amount, t.type, t.bucket, t.category, t.note, frequency, start, next, active]);
    } else {
      appendRows_(SHEET_REC, [[newId_(), name, t.amount, t.type, t.bucket, t.category, t.note, frequency, t.date, t.date, active]]);
    }
    return getAppData_();
  });
}

function deleteRecurring(id) {
  return withLock_(function () {
    var found = findRow_(SHEET_REC, id);
    sheet_(SHEET_REC).deleteRow(found.rowNumber);
    return getAppData_();
  });
}

/**
 * Creates transactions for every recurring item that is due (nextDate <= today)
 * and advances nextDate. Runs daily via trigger and on every app load, so
 * missed days are caught up.
 */
function processRecurring() {
  return withLock_(processRecurring_);
}

function processRecurring_() {
  var sheet = sheet_(SHEET_REC);
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var cols = HEADERS.Recurring.length;
  var values = sheet.getRange(2, 1, last - 1, cols).getValues();
  var today = today_();
  var newTx = [];
  var changed = false;

  values.forEach(function (row) {
    var r = rowToObject_(HEADERS.Recurring, row);
    var active = r.active === true || String(r.active).toUpperCase() === 'TRUE';
    if (!active) return;
    var start = formatDateCell_(r.startDate);
    var next = formatDateCell_(r.nextDate) || start;
    if (!isYmd_(next)) return;
    var anchorDay = Number(start.slice(8, 10)) || Number(next.slice(8, 10));
    var guard = 0;
    while (next <= today && guard < 400) {
      newTx.push([newId_(), next, toNumber_(r.amount), r.type, r.bucket, r.category,
        r.note || r.name, r.id, new Date().toISOString()]);
      next = advanceDate_(next, r.frequency, anchorDay);
      guard++;
    }
    if (guard > 0) {
      row[HEADERS.Recurring.indexOf('nextDate')] = next;
      changed = true;
    }
  });

  if (changed) sheet.getRange(2, 1, values.length, cols).setValues(values);
  if (newTx.length) appendRows_(SHEET_TX, newTx);
  return newTx.length;
}

// ---------------------------------------------------------------------------
// Validation & dates
// ---------------------------------------------------------------------------

function validateTransaction_(input) {
  if (!input || typeof input !== 'object') throw new Error('Missing data.');
  var type = String(input.type);
  if (TYPES.indexOf(type) < 0) throw new Error('Unknown type: ' + type);
  var bucket = type === 'Expense' ? String(input.bucket) : TYPE_BUCKET[type];
  if (type === 'Expense' && EXPENSE_BUCKETS.indexOf(bucket) < 0) throw new Error('Pick Home & Family or Personal.');
  var amount = Math.round(Number(input.amount) * 100) / 100;
  if (!isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than zero.');
  if (amount > 1e9) throw new Error('Amount is too large.');
  var date = String(input.date);
  if (!isYmd_(date)) throw new Error('Invalid date.');
  var category = cleanText_(input.category, 40);
  if (!category) throw new Error('Pick a category.');
  return { type: type, bucket: bucket, amount: amount, date: date, category: category, note: cleanText_(input.note, 200) };
}

/** Trims, caps length, and neutralises spreadsheet formula injection. */
function cleanText_(value, maxLen) {
  var s = String(value == null ? '' : value).trim().slice(0, maxLen);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function isYmd_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var p = s.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}

/**
 * Next occurrence after `ymd`. Monthly/yearly keep the original day of month
 * (anchorDay), clamped to the month length — so a schedule on the 31st runs on
 * Feb 28 and then goes back to Mar 31.
 */
function advanceDate_(ymd, frequency, anchorDay) {
  var p = ymd.split('-').map(Number);
  if (frequency === 'Weekly') {
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + 7));
    return ymdUtc_(d);
  }
  var months = frequency === 'Yearly' ? 12 : 1;
  var total = p[0] * 12 + (p[1] - 1) + months;
  var y = Math.floor(total / 12);
  var m = total % 12; // 0-based
  var daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  var day = Math.min(anchorDay || p[2], daysInMonth);
  return ymdUtc_(new Date(Date.UTC(y, m, day)));
}

function ymdUtc_(d) {
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

function today_() {
  return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
}

function tz_() {
  return ss_().getSpreadsheetTimeZone() || Session.getScriptTimeZone();
}

/** Sheets turns 'yyyy-MM-dd' strings into Date cells; turn them back into strings. */
function formatDateCell_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  }
  return v == null ? '' : String(v);
}

function toNumber_(v) {
  var n = Number(v);
  return isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------------------
// Sheet helpers
// ---------------------------------------------------------------------------

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  var sheet = ss_().getSheetByName(name);
  if (!sheet) throw new Error('Missing sheet "' + name + '". Run setup().');
  return sheet;
}

function ensureSetup_() {
  var ss = ss_();
  Object.keys(HEADERS).forEach(function (name) {
    if (ss.getSheetByName(name)) return;
    var sheet = ss.insertSheet(name);
    var headers = HEADERS[name];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    if (name === SHEET_CAT) {
      sheet.getRange(2, 1, DEFAULT_CATEGORIES.length, 4)
        .setValues(DEFAULT_CATEGORIES.map(function (c) { return c.concat(['']); }));
    }
    if (name === SHEET_TX) {
      sheet.getRange('B:B').setNumberFormat('yyyy-mm-dd');
      sheet.getRange('C:C').setNumberFormat('#,##0.00');
    }
  });
}

function readObjects_(name) {
  var sheet = sheet_(name);
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var headers = HEADERS[name];
  return sheet.getRange(2, 1, last - 1, headers.length).getValues()
    .filter(function (row) { return row.join('') !== ''; })
    .map(function (row) { return rowToObject_(headers, row); });
}

function rowToObject_(headers, row) {
  var o = {};
  headers.forEach(function (h, i) {
    var v = row[i];
    if (Object.prototype.toString.call(v) === '[object Date]') v = formatDateCell_(v);
    o[h] = v;
  });
  return o;
}

function findRow_(name, id) {
  if (!id) throw new Error('Missing id.');
  var sheet = sheet_(name);
  var last = sheet.getLastRow();
  if (last >= 2) {
    var cols = HEADERS[name].length;
    var values = sheet.getRange(2, 1, last - 1, cols).getValues();
    for (var i = 0; i < values.length; i++) {
      if (String(values[i][0]) === String(id)) return { rowNumber: i + 2, values: values[i] };
    }
  }
  throw new Error('Entry not found — it may have been deleted. Reload the app.');
}

function appendRows_(name, rows) {
  if (!rows.length) return;
  var sheet = sheet_(name);
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}

function writeRow_(name, rowNumber, row) {
  sheet_(name).getRange(rowNumber, 1, 1, row.length).setValues([row]);
}

function replaceRows_(name, rows) {
  var sheet = sheet_(name);
  var cols = HEADERS[name].length;
  var last = sheet.getLastRow();
  if (last >= 2) sheet.getRange(2, 1, last - 1, cols).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, cols).setValues(rows);
}

function newId_() {
  return Utilities.getUuid().slice(0, 8) + Date.now().toString(36);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ensureSetup_();
    return fn();
  } finally {
    lock.releaseLock();
  }
}
