# Importing a bank's file

**What this is:** bringing the transactions in a file from your bank into one of your [accounts](Financial-Accounts.md), with a preview first and an undo after. It works without AI and asks nothing outside your computer. Story: [#850](https://github.com/GemsForge/GemsForgeAPI/issues/850).

## Use it

| To do | Where |
|---|---|
| **Start** | **Accounts**, then **Import a file** |
| **Choose** | The account, then the CSV, QFX or OFX file you downloaded from your bank |
| **Decide about possible matches** | **Same entry** keeps the one you have. **Add it** saves one more. **All the same** and **Add all** answer for every one |
| **Choose categories** | Beside each new entry. Entries that read alike share one. The field above the list fills every one still without |
| **Leave an entry out** | Clear its box. The next file that holds it offers it again |
| **Update the balance** | Stays ticked when the file holds a balance. Change the amount if the bank writes it differently |
| **Save** | **Import** |
| **Undo** | **Past imports**, then **Undo** |

**Example:** you logged rent of $1,200 by hand on 21 December. The bank's file lists it on 23 December. It shows under **Possible matches**, and **Same entry** keeps your one entry and links it to the account.

## How a line is matched

| Shown as | When |
|---|---|
| **Already imported** | This account already took in the same line: the same bank ID, or the same date, amount and description |
| **Possible match** | An entry in this account, or in none, has the same amount within 5 days. So does a Transfer entry in another account: it may be the other side |
| **New** | Everything else |

- **Counted, not merged:** two $5 coffees on one day are two lines. If an earlier file held one of them, the other is new.
- **One entry, one line:** an entry is offered for the closest line only, so a second purchase stays new.
- **CSV after QFX:** the two kinds of file share no ID, so lines you already have come up as possible matches.
- **Changed since the preview:** nothing is saved, and the page shows a new preview.

## What is saved

- **Spending, income and transfers** follow the category's kind in the [Budget](Budget.md). Money out in an Expense category is spending, and money in is a refund. A Transfer category counts as neither.
- **Suggested category:** the one your newest entry with the same words has, then a Transfer category for a card payment or a move between accounts, then the one the named service last had.
- **Service:** linked when the description holds the service's name as whole words, or an earlier entry like it had one.
- **Balance:** saved on the file's own date. A card or loan keeps what you owe as a plain amount.

**Example:** `PAYMENT TO BLUE CARD` of $200 gets your Transfer category, so **Spent** stays the same.

## CSV columns

- **Guessed** from their names, or from what they hold when the file has no names. **Columns in this file** shows the guess and lets you change it.
- **Remembered** for the account, for the next file with the same columns.
- **Signs:** money out is below zero in most files. Tick **Purchases are written above zero** for a card that does the opposite.
- **Dates:** the month comes first, unless a day above 12 shows that the day does.
- **Limits:** 4 MB and 2,000 lines. Lines with no date or amount are listed, not guessed.

## The data

- **`BankImports`** holds one row for each file: its name, account, columns and the balance it saved and replaced. **`BankImportEntries`** holds each line's date, description, amount and bank ID, and the transaction it became or matched.
- **The file isn't kept.** A long number in its name is cut to its last four digits, and the account number inside a QFX file is never saved. Descriptions are kept as the bank wrote them.
- **Undo** deletes the entries the import added, with any changes made to them. It puts back the balance it replaced, unless you changed it since. Entries it only matched stay, without the account link it gave them.
- **A deleted entry stays known,** so the same file doesn't bring it back.

**Routes** (owner sessions only; another hub's account or import answers 404):

| Route | Does |
|---|---|
| `POST /bank-imports/preview` | Reads a file's text and compares it. Saves nothing |
| `POST /bank-imports` | Saves the decisions made about that preview, all or none; answers 201, or 409 when the entries changed |
| `GET /bank-imports` | Every import, newest first |
| `DELETE /bank-imports/:id` | Undoes one; answers 204 |

**Without the tables,** every route answers 503 and the page links to **Local Databases**. See [Bank imports in the promotion workflow](Database-Promotion-Workflow.md#bank-imports-850).

## Without a file

**Linked banks** bring the same entries in every day, with the same matching, review and undo ([#851](https://github.com/GemsForge/GemsForgeAPI/issues/851)). See [Linked banks](Linked-Banks.md).
