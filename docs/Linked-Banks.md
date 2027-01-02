# Linked banks

**What this is:** banks that update your [accounts](Financial-Accounts.md) by themselves, once a day, through [Plaid](https://plaid.com). It works without AI and is optional: without it, type balances by hand or [import a file](Bank-Imports.md). Story: [#851](https://github.com/GemsForge/GemsForgeAPI/issues/851).

## Use it

| To do | Where |
|---|---|
| **Link a bank** | **Accounts**, **Linked banks**, **Link a bank**, then **Open Plaid's page**. Sign in there, and come back |
| **Say which account it fills** | The field beside each of the bank's accounts. **Add as a new account** makes one |
| **Decide about waiting entries** | **Review**, then **Save** |
| **Fetch today's news now** | **Update now** |
| **Take back a day's entries** | **Import a file**, **Past imports**, then **Undo** |
| **Approve again** | Shown when the bank's permission ended, and two weeks before a known end |
| **Stop** | **Unlink**. Your accounts, balances and entries stay |

**Example:** you link First Made-up Bank and match its `Checking 0001` to Everyday checking. Its balance is saved with today's date, and the last months of entries wait for your review.

## What comes in by itself

**Assumption, easy to change:** an entry is added without asking only when all three are true.

- **New:** the bank dated it on or after the day you matched the account.
- **No lookalike:** nothing you have might be the same entry, by the [rules for files](Bank-Imports.md#how-a-line-is-matched).
- **Familiar:** an earlier entry with the same words gives it a category. One that reads like a transfer needs a Transfer category.

**Everything else waits** for you. Pending entries are counted, never added; the posted one takes their place.

**Example:** you put `CORNER MARKET 0412` under Groceries in the review. Tomorrow's `CORNER MARKET 0977` comes in as Groceries. `RIVER CINEMA` is new to you, so it waits.

**When the bank changes its mind:** an entry it added follows the change, unless you changed the entry since. One the bank removes goes to Trash.

## When it runs

- **Daily:** Gem Life checks shortly after it starts and every 15 minutes, and asks a bank again when its last update is over a day old. Nothing runs while Gem Life is closed.
- **After a failure:** it tries again each hour. The page shows **Needs attention**, and what you have stays with its date.
- **Real or made-up banks:** only the everyday app (`GEMLIFE_ENVIRONMENT=prod`) asks real banks. `dev` and `fit` use Plaid's sandbox. `PLAID_ENVIRONMENT=sandbox` or `production` overrides that.

## Set it up once

1. **Create a Plaid account** at [dashboard.plaid.com](https://dashboard.plaid.com/signup) and choose the free Trial plan. Only the owner can accept its terms.
2. **Save the keys** in the macOS Keychain with the `keychain-tokens` helper. Copy each one from Plaid's **Keys** page, then run its line:

   ```bash
   T=.claude/skills/keychain-tokens/scripts/token.mjs
   node $T save "plaid/client id" --from-clipboard
   node $T save "plaid/sandbox secret" --from-clipboard
   node $T save "plaid/production secret" --from-clipboard
   ```

3. **Open Linked banks** in Gem Life. The first time, macOS may ask whether `security` may use an item.

**Start with the sandbox:** the client ID and sandbox secret are enough to try made-up banks in the test copy.

**10 free logins:** the Trial plan allows 10 real bank logins in total. Unlinking doesn't give one back, so **Approve again** is the way to repair a link. The page counts the logins linked from this Mac.

## The data

- **`BankLinks`** holds one row for each login: the bank's name, when it last updated and what is wrong. **`BankLinkAccounts`** holds its accounts and the one each fills. **`BankLines`** holds what the bank listed, and which lines you left out.
- **Added entries** are ordinary transactions, recorded in `BankImports` like a file's.
- **Never in the database, its backups, logs or the Console:** the Plaid keys and bank tokens. They are in the login Keychain, under `gemsforge-plaid` and `gemsforge-plaid-banks`. Programs you run on this Mac can ask for them, as for your other tokens.
- **Your bank password** is typed on Plaid's page only. Gem Life never sees it. Plaid does see your transactions and balances.
- **A copied database** shows its links without updating them, because their tokens belong to another environment or Mac.
- **Limits:** US dollars only, and up to 24 months of history. Loan terms and holdings are not fetched.

**Routes** (owner sessions only; another hub's link or account answers 404):

| Route | Does |
|---|---|
| `GET /bank-links` | Every link, its accounts, what waits and the logins used |
| `POST /bank-links/page` | Opens a Plaid page, for a new bank or to approve one again |
| `POST /bank-links/page/finish` | Collects the result: `Waiting`, `Stopped` or `Linked` |
| `PUT /bank-links/accounts/:id` | Says which account a bank's account fills; answers 204 |
| `POST /bank-links/:id/update` | Updates one bank now; answers 204 |
| `DELETE /bank-links/:id` | Unlinks at Plaid and here; answers 204 |
| `GET /bank-links/waiting/:accountID` | The entries waiting in one account |
| `POST /bank-links/waiting/:accountID` | Saves the decisions about them, or 409 when the entries changed |

**When Plaid or the bank fails,** a route answers 424 with the reason. **Without the tables,** it answers 503. See [Linked banks in the promotion workflow](Database-Promotion-Workflow.md#linked-banks-851).
