# Gem Life profile, look and companions

Three Hub-owned tables store what Create My Gem saves (#631). They follow
`schemas/gem-life/profile/profile.schema.json`.

| Table | Holds | Rows |
|---|---|---|
| `GemLifeProfiles` | Facts: you, culture, home, life, health, privacy, preferences and constraints, one JSON column per section | One per Hub |
| `GemLifeLooks` | The avatar's look only | One per Hub |
| `GemLifeCompanions` | Name, kind and details | One per companion |

**Look is never a fact:** it has its own table and route. `PUT /gem-profile`
refuses a `look` section.

## API

Every route needs a signed-in session and only reads or writes that Hub.

- **`GET /gem-profile`** returns `{schemaVersion, sections, revision, updatedAt}`.
  Nothing saved yet reads as empty sections at revision `0`.
- **`PUT /gem-profile`** takes `{schemaVersion, sections, baseRevision}` and
  replaces all the facts. A section or field left out is cleared.
- **`GET /gem-look`** and **`PUT /gem-look`** work the same way, with `look` in
  place of `sections`.
- **`GET /gem-companions`** and **`POST /gem-companions`** list and add.
  `PUT /gem-companions/:id` changes one and needs `baseRevision`.
  `DELETE /gem-companions/:id` deletes it for good; it does not go to Trash.

**Example:** `{"schemaVersion":"1.1.0","look":{"skin_depth":"deep"},"baseRevision":0}`

| Status | Meaning |
|---|---|
| `409` | Saved elsewhere since `baseRevision`. The body holds the saved copy and nothing was overwritten. |
| `422` | A field or value the schema does not allow. The message names a known field and never repeats an answer. |
| `503` | The migration has not run in this database yet. |

## Keeping the API and the schema in step

`GemLifeProfileContract` lists the fields and values the API accepts.
`GemLifeProfileContractTests` compares it with the schema file and fails when
they differ, so change both in the same pull request.

`home.companions` is the survey's free-text answer. The companion rows are the
list the Console shows and edits.

**Planning answers** are private lists of text in `preferences` and `constraints` (schema 1.2.0).
For example, `preferences.support` can be `["One suggestion at a time"]` and
`constraints.time` can be `["No meetings before 9:00"]`. Older schema versions remain accepted.

## Privacy

The tables are protected from the generic table pages, CSV import and table
drops. Answers never appear in error messages. They are stored as plain text in
the SQLite file, so protect backups as you do the database.

## Migration

`AddGemLifeProfilePreferencesAndConstraints` adds two columns with empty JSON defaults. Profile routes return 503 until both exist. `CreateGemLifeProfileTables` only adds tables. Merging it changes no database.
It runs through the [reviewed live migration](Live-Migration-Preview.md), in the
order of the [promotion workflow](Database-Promotion-Workflow.md), and the owner
approves the FIT and PROD runs separately.
