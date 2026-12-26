# Owner Dashboard API

**What this is:** the routes the Owner Dashboard's Worker uses to read projects, goals and services from Gem Life and to save goals (#797, part of #580). The Worker side is in GemsForge/professional-portfolio, `lib/owner-dashboard-gemlife.ts`.

**Status:** built, not reachable by the dashboard yet. That needs hosting behind a Cloudflare Tunnel (#581) and the Worker secrets.

## Routes

| Call | Scope | What it does |
|---|---|---|
| `GET /api/dashboard/projects` | `dashboard:read` | `{ "projects": [...] }` |
| `GET /api/dashboard/goals` | `dashboard:read` | `{ "goals": [...] }` |
| `GET /api/dashboard/services` | `dashboard:read` | `{ "services": [...] }`, GemsForge services only |
| `POST /api/dashboard/goals` | `dashboard:write` | Creates a goal and answers with it (201) |
| `PATCH /api/dashboard/goals/{id}` | `dashboard:write` | Changes the fields sent and answers with the goal (200) |

- **Fields:** a project has `id`, `name`, `status`, `updatedAt` and `notionPageId`. A goal adds `projectId`, `scope`, `nextStep`, `progress` (0 to 1), `githubRepo`, `milestoneNumber` and `milestoneUrl`. A service adds `category` and `url`. An empty field is left out.
- **Tables:** projects and goals are the `Projects` and `Goals` tables the [GemsForge import](Notion-Import.md) creates.
- **Services:** only rows that came from a Notion import and have no expense group. The `Services` table also holds personal accounts, so those, and every amount, account number and note, are never sent. **Example:** a service added by hand in Gem Life doesn't appear, and neither does an imported one filed under "Housing".

## Saving a goal

- **Needed for a new goal:** `name`, `projectId` and `status`.
- **Clearing a field:** send `null` or empty text. Name, project and status can't be cleared.
- **Options:** `status` and `scope` must be options of those properties in Gem Life.
- **Milestone link:** a new `githubRepo` or `milestoneNumber` also rewrites `milestoneUrl`, which can't be sent. A number needs a repository.
- **Same checks as the app:** saves go through `SchemaPageService`. No route writes its own SQL.

**Example: move a goal to its next milestone.**

```http
PATCH /api/dashboard/goals/goal-1
Authorization: Bearer gfc_…

{"status":"In progress","milestoneNumber":6}
```

## Errors

| Status | When |
|---|---|
| **400** | The body isn't a JSON object of plain values |
| **401** | No token, or an unknown or revoked one |
| **403** | The token lacks the scope, or the route isn't in the table above |
| **404** | No such goal in your hub, or the import hasn't created the table |
| **422** | A field is missing, unknown or not allowed; `reason` says which |

## The dashboard's token

- **Two locks:** Cloudflare Access lets the Worker through the Tunnel, and Gem Life checks its own client token. The Worker must send both: the Access headers and `Authorization: Bearer gfc_…`.
- **Create it:** `POST /client-tokens` with an owner session and both scopes, as in [Project notebooks](Notebooks.md#how-a-tool-signs-in). Store it only as a Worker secret.
- **Reach:** these routes and nothing else. Revoke it with `DELETE /client-tokens/{id}`.

**Example:**

```json
{"name":"owner dashboard","scopes":["dashboard:read","dashboard:write"]}
```
