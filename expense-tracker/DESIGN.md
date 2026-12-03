# Money Tracker: Design

## Who it's for
One person who manages a household budget that includes supporting parents. That person also has their own personal spending, invests every month, repays loans, and works toward savings goals.

## Decisions
| Topic | Decision |
|---|---|
| Platform | Mobile-first web app |
| Backend / storage | Google Apps Script web app bound to a Google Sheet (free, Google sign-in, data stays in the user's Drive) |
| Users | Single user (access: *only myself*) |
| Currency | INR (₹), Indian digit grouping (₹1,25,000) |
| Charts | Chart.js 4 (CDN). Fixed categorical palette, validated for colour-vision deficiency in light and dark mode |

## Money model
| Stream | Type | Bucket | Examples |
|---|---|---|---|
| 🏠 Home & Family | Expense | Home & Family | Rent/maintenance, groceries, parents' medical, electricity, internet, household help, repairs |
| 🧍 Personal | Expense | Personal | Petrol, food outside, shopping, entertainment, subscriptions |
| 💵 Income | Income | Income | Salary, bonus, interest/dividends |
| 📈 Investments | Investment | Investments | Mutual fund SIP, stocks, PPF/EPF, FD/RD, gold |
| 🏦 Loans | EMI | Loans | Home, car and personal loan EMIs |
| 🎯 Goals | n/a (Phase 2) | | Emergency fund, trip, car, parents' medical fund |

"Home" and "Parents" are a single bucket, **Home & Family**.

**Monthly cash flow:** Income − Home & Family − Personal − EMIs − Investments = **Left over**.
**Saved & invested %** = (Income − spending − EMIs) / Income.

## Screens
1. **Add:** a type selector (Expense, Income, Invest, EMI), a bucket selector for expenses, the amount, category chips, date and note. Below it is a list of recently added entries.
2. **Dashboard:** month switcher; Income / Spent / Left over tiles; a "where the money went" split bar with a cash-flow table; per-category budget bars (green under 80%, amber at 80–100%, red over, each with an icon and text); a 6-month stacked bar chart of outflows with an income line, plus a table view.
3. **History:** month, type and bucket filters plus search, grouped by day with daily totals. Tap an entry to edit or delete it.
4. **More:** recurring entries (add, edit, pause, delete) and the budgets & categories editor.

## Phases
- **Phase 1 (built):** Add, Dashboard, History, budgets, recurring entries.
- **Phase 2:**
  - **Loans tab:** principal, rate and tenure, giving the EMI, outstanding principal, months left and interest paid. Prepayments show the months and interest they save. EMI transactions link to a loan.
  - **Goals tab:** target amount and date, with progress fed by linked investments and the monthly amount needed to stay on track.
  - Investments link to goals.
