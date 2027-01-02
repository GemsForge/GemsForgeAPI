# Budget

**What this is:** a monthly plan for each category, and what was logged against it. It follows the owner's Google budget tracker in its Transactions mode. Story: [#846](https://github.com/GemsForge/GemsForgeAPI/issues/846).

## Use it

| To do | Where |
|---|---|
| **See a month** | **Budget** in the sidebar, then the arrows beside the month |
| **See one category** | Its name in **Budget**, **Income and transfers** or **Where the money went**, or its slice of the ring. **All categories** goes back |
| **Log money in or out** | **Log money**, beside the month |
| **Log many at once** | [Import a bank's file](Bank-Imports.md), from **Accounts** |
| **Log a refund** | **Log money**, then tick **Refund**. It is saved as an amount below zero, as in the sheet |
| **Change a target or kind** | The pencil beside a category. Enter, or leaving the field, saves it |
| **Add a category** | **New category**, at the foot of the Budget card |
| **Open a service** | An entry's description in **Transactions**, once the entry has a service. Without one, the description opens the entry |
| **Choose a service** | **Service** in **Log money**, or the pencil beside an entry. **No service** clears it |
| **Choose the account it was paid from** | **Account** in the same two places, once you have [an account](Financial-Accounts.md). Its name then shows under the description and opens the account |
| **Open an entry that has a service** | The pencil beside it, then **Open this transaction** |
| **Download** | **Download** on a card saves that table as a CSV file, which any spreadsheet opens |

**Example:** *Groceries* has a target of $450. Log $64.15 to it on 13 March, and March shows $64.15 spent and $385.85 left.

## How it adds up

- **Amount:** a transaction's `Total`, or its `PaidPrice` when it has no total.
- **Kinds:** Expense counts as spending and Income as income. Transfer, such as a card payment, counts as neither.
- **Close to a target:** what is left changes color at 75% of a target, and gains a warning sign at 85%, as in the sheet.
- **Trend:** the month and the five before it. A category counts there as the kind it has now.
- **Share:** a category's part of the month's spending. Refunds above spending get no share.
- **Left out:** anything in Trash, and entries with no usable date or no amount. The page says how many entries it couldn't place.
- **One target for every month:** changing it changes past months too, as in the sheet.

**Example:** a card payment of $200 is listed under Transfers, and **Spent** stays the same.

## The data

- **`BudgetTargets`** holds the kind and monthly amount, one row for each `BudgetCategories` row. A category without one is an Expense with no target.
- **Nothing is stored twice:** what was logged is added up from `Transactions` each time.
- **A transaction's service** (#848) is a link in the **Service** relation between Transactions and Services, made the first time one is chosen. The service's page lists its transactions under **Relations**. The Budget page keeps one service for each entry; if the relation's own screens link more, it opens the first.
- **A transaction's account** (#859) works the same way, in the **Account** relation between Transactions and FinancialAccounts. A closed account stays on its entries and isn't offered for new ones.
- **Why a relation:** the service and the account are optional and both pages show the link, so no table changed. A reference every row needs, such as its category, stays a foreign key.
- **Without the table,** every route answers 503 and the page links to **Local Databases**. See [Budget targets in the promotion workflow](Database-Promotion-Workflow.md#budget-targets-846).

**Routes** (owner sessions only; another hub's category answers 404):

| Route | Does |
|---|---|
| `GET /budget?month=YYYY-MM` | The month's totals, categories and transactions, six months of history, and the services and accounts to choose from |
| `PUT /budget/targets/:categoryID` | Sets the kind, the monthly amount or both; answers 204 |
| `POST /budget/transactions` | Saves a transaction under the next `TRX-` ID, with a `serviceID` and an `accountID` if you send them; answers 201 |
| `PUT /budget/transactions/:id/service` | Chooses the entry's service, or clears it with `{ "serviceID": null }`; answers 204 |
| `PUT /budget/transactions/:id/account` | Chooses the entry's account, or clears it with `{ "accountID": null }`; answers 204 |

**Example:** `PUT /budget/targets/12` with `{ "monthlyAmount": 450 }` keeps the category's kind. `PUT /budget/transactions/TRX-0101/service` with `{ "serviceID": 2 }` makes that entry's description open service 2.

## What comes later

**Views:** quarterly, yearly and year-end.

**Roadmap:** loans, bills, cards, investments, syncing with the sheet and its dashboard are mapped in [#847](https://github.com/GemsForge/GemsForgeAPI/issues/847).
