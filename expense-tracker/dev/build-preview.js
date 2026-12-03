/**
 * Builds a self-contained preview.html that runs the real UI + real Code.gs
 * against the in-memory Sheets fake, with sample data. No Google account needed.
 *
 *   node dev/build-preview.js [out.html] [--chartjs=/path/to/chart.umd.min.js] [--empty]
 */
'use strict';
var fs = require('fs');
var path = require('path');

var dir = path.join(__dirname, '..');
var args = process.argv.slice(2);
var out = args.filter(function (a) { return !a.startsWith('--'); })[0] || path.join(__dirname, 'preview.html');
var chartArg = args.filter(function (a) { return a.startsWith('--chartjs='); })[0];
var empty = args.indexOf('--empty') >= 0;

function read(f) { return fs.readFileSync(path.join(dir, f), 'utf8'); }

var html = read('Index.html').replace(/<\?!=\s*include\('([^']+)'\);\s*\?>/g, function (_, name) {
  return read(name + '.html');
});
if (chartArg) {
  var chartSrc = fs.readFileSync(chartArg.slice('--chartjs='.length), 'utf8');
  html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js[^"]*"><\/script>/, function () {
    return '<script>' + chartSrc + '</script>';
  });
}

var seed = empty ? '' : `
  (function seed() {
    var t = today_();
    var ym = t.slice(0, 7);
    function m(n) { // yyyy-mm shifted by n months
      var y = +ym.slice(0, 4), mo = +ym.slice(5, 7) - 1 + n;
      y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12;
      return y + '-' + (mo < 9 ? '0' : '') + (mo + 1);
    }
    function start(n, d) { return m(n) + '-' + d; }
    saveRecurring({ name: 'Salary', type: 'Income', amount: 125000, category: 'Salary', frequency: 'Monthly', date: start(-5, '01') });
    saveRecurring({ name: 'House rent', type: 'Expense', bucket: 'Home & Family', amount: 28000, category: 'Rent/Maintenance', frequency: 'Monthly', date: start(-5, '01') });
    saveRecurring({ name: 'Car loan EMI', type: 'EMI', amount: 14500, category: 'Car loan', frequency: 'Monthly', date: start(-5, '01') });
    saveRecurring({ name: 'Nifty index SIP', type: 'Investment', amount: 15000, category: 'Mutual fund SIP', frequency: 'Monthly', date: start(-5, '01') });
    saveRecurring({ name: 'PPF', type: 'Investment', amount: 5000, category: 'PPF/EPF', frequency: 'Monthly', date: start(-5, '01') });
    saveRecurring({ name: 'Netflix', type: 'Expense', bucket: 'Personal', amount: 649, category: 'Subscriptions', frequency: 'Monthly', date: start(-5, '01') });
    var rnd = (function () { var s = 7; return function () { s = (s * 9301 + 49297) % 233280; return s / 233280; }; })();
    var spends = [
      ['Home & Family', 'Groceries', 6500, 3], ['Home & Family', 'Medical', 3500, 2], ['Home & Family', 'Electricity', 2800, 1],
      ['Home & Family', 'Internet/Phone', 1200, 1], ['Home & Family', 'Household help', 6000, 1],
      ['Personal', 'Petrol', 1800, 3], ['Personal', 'Food outside', 900, 5], ['Personal', 'Shopping', 2500, 1], ['Personal', 'Entertainment', 700, 1]
    ];
    var notes = { Medical: ['Dad – BP medicines', 'Amma – checkup', 'Pharmacy'], Groceries: ['Weekly groceries', 'Vegetables', 'Monthly provisions'], Petrol: ['Full tank', 'Petrol'], 'Food outside': ['Lunch with team', 'Dinner', 'Coffee'] };
    for (var k = -5; k <= 0; k++) {
      spends.forEach(function (s) {
        for (var i = 0; i < s[3]; i++) {
          var day = 2 + Math.floor(rnd() * 26);
          var d = m(k) + '-' + (day < 10 ? '0' : '') + day;
          if (d > t) continue;
          var n = notes[s[1]] ? notes[s[1]][Math.floor(rnd() * notes[s[1]].length)] : '';
          addTransaction({ type: 'Expense', bucket: s[0], category: s[1], amount: Math.round(s[2] * (0.6 + rnd() * 0.8)), date: d, note: n });
        }
      });
    }
    var cats = getAppData().categories;
    var budgets = { Groceries: 9000, Medical: 6000, Electricity: 3000, 'Rent/Maintenance': 28000, Petrol: 5000, 'Food outside': 4000, Shopping: 3000 };
    cats.forEach(function (c) { if (c.type === 'Expense' && budgets[c.category]) c.monthlyBudget = budgets[c.category]; });
    saveCategories(cats);
  })();`;

var shim = `
<script>${read('dev/mock-gas.js')}</script>
<script>
  (function () {
    var g = createGasMock();
    Object.keys(g).forEach(function (k) { window[k] = g[k]; });
  })();
</script>
<script>${read('Code.gs')}</script>
<script>
  ${seed}
  // google.script.run shim: async, JSON round-trip like the real bridge.
  window.google = { script: { run: (function make(ok, fail) {
    var target = {
      withSuccessHandler: function (f) { return make(f, fail); },
      withFailureHandler: function (f) { return make(ok, f); }
    };
    return new Proxy(target, { get: function (t, name) {
      if (name in t) return t[name];
      return function () {
        var args = JSON.parse(JSON.stringify(Array.prototype.slice.call(arguments)));
        setTimeout(function () {
          try { var r = window[name].apply(null, args); ok && ok(JSON.parse(JSON.stringify(r))); }
          catch (e) { fail && fail(e); }
        }, 120);
      };
    } });
  })() } };
</script>`;

html = html.replace('<head>', '<head>' + shim);
fs.writeFileSync(out, html);
console.log('Wrote ' + out);
