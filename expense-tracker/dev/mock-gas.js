/**
 * Minimal in-memory fake of the Apps Script services used by Code.gs.
 * Lets the backend run in Node (tests) and in a browser (dev/preview.html).
 * Only implements the subset of the API that Code.gs actually calls.
 */
(function (root) {
  'use strict';

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

  /** Mimic Sheets auto-parsing 'yyyy-mm-dd' strings into date cells. */
  function toCell(v) {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      var p = v.split('-').map(Number);
      return new Date(p[0], p[1] - 1, p[2]);
    }
    return v == null ? '' : v;
  }
  function copyCell(v) { return isDate(v) ? new Date(v.getTime()) : v; }

  function FakeRange(sheet, row, col, nr, nc) {
    this.sheet = sheet; this.row = row; this.col = col; this.nr = nr; this.nc = nc;
  }
  FakeRange.prototype.getValues = function () {
    var out = [];
    for (var r = 0; r < this.nr; r++) {
      var src = this.sheet.rows[this.row - 1 + r] || [];
      var line = [];
      for (var c = 0; c < this.nc; c++) {
        var v = src[this.col - 1 + c];
        line.push(v === undefined ? '' : copyCell(v));
      }
      out.push(line);
    }
    return out;
  };
  FakeRange.prototype.setValues = function (values) {
    if (values.length !== this.nr) throw new Error('Row count mismatch: ' + values.length + ' vs ' + this.nr);
    for (var r = 0; r < this.nr; r++) {
      if (values[r].length !== this.nc) throw new Error('Column count mismatch');
      var idx = this.row - 1 + r;
      while (this.sheet.rows.length <= idx) this.sheet.rows.push([]);
      for (var c = 0; c < this.nc; c++) this.sheet.rows[idx][this.col - 1 + c] = toCell(values[r][c]);
    }
    return this;
  };
  FakeRange.prototype.clearContent = function () {
    for (var r = 0; r < this.nr; r++) {
      var row = this.sheet.rows[this.row - 1 + r];
      if (!row) continue;
      for (var c = 0; c < this.nc; c++) row[this.col - 1 + c] = '';
    }
    return this;
  };
  FakeRange.prototype.setFontWeight = function () { return this; };
  FakeRange.prototype.setNumberFormat = function () { return this; };

  function FakeSheet(name) { this.name = name; this.rows = []; }
  FakeSheet.prototype.getName = function () { return this.name; };
  FakeSheet.prototype.getRange = function (a, b, c, d) {
    if (typeof a === 'string') return new FakeRange(this, 1, 1, 0, 0); // A1 column refs: formatting only
    return new FakeRange(this, a, b, c || 1, d || 1);
  };
  FakeSheet.prototype.getLastRow = function () {
    for (var i = this.rows.length - 1; i >= 0; i--) {
      if (this.rows[i].some(function (v) { return v !== '' && v != null; })) return i + 1;
    }
    return 0;
  };
  FakeSheet.prototype.deleteRow = function (n) { this.rows.splice(n - 1, 1); };
  FakeSheet.prototype.setFrozenRows = function () {};

  function createGasMock(opts) {
    opts = opts || {};
    var sheets = {};
    var ss = {
      getSheetByName: function (n) { return sheets[n] || null; },
      insertSheet: function (n) { return (sheets[n] = new FakeSheet(n)); },
      getUrl: function () { return opts.url || 'https://docs.google.com/spreadsheets/d/FAKE'; },
      getSpreadsheetTimeZone: function () { return 'Asia/Kolkata'; },
      _sheets: sheets
    };
    var triggers = [];
    var held = false;
    var lock = {
      waitLock: function () { if (held) throw new Error('lock already held (nested lock)'); held = true; },
      releaseLock: function () { held = false; }
    };
    return {
      SpreadsheetApp: { getActiveSpreadsheet: function () { return ss; } },
      Session: { getScriptTimeZone: function () { return 'Asia/Kolkata'; } },
      Utilities: {
        formatDate: function (d, tz, fmt) {
          if (fmt !== 'yyyy-MM-dd') throw new Error('mock formatDate only supports yyyy-MM-dd');
          return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
        },
        getUuid: function () {
          return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (ch) {
            var r = Math.random() * 16 | 0;
            return (ch === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
          });
        }
      },
      LockService: {
        // One shared lock, so a nested waitLock() (a bug in Code.gs) fails loudly.
        getScriptLock: function () { return lock; }
      },
      ScriptApp: {
        getProjectTriggers: function () { return triggers; },
        newTrigger: function (fn) {
          var b = { timeBased: function () { return b; }, everyDays: function () { return b; }, atHour: function () { return b; },
            create: function () { triggers.push({ getHandlerFunction: function () { return fn; } }); } };
          return b;
        }
      },
      _ss: ss
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createGasMock: createGasMock };
  else root.createGasMock = createGasMock;
})(this);
