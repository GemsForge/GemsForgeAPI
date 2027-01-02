# Chat

**What this is:** a page where you ask Claude a question inside Gem Life. Claude can look in the apps you connected to it, and each answer lists what it read. Story: [#862](https://github.com/GemsForge/GemsForgeAPI/issues/862), part of [#861](https://github.com/GemsForge/GemsForgeAPI/issues/861).

## Use it

| To do | Where |
|---|---|
| **Ask** | **Chat** at the top of the sidebar. Enter sends, Shift and Enter starts a new line |
| **See what an answer is based on** | **Where this came from**, beside the conversation. On a phone, an app's name under **Looked in** |
| **Stop an answer** | The square button. What was written so far is kept |
| **Open an old chat** | **Past chats**. On a phone, **All chats** |
| **Keep a copy** | **Export**, which downloads the chat and its sources as a Markdown file |
| **Delete a chat** | **Delete**, then **Delete** again |

**Example:** ask "When did I plan to plant beans?" The answer says *Notion, 1 opened*, and the column links to the *Garden plan* page it read.

## Set it up

- **Install Claude Code** on the Mac that runs Gem Life: [Anthropic's instructions](https://code.claude.com/docs/en/setup).
- **Then sign in:** run `claude auth login` in Terminal and choose your Claude account.
- **Connect apps** in Claude's own settings. They come along by themselves.

**Your Claude settings:** they are loaded, because without them Claude Code leaves out your connected apps. Hooks are turned off, and your saved permissions don't count here.

**Another place:** Gem Life looks in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. Set `GEM_LIFE_CLAUDE_PATH` to the program's full path if yours is somewhere else.

**Use of your plan:** questions count toward your Claude plan's limits. Gem Life has no Claude key or password of its own.

## What it can and can't do

- **It only reads.** The tools it may use are listed in [`ClaudeLookups.swift`](../Sources/Services/Chat/ClaudeLookups.swift): searching and opening in Notion, Gmail, Google Calendar, Drive, Docs and Sheets. Claude Code asks Gem Life before each tool, also where you once chose "always allow" in Claude, and Gem Life says yes only to that list. Everything else is refused, including sending, changing, running commands and reading files on the Mac.
- **An unlisted app** shows *Not used here yet*. To add one, list its reading tools there.
- **It can't see your records.** Nothing in Gem Life's tables reaches it: it knows only what you type in the chat and what it finds in your apps.
- **What leaves the Mac:** your messages in that chat and what Claude reads go to Anthropic, as in any Claude app.

**Example:** ask it to email someone and it says it can't from here.

## Without Claude

**Nothing else needs it.** With Claude missing, signed out or offline, the page says what to do, and saved chats still open, export and delete.

## The data

- **`ChatConversations`** holds each chat's title and dates. **`ChatMessages`** holds your questions, the answers, and each answer's sources.
- **Only Gem Life keeps the chat.** Claude Code is told not to save it, so the earlier messages are sent again with each question, newest first, up to 40,000 characters.
- **Other record tools** can't read or change these tables.

## How it works

- **What triggers it:** sending a message. The API starts the `claude` program for that one question in an empty folder, without Gem Life's passwords, paths or keys, and ends it after 5 minutes at most.
- **If you leave the page,** the answer still finishes and is saved. At most 3 questions are answered at once, one in each chat.

**Routes** (owner sessions only; another hub's chat answers 404):

| Route | Does |
|---|---|
| `GET /chat/agents` | Says if Claude is ready, missing or signed out, and which apps it has |
| `GET /chat/conversations` | Every chat, newest first |
| `GET /chat/conversations/:id` | One chat with its messages |
| `POST /chat/ask` | Takes `{ "conversationID": "…", "text": "…" }` and answers with one JSON object a line as the answer is written. Without an ID it starts a chat |
| `POST /chat/conversations/:id/stop` | Stops the answer being written |
| `DELETE /chat/conversations/:id` | Deletes a chat and its messages; answers 204 |

**Without the tables,** the chat routes answer 503 and the page links to **Local Databases**. See [Chats in the promotion workflow](Database-Promotion-Workflow.md#chats-862).

**Another agent** is a type that follows [`ChatAgent`](../Sources/Services/Chat/ChatAgent.swift). Nothing else in the API knows that it is Claude.

## What comes later

**To do:** a panel to ask from beside any page, a choice of agent, and a way to ask when the Mac is off. They are planned in [#861](https://github.com/GemsForge/GemsForgeAPI/issues/861).
