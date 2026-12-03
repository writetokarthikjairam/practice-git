# 💰 Money Tracker

A personal finance tracker that runs as a Google Apps Script web app, with **your Google Sheet as the database**. It's free and needs no server. Only your Google account can open it.

**Phase 1 features**
- **Quick Add:** log an Expense, Income, Investment or EMI in a few taps. Expenses go into one of two buckets, **Home & Family** or **Personal**.
- **Dashboard:** monthly cash flow (Income − Home & Family − Personal − EMIs − Investments = Left over), savings rate, budget progress bars, and a 6-month trend chart with a table view.
- **History:** filter by month, type and bucket, search notes, and tap an entry to edit or delete it.
- **Recurring entries:** rent, EMIs, SIPs and salary are added automatically on their due date. A daily trigger does this, and the app also catches up on every load.
- **Budgets & categories:** set monthly limits per category and add or remove categories.

See [DESIGN.md](DESIGN.md) for the full design and the Phase 2 roadmap (loans and goals).

---

## Setup (about 5 minutes)

1. **Create the sheet.** Go to [sheets.new](https://sheets.new) and name it something like *Money Tracker*.
2. **Open the script editor.** In the sheet, choose **Extensions → Apps Script**.
3. **Add the code.** In the Apps Script editor:
   - Replace the contents of `Code.gs` with [`Code.gs`](Code.gs).
   - Click **＋ → HTML** three times to create `Index`, `styles` and `app.js`. The editor adds `.html` itself. Paste in [`Index.html`](Index.html), [`styles.html`](styles.html) and [`app.js.html`](app.js.html).
   - Optional: under **Project Settings**, tick *Show "appsscript.json" manifest file in editor*, then paste in [`appsscript.json`](appsscript.json). This sets the Asia/Kolkata timezone and "only me" access.
4. **Run setup once.** Choose `setup` in the function dropdown and click **Run**. Google asks for permission. Because this is your own unpublished script, you'll see *"Google hasn't verified this app"*: click **Advanced → Go to … (unsafe)** and then **Allow**. Setup creates the `Transactions`, `Categories` and `Recurring` tabs and a daily 6 AM trigger for recurring entries.
5. **Deploy.** Choose **Deploy → New deployment → ⚙ → Web app**, with:
   - *Execute as:* **Me**
   - *Who has access:* **Only myself**

   Click **Deploy** and copy the **Web app URL**.
6. **Add it to your phone.** Open the URL in Chrome or Safari and choose **Add to Home Screen**.

### Updating after a code change
Paste in the new code, then go to **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. The URL stays the same.

### Using [clasp](https://github.com/google/clasp) instead of copy-paste
```bash
npm i -g @google/clasp && clasp login
cd expense-tracker
clasp clone <scriptId>      # Script ID is under Apps Script → Project Settings
clasp push                  # uploads Code.gs, *.html, appsscript.json (dev/ is ignored)
```

---

## How the data is stored

| Tab | Columns |
|---|---|
| `Transactions` | id, date, amount, type (Expense / Income / Investment / EMI), bucket, category, note, recurringId, createdAt |
| `Categories` | type, bucket, category, monthlyBudget |
| `Recurring` | id, name, amount, type, bucket, category, note, frequency (Monthly / Weekly / Yearly), startDate, nextDate, active |

You can read and analyse the data in the sheet directly. If you edit cells by hand, keep the `id` columns intact, and keep dates as dates.

- **Monthly recurring entries keep their day of month.** An entry on the 31st runs on Feb 28 and then on Mar 31.
- **Backdated recurring entries fill in the past.** If you create one with a start date in the past, every entry from that date up to today is added.
- **Deleting a recurring entry keeps its history.** Entries it already created stay in History.

---

## Development

No Google account is needed to work on the app locally.

```bash
cd expense-tracker
npm test                      # backend tests: runs Code.gs against an in-memory fake of Google Sheets
npm run preview               # builds dev/preview.html: the real UI + real Code.gs with sample data
```

Open `dev/preview.html` in a browser. Nothing is saved; reload to reset. The preview loads Chart.js from the CDN. To work offline, pass a local copy: `node dev/build-preview.js --chartjs=path/to/chart.umd.js`.
