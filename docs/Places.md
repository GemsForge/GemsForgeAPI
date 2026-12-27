# Places

**What this is:** a nested list of where things are, from your home down to a drawer. Anything in the app can be linked to a place, and each place lists what is in it. Story: [#709](https://github.com/GemsForge/GemsForgeAPI/issues/709).

## Use it

| To do | Where |
|---|---|
| **Add a place** | **Places** in the sidebar, or **Places inside** on a place's page |
| **Change a place** | **Edit** beside it in any list opens its **Details**. Choose **Save** when you're done |
| **Put things in a place** | **Add things here** on its page, then choose the table and the records |
| **See where a thing is** | Its record page shows the full path, such as `Home › Office › Cabinet A` |
| **Say where a paper original is** | **Kept at**, under any file |
| **Pin places on a floor plan** | Add a floor plan image to the room, then **Move pins** |
| **Open a place from an avatar room** | Choose **Avatar room object** in the place's details |

**Example:** put *Sample lamp* in *Cabinet A*. The pages of *Cabinet A*, *Office* and *Home* all list it.

- **Keyboard:** a pin moves with the arrow keys, 1% at a time, or 5% with Shift. Without a floor plan, the tree does the same job.
- **Delete:** a place with places inside it can't be deleted. Otherwise the page says how many links go. The things, files and pictures stay.

## Move Home Inventory locations

**How a typed location becomes a place**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart LR
  A["<b>Preview</b><br/>items grouped by location"] --> B["<b>You choose</b><br/>a place for each location"]:::key
  B --> C["<b>Backup</b><br/>checked before anything changes"]
  C --> D["<b>Links added</b><br/>typed text kept as Location note"]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** nothing changes until you approve; a location left as it is stays as it is.

- **Where:** **Match Home Inventory locations to places**, at the foot of the Places page. It needs the operator's session.
- **Suggestions:** a location that says the same as one place's name or path is filled in. Two places that fit suggest nothing.
- **Refused, with nothing changed:** no backup can be made, or the items changed since the preview.

**Example:** `Office, Cabinet A` suggests `Home › Office › Cabinet A`. After the move the item links there and its **Location note** still reads `Office, Cabinet A`.

## The data

| Table | Holds |
|---|---|
| **`LifePlaces`** | Name, kind, parent, photo, floor plan, pin, avatar room and object, order, notes |
| **`FilePlaces`** | One row per file: the place its paper original is kept |

- **Things in a place** are links of a flexible relation to `LifePlaces` ([Workspace](Workspace.md)), so no table gets a new column. The first **Add things here** for a table adds its relation, or uses the one you made.
- **Loops:** a place can't be moved inside itself or anything in it.
- **Name:** the table is `LifePlaces`, titled "Places", so a table of your own called `Places` keeps working.
- **Pins** are fractions of the parent's picture. Moving a place to another parent clears its pin.

**Routes** (owner sessions only; another hub's place answers 404):

| Route | Does |
|---|---|
| `GET`, `POST /places` | Lists every place with its path; adds one |
| `GET`, `PATCH`, `DELETE /places/:id` | Reads, changes or deletes one. Delete needs `?expectedLinkCount=` from the next route |
| `GET /places/:id/removal` | How many places and links are in it |
| `GET /places/:id/contents` | Records and files in it and in the places inside it |
| `POST /places/relations` | The relation that links a table to places, made when missing |
| `GET`, `POST /places/inventory-locations` | Operator only. The preview above, and the move |
| `GET`, `PUT`, `DELETE /file-metadata/:id/place` | Where a file's paper original is kept |

## Avatar rooms

**Which place an object opens:** the place that names the room and object, then `place` in the room's `scene.json`, then `place` in `hotspots.json`, which the Blender script writes from the object's `place` property. A place that no longer exists is passed over, and an object without one opens its usual page.

**Example:** choose *My Space, Bookshelf* in the details of *Bookcase*. The bookshelf in My Space then opens *Bookcase*.

## Before it works on a database

**Update needed:** `CreatePlaces` must run first. See [Places](Database-Promotion-Workflow.md#places-709). Until then `/places` says so, and everything else works as before.
