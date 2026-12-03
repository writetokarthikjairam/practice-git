/* Backend tests: runs Code.gs against the in-memory Sheets fake. `node dev/test.js` */
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var assert = require('assert');
var createGasMock = require('./mock-gas.js').createGasMock;

var CODE = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');

function load(today) {
  var mock = createGasMock();
  var ctx = vm.createContext(Object.assign({ console: console }, mock));
  vm.runInContext(CODE, ctx, { filename: 'Code.gs' });
  if (today) vm.runInContext('today_ = function () { return ' + JSON.stringify(today) + '; };', ctx);
  ctx._mock = mock;
  return ctx;
}

var passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); } catch (e) { console.error('  ✗ ' + name + '\n    ' + (e.stack || e)); process.exitCode = 1; }
}
function plain(x) { return JSON.parse(JSON.stringify(x)); }

console.log('Code.gs');

test('first load creates sheets and seeds categories', function () {
  var g = load('2026-12-03');
  var d = plain(g.getAppData());
  assert.strictEqual(d.today, '2026-12-03');
  assert.deepStrictEqual(d.transactions, []);
  assert.ok(d.categories.length > 20);
  assert.ok(d.categories.some(function (c) { return c.bucket === 'Home & Family' && c.category === 'Medical'; }));
  assert.ok(d.categories.some(function (c) { return c.bucket === 'Personal' && c.category === 'Petrol'; }));
  ['Transactions', 'Categories', 'Recurring'].forEach(function (n) { assert.ok(g._mock._ss.getSheetByName(n), n); });
});

test('setup installs exactly one daily trigger', function () {
  var g = load('2026-12-03');
  g.setup(); g.setup();
  assert.strictEqual(g._mock.ScriptApp.getProjectTriggers().length, 1);
});

test('add, update and delete a transaction', function () {
  var g = load('2026-12-03');
  var d = plain(g.addTransaction({ type: 'Expense', bucket: 'Personal', amount: '450.5', category: 'Petrol', date: '2026-12-02', note: 'Full tank' }));
  assert.strictEqual(d.transactions.length, 1);
  var t = d.transactions[0];
  assert.strictEqual(t.amount, 450.5);
  assert.strictEqual(t.date, '2026-12-02'); // date cell round-trips back to a string
  assert.strictEqual(t.bucket, 'Personal');
  assert.ok(t.id && t.createdAt);

  d = plain(g.updateTransaction({ id: t.id, type: 'Expense', bucket: 'Home & Family', amount: 1200, category: 'Medical', date: '2026-12-01', note: 'Medicines' }));
  assert.strictEqual(d.transactions.length, 1);
  assert.strictEqual(d.transactions[0].category, 'Medical');
  assert.strictEqual(d.transactions[0].createdAt, t.createdAt);

  d = plain(g.deleteTransaction(t.id));
  assert.strictEqual(d.transactions.length, 0);
});

test('non-expense types get their fixed bucket', function () {
  var g = load('2026-12-03');
  var d = plain(g.addTransaction({ type: 'Income', bucket: 'Personal', amount: 90000, category: 'Salary', date: '2026-12-01' }));
  assert.strictEqual(d.transactions[0].bucket, 'Income');
  d = plain(g.addTransaction({ type: 'EMI', amount: 15000, category: 'Car loan', date: '2026-12-05' }));
  assert.strictEqual(d.transactions[1].bucket, 'Loans');
});

test('validation rejects bad input', function () {
  var g = load('2026-12-03');
  var base = { type: 'Expense', bucket: 'Personal', amount: 10, category: 'Petrol', date: '2026-12-01' };
  function bad(over, msg) {
    assert.throws(function () { g.addTransaction(Object.assign({}, base, over)); }, msg);
  }
  bad({ amount: 0 }, /greater than zero/);
  bad({ amount: -5 }, /greater than zero/);
  bad({ amount: 'abc' }, /greater than zero/);
  bad({ date: '2026-02-30' }, /Invalid date/);
  bad({ date: '03/12/2026' }, /Invalid date/);
  bad({ type: 'Gift' }, /Unknown type/);
  bad({ bucket: 'Parents' }, /Home & Family or Personal/);
  bad({ category: '  ' }, /category/);
});

test('notes that look like formulas are neutralised', function () {
  var g = load('2026-12-03');
  var d = plain(g.addTransaction({ type: 'Expense', bucket: 'Personal', amount: 10, category: 'Petrol', date: '2026-12-01', note: '=IMPORTXML("x")' }));
  assert.strictEqual(d.transactions[0].note, "'=IMPORTXML(\"x\")");
});

test('advanceDate_ keeps the anchor day and clamps short months', function () {
  var g = load();
  assert.strictEqual(g.advanceDate_('2026-01-31', 'Monthly', 31), '2026-02-28');
  assert.strictEqual(g.advanceDate_('2026-02-28', 'Monthly', 31), '2026-03-31');
  assert.strictEqual(g.advanceDate_('2028-01-31', 'Monthly', 31), '2028-02-29');
  assert.strictEqual(g.advanceDate_('2026-12-15', 'Monthly', 15), '2027-01-15');
  assert.strictEqual(g.advanceDate_('2026-12-29', 'Weekly', 29), '2027-01-05');
  assert.strictEqual(g.advanceDate_('2024-02-29', 'Yearly', 29), '2025-02-28');
});

test('recurring entries backfill from start date up to today, then advance', function () {
  var g = load('2026-12-03');
  var d = plain(g.saveRecurring({ name: 'Rent', type: 'Expense', bucket: 'Home & Family', amount: 25000, category: 'Rent/Maintenance', frequency: 'Monthly', date: '2026-09-01', note: '' }));
  // Sep, Oct, Nov, Dec 1st
  assert.strictEqual(d.transactions.length, 4);
  assert.deepStrictEqual(d.transactions.map(function (t) { return t.date; }), ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
  assert.ok(d.transactions.every(function (t) { return t.recurringId === d.recurring[0].id && t.note === 'Rent'; }));
  assert.strictEqual(d.recurring[0].nextDate, '2027-01-01');

  // Loading again the same day adds nothing.
  d = plain(g.getAppData());
  assert.strictEqual(d.transactions.length, 4);

  // A month later, one more.
  g.today_ = function () { return '2027-01-15'; };
  d = plain(g.getAppData());
  assert.strictEqual(d.transactions.length, 5);
  assert.strictEqual(d.recurring[0].nextDate, '2027-02-01');
});

test('future recurring entries wait; paused ones never fire', function () {
  var g = load('2026-12-03');
  var d = plain(g.saveRecurring({ name: 'SIP', type: 'Investment', amount: 5000, category: 'Mutual fund SIP', frequency: 'Monthly', date: '2026-12-10' }));
  assert.strictEqual(d.transactions.length, 0);
  assert.strictEqual(d.recurring[0].bucket, 'Investments');
  var r = d.recurring[0];
  d = plain(g.saveRecurring({ id: r.id, name: 'SIP', type: 'Investment', amount: 5000, category: 'Mutual fund SIP', frequency: 'Monthly', date: '2026-12-10', active: false }));
  g.today_ = function () { return '2027-03-01'; };
  d = plain(g.getAppData());
  assert.strictEqual(d.transactions.length, 0);
  assert.strictEqual(d.recurring[0].active, false);
});

test('editing a recurring entry keeps its schedule unless start date changes', function () {
  var g = load('2026-12-03');
  var d = plain(g.saveRecurring({ name: 'EMI', type: 'EMI', amount: 15000, category: 'Car loan', frequency: 'Monthly', date: '2026-11-05' }));
  var r = d.recurring[0];
  assert.strictEqual(r.nextDate, '2026-12-05');
  assert.strictEqual(d.transactions.length, 1);
  d = plain(g.saveRecurring({ id: r.id, name: 'Car EMI', type: 'EMI', amount: 15500, category: 'Car loan', frequency: 'Monthly', date: '2026-11-05' }));
  assert.strictEqual(d.recurring[0].nextDate, '2026-12-05');
  assert.strictEqual(d.recurring[0].amount, 15500);
  assert.strictEqual(d.transactions.length, 1, 'no duplicate entries on edit');

  d = plain(g.deleteRecurring(r.id));
  assert.strictEqual(d.recurring.length, 0);
  assert.strictEqual(d.transactions.length, 1, 'past entries are kept');
});

test('saveCategories replaces the list and validates', function () {
  var g = load('2026-12-03');
  var d = plain(g.getAppData());
  var cats = d.categories.filter(function (c) { return c.category !== 'Repairs'; });
  cats.forEach(function (c) { if (c.category === 'Petrol') c.monthlyBudget = 3000; });
  cats.push({ type: 'Expense', bucket: 'Home & Family', category: 'Parents travel', monthlyBudget: 2000 });
  d = plain(g.saveCategories(cats));
  assert.strictEqual(d.categories.length, cats.length);
  assert.ok(!d.categories.some(function (c) { return c.category === 'Repairs'; }));
  assert.strictEqual(d.categories.filter(function (c) { return c.category === 'Petrol'; })[0].monthlyBudget, 3000);
  assert.ok(d.categories.some(function (c) { return c.category === 'Parents travel' && c.monthlyBudget === 2000; }));

  assert.throws(function () { g.saveCategories(cats.concat([{ type: 'Expense', bucket: 'Personal', category: 'petrol' }])); }, /Duplicate/);
  assert.throws(function () { g.saveCategories([{ type: 'Expense', bucket: 'Personal', category: 'X', monthlyBudget: -1 }]); }, /negative/);
  assert.throws(function () { g.saveCategories([]); }, /empty/);
});

test('missing ids give a helpful error', function () {
  var g = load('2026-12-03');
  g.getAppData();
  assert.throws(function () { g.deleteTransaction('nope'); }, /not found/);
});

console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
