# Chat

**What this is:** a page where you ask Claude something inside Gem Life. Claude can look at your pages and tables and in the apps you connected to it. It adds a page, or changes something in those apps, when you allow it. Stories: [#862](https://github.com/GemsForge/GemsForgeAPI/issues/862), [#864](https://github.com/GemsForge/GemsForgeAPI/issues/864), [#873](https://github.com/GemsForge/GemsForgeAPI/issues/873), [#869](https://github.com/GemsForge/GemsForgeAPI/issues/869) and [#894](https://github.com/GemsForge/GemsForgeAPI/issues/894), part of [#861](https://github.com/GemsForge/GemsForgeAPI/issues/861).

## Use it

| To do | Where |
|---|---|
| **Ask** | **Chat** at the top of the sidebar. Enter sends, Shift and Enter starts a new line |
| **Attach a picture or PDF** | The paperclip under the message box. You can also paste a file or drop it on the box |
| **See what an answer is based on** | **Where this came from**, beside the conversation. On a phone, an app's name under **Looked in** |
| **Read code in an answer** | Each block has its language's colors, as on your pages. A block that names no language is plain |
| **Ask about your tables** | Say "my tables" or "this app". A card asks before Claude reads the records in a table |
| **Ask about a page** | Name it, such as "my planting plan". The page is listed with the answer and opens in Gem Life |
| **Get a new page** | Ask for it, and say which space it belongs in. A card shows the title, place and text before it is made |
| **Use one of your skills** | The **Skill** list under the message box. It stays chosen in that chat |
| **Let Claude change something** | Ask for it. A card shows the app, the action and everything Claude would send. Press **Allow** or **Don't allow** |
| **See what was changed** | The list under each answer: done, not allowed, failed, or to be checked |
| **Stop an answer** | The square button. What was written so far is kept, and a change still waiting is kept as not allowed |
| **Open an old chat** | **Past chats**. On a phone, **All chats** |
| **Keep a copy** | **Export**, which downloads the chat and its sources as a Markdown file |
| **Delete a chat** | **Delete**, then **Delete** again |

**Example:** ask "When did I plan to plant beans?" The answer says *Notion, 1 opened*, and the column links to the *Garden plan* page it read.

## Set it up

- **Install Claude Code** on the Mac that runs Gem Life: [Anthropic's instructions](https://code.claude.com/docs/en/setup).
- **Then sign in:** run `claude auth login` in Terminal and choose your Claude account.
- **Connect apps** in Claude's own settings. They come along by themselves.

- **Your Claude settings:** they are loaded, because without them Claude Code leaves out your connected apps. Hooks are turned off, and your saved permissions don't count here.
- **Another place:** Gem Life looks in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. Set `GEM_LIFE_CLAUDE_PATH` to the program's full path if yours is somewhere else.
- **Use of your plan:** questions count toward your Claude plan's limits. Gem Life has no Claude key or password of its own.

## What it can and can't do

- **It looks by itself.** The tools it may use without asking are listed in [`ClaudeLookups.swift`](../Sources/Services/Chat/ClaudeLookups.swift): searching and opening in Notion, Gmail, Google Calendar, Drive, Docs and Sheets.
- **It changes only with your yes.** Any other tool of those six apps waits for **Allow**, each time. The app gets exactly what the card shows. Without an answer in 30 minutes, it counts as a no.
- **Everything else is refused,** including other apps, running commands and reading files on the Mac. Claude Code asks Gem Life before each tool, also where you once chose "always allow" in Claude.
- **An unlisted app** shows *Not used here yet*. To add one, list its reading tools there.
- **It finds and reads your pages** by itself, and asks before it adds one. See [Your pages](#your-pages).
- **It sees your tables,** and asks before it reads the records in them. See [Your tables](#your-tables).
- **What leaves the Mac:** your messages and files in that chat and what Claude reads go to Anthropic, as in any Claude app.

- **An email's draft** can't be sent by its ID, because the card couldn't show what is in it. Claude has to give the whole text.

**Example:** ask "Put sowing the beans on my calendar on Monday at 9." The card says *Create event in Google Calendar?* with the title, start and end. Press **Allow**, and the event is made.

## Pictures and PDFs

| Limit | Value |
|---|---|
| **Kinds** | PNG, JPEG, GIF and WebP pictures, and PDFs |
| **In one message** | 5 files, up to 10 MB each and 20 MB together |

- **Where they go:** each file is saved with your question in Gem Life's folder for files, and goes to Anthropic when you press **Send**.
- **Large pictures** are made smaller first, to 2,000 pixels on the longest side.
- **Later questions in the chat** take the earlier files along, newest first, up to 20 MB. Claude is told the names of those that don't fit.
- **Deleting the chat** deletes its files, except one that you also use on a page or in a record's text.
- **What it can't read yet:** Word, Excel and other files.

**Example:** attach a photo of a seed packet and ask "When do I sow these?" Claude reads the packet and answers.

## Your pages

| What Claude can do | Asks first? |
|---|---|
| **Find** a page by its title or space, and list your spaces | No |
| **Read** a page. Its text goes to Anthropic | No |
| **Make** a page with its text, in a space or under another page | Yes, on a card with the title, the place and the whole text |
| **Add** text at the end of a page | Yes, on a card with the page and the whole text |

- **How long a yes lasts:** for that one page or text, once. If Claude changes a word, it asks again.
- **What it can't do:** change, move or delete a page or anything on it, or add pictures and files.
- **What it never finds:** the page of a table record, because records need a yes of their own.
- **How the text looks:** the card shows it as Markdown, with marks such as `#` and `**`. On the page it has headings, lists, to-dos, quotes, callouts, code and simple tables.
- **How long a text can be:** 100,000 characters in one addition. A long page is read in parts of 40,000.

**Example:** ask "Start a bean diary in Garden." The card says *Create page in Gem Life?* with *Bean diary*, *Garden* and the first week. Press **Allow**, and the record under the answer links to the page. Press **Don't allow**, and nothing is made.

## Your tables

| What Claude can see | Asks first? |
|---|---|
| **Names** of your tables and fields, what a field links to, and how many records there are | No |
| **Counts** for each field: how many are empty, and how many different values there are | No |
| **Records** in a table | Yes, on a card with the table, the number of records and its fields |

- **How long a yes lasts:** for that one table, until the answer is finished. Your next question asks again.
- **What is hidden:** passwords and keys are left out, and an account number shows its last four digits, also after your yes. The card marks those fields.
- **What it never sees:** sign-ins, tokens, saved chats and the app's other own tables. Budget targets and account balances show their counts only.
- **What it can't do:** add, change or delete a record. Each part it reads is up to 200 records and 40,000 characters.

**Example:** ask "Audit my tables." Claude says that *Shelf* is empty in 2 of 5 seeds. To look for doubles it asks *Read records in Gem Life?* for *Seed Box*. Press **Don't allow**, and it answers from the counts alone.

## Your skills

- **Which ones:** the folders with a `SKILL.md` in `~/.claude/skills` and `~/.agents/skills` on the Mac that runs Gem Life. The first one with a name is used.
- **What happens:** Gem Life puts the skill's text in front of your question, with the `.md` and `.txt` files in its folder, up to 60,000 characters. Nothing in the folder runs.
- **What doesn't work here:** steps that run commands or scripts. Claude does the rest and says what is left for you. Skills that come with a plugin aren't listed yet.

**Example:** choose *garden-diary* and ask for a diary for the beans. The answer says *with garden-diary*.

## Without Claude

**Nothing else needs it.** With Claude missing, signed out or offline, the page says what to do, and saved chats still open, export and delete.

## The data

- **`ChatConversations`** holds each chat's title and dates. **`ChatMessages`** holds your questions, the answers, and each answer's sources, skill and changes.
- **Only Gem Life keeps the chat.** Claude Code is told not to save it, so the earlier messages are sent again with each question, newest first, up to 40,000 characters.
- **Attached files** are in `FileMetadata`, each with its message as the owner. A file's real kind is read from its first bytes, not from its name.
- **Other record tools** can't read or change these tables.

## How it works

- **What triggers it:** sending a message. The API starts the `claude` program for that one question in an empty folder, without Gem Life's passwords, paths or keys, and ends it after 5 minutes at most.
- **How asking works:** before a tool, Claude Code prints a question and waits. Gem Life says yes to a listed lookup, no to what is never allowed, and shows you the rest. Waiting for you doesn't count toward the 5 minutes.
- **How it reaches your pages and tables:** Claude Code passes the question back to the API that started it, and the API reads its own database. No port, key or other program is used. [`ChatWorkspace.swift`](../Sources/Services/Chat/ChatWorkspace.swift) holds the tools for tables and [`ChatWorkspacePages.swift`](../Sources/Services/Chat/ChatWorkspacePages.swift) those for pages. They refuse records and additions without your yes, whatever Claude Code does.
- **The same Markdown as the connector:** [`PageMarkdown.swift`](../Sources/Services/PageMarkdown.swift) follows the converter of the [workspace connector](../Tools/workspace-mcp/README.md). [One list of cases](../Tools/workspace-mcp/test/markdown-cases.json) tests both.
- **If you leave the page,** the answer still finishes and is saved. A change that waits for you is there when you come back. At most 3 questions are answered at once, one in each chat.

**Routes** (owner sessions only; another hub's chat answers 404):

| Route | Does |
|---|---|
| `GET /chat/agents` | Says if Claude is ready, missing or signed out, and which apps it has |
| `GET /chat/skills` | Your skills' names and descriptions |
| `GET /chat/conversations` | Every chat, newest first |
| `GET /chat/conversations/:id` | One chat with its messages, and the change that waits for you |
| `POST /chat/ask` | Takes `{ "conversationID": "…", "text": "…", "skill": "…" }` and answers with one JSON object a line as the answer is written. Without an ID it starts a chat. With files, it takes the same fields and `files[]` as multipart form data |
| `POST /chat/conversations/:id/changes/:changeID` | Takes `{ "isAllowed": true }` or `false`, once for each change; answers 204, or 409 when it isn't waiting |
| `POST /chat/conversations/:id/stop` | Stops the answer being written |
| `DELETE /chat/conversations/:id` | Deletes a chat with its messages and files; answers 204 |

**Without the tables,** the chat routes answer 503 and the page links to **Live Database**. See [Chats in the promotion workflow](Database-Promotion-Workflow.md#chats-862).

**Another agent** is a type that follows [`ChatAgent`](../Sources/Services/Chat/ChatAgent.swift). Nothing else in the API knows that it is Claude.

## What comes later

**To do:** changing a page or a record, skills that run commands, skills from plugins, a panel to ask from beside any page, a choice of agent, and a way to ask when the Mac is off. They are planned in [#861](https://github.com/GemsForge/GemsForgeAPI/issues/861).
