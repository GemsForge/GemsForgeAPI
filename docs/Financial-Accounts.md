# Accounts

**What this is:** your bank, card, loan and investment accounts, each with its balances over time, and your net worth for any month. Story: [#859](https://github.com/GemsForge/GemsForgeAPI/issues/859).

## Use it

| To do | Where |
|---|---|
| **See net worth** | **Accounts** in the sidebar, then the arrows beside the month |
| **Add an account** | **Add account**, beside the month: a name, the bank and a group |
| **Update a balance** | The account's name, then **Update the balance**. A second balance for the same day replaces the first |
| **Import a bank's file** | **Import a file**, beside the month. See [Importing a bank's file](Bank-Imports.md) |
| **Fix a wrong balance** | The bin beside it in **Balance history**, then save the right one |
| **Link an address** | The account's name, then **Link records** under **Relations** |
| **See what an account paid for** | The account's **Relations**, which list its transactions once you choose the account on [a budget entry](Budget.md) |
| **Close or reopen** | **Edit account**, then set or clear **Closed on**. Its balances and transactions are kept |

**Example:** save $2,400 for *Everyday checking* on 30 September and $1,900 on 31 October. September shows $2,400 and October $1,900.

## How it adds up

- **Net worth:** cash and investments, minus cards and loans.
- **A month's balance:** the last one dated on or before the month's end. Each account shows that date and how old it is.
- **Cards and loans:** type what you owe as a plain amount. A card with a credit on it is below zero.
- **Closed accounts:** counted up to the month before the closing date's month, then listed apart.
- **No balance yet:** the account is listed and adds nothing.

**Example:** $7,000 in cash, $9,000 invested, $300 on a card and a $5,000 loan make a net worth of $10,700.

## The data

- **`FinancialAccounts`** holds the name, bank, group and closing date. **`AccountBalances`** holds one amount for each account and day.
- **Not `Accounts`:** that older table holds sign-ins.
- **No numbers:** a name or bank with seven or more digits in a row, spaces and dashes included, is refused, because it reads as an account or card number. The last four digits are fine. Nothing here signs in to a bank.
- **Addresses and transactions** are [flexible relations](Architecture.md), so neither table gained a column.
- **Other record tools** can't change these columns, so the number check always runs.

**Routes** (owner sessions only; another hub's account answers 404):

| Route | Does |
|---|---|
| `GET /finances/overview?month=YYYY-MM` | The month's totals, every account with its balance then, and six months of history |
| `GET /financial-accounts` | Every account with its newest balance |
| `POST /financial-accounts` | Adds an account; answers 201 |
| `PUT /financial-accounts/:id` | Replaces its name, bank, group and closing date; answers 204 |
| `GET /financial-accounts/:id/balances` | Its balances, latest first |
| `PUT /financial-accounts/:id/balances` | Saves `{ "date": "2031-03-31", "amount": 1900 }`; answers 204 |
| `DELETE /financial-accounts/:id/balances/:balanceID` | Removes one balance; answers 204 |

**Without the tables,** every route answers 503 and the page links to **Local Databases**. See [Accounts in the promotion workflow](Database-Promotion-Workflow.md#accounts-and-balances-859).

## What comes later

**To do:** daily updates through Plaid ([#851](https://github.com/GemsForge/GemsForgeAPI/issues/851)), and loan terms and holdings ([#847](https://github.com/GemsForge/GemsForgeAPI/issues/847)).
