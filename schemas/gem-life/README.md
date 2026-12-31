# Gem Life Console schemas

**What this is:** JSON Schema (draft 2020-12) contracts for the Gem Life Console: your avatar, each room, its click areas and the HUD over it. They are plain, open files that the API, the Console and the Blender scripts share, and they work with no AI.

**Why it matters:** rooms and the HUD are settings that point at data GemsForgeAPI already has (a table, a Table View, a column). They never copy records, so the Workspace stays the one source of truth.

## The files

| File | Describes | Written by |
|---|---|---|
| **[common.schema.json](common.schema.json)** | Shared pieces: slugs, app links, assets (mirrors `FileMetadata`), bindings, source tags | Hand |
| **[profile/profile.schema.json](profile/profile.schema.json)** | Your profile, with `look` kept apart from facts | `profile/gen.py`, which also writes `profile/questions.json` |
| **[avatar.schema.json](avatar.schema.json)** | One GLB per outfit, a still image per outfit, viewer framing | Hand, from `gemlife_export_avatar.py` output |
| **[scene.schema.json](scene.schema.json)** | A room: backgrounds per camera, outfit, clickable objects, HUD | Hand |
| **[hotspots.schema.json](hotspots.schema.json)** | Click areas per camera, as fractions of the image | `gemlife_click_areas.py` |
| **[hud.schema.json](hud.schema.json)** | Top bar and side panel widgets | Hand, inside a scene |

**Blender scripts:** the `gemlife_*.py` scripts are in [Tools/blender](../../Tools/blender/README.md), with how to run them.

**Example:** [examples/](examples/) holds synthetic files for an avatar, three rooms (My Space, Create My Gem, Health) and one hotspots file. Table names such as `SampleTasks` are placeholders.

## Schema map

**Gem Life schemas map**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  S["<b>scene</b><br/>one room"]:::key
  S -- includes --> H[<b>hud</b><br/>panels over a room]
  S -. outfit id .-> A[<b>avatar</b><br/>GLB per outfit]
  S -. file path .-> HS[<b>hotspots</b><br/>Blender click areas]
  A -- look --> P[<b>profile</b><br/>your answers]
  Q[<b>questions.json</b><br/>survey catalog] --> G[<b>gen.py</b><br/>builds profile]
  G -- writes --> P
  H --> C[<b>common</b><br/>shared pieces]:::done
  A --> C
  HS --> C
  S --> C
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** solid lines are schema references (`$ref`); dotted lines are ids or file paths a file points to. Everything rests on common.

**Same map as a tree:**

```text
schemas/gem-life/
├── scene.schema.json        one room (start here)
│   ├── hud.schema.json      panels over the room (, inside each scene)
│   ├── → hotspots.json      by file path (written by Blender)
│   └── → avatar outfit      by outfit id
├── avatar.schema.json       one .glb + still per outfit
│   └── profile look          to the profile's look section
├── hotspots.schema.json     click areas per camera, from Blender
├── hud.schema.json          clock, Today, Focus, moodlets, measures
│   └── scene action         : a shortcut does what a room object does
├── common.schema.json       slugs, labels, app links, assets, bindings, source tags
└── profile/
    ├── questions.json       survey catalog
    ├── gen.py               builds profile.schema.json from it
    └── profile.schema.json  your answers (look kept apart from facts)
```

## Fields

**How to read this:** **bold** fields are required; the rest are optional. Allowed values and descriptions are in each schema file.

### scene

- **Top level:** **`schema_version`**, **`id`**, **`title`**, `description`, **`backgrounds`**, `hotspots`, `avatar`, **`objects`**, **`hud`**.
- **`backgrounds`:** one asset per camera; **`desktop`** and **`phone`** are required, `tablet` is optional.
- **`avatar`:** `outfit` (an avatar outfit id) and `mode` (`live` 3D or `still`).
- **`objects[]` (`object`):** **`id`**, **`label`**, `hint`, **`action`**, `place`, in Tab order; this list is also the List view.
- **`place`:** one of your places (`LifePlaces.PlaceID`), which opens instead of the action. A place that names this room and object in the Console wins, so the shipped files leave it out: a place belongs to one owner's home.
- **`action`:** **`kind`** plus one of **`to`** (route), **`binding`** (panel on a saved view) or **`scene`** (another room).
- **Example:** `{ "id": "laptop", "label": "Laptop · Workspace", "action": { "kind": "route", "to": "/workspace" } }`.

### hud

- **Top level:** **`top_bar`** (up to 3 widgets: `clock`, `shortcut`) and **`panel`** (up to 8: `list`, `focus`, `moodlets`, `measure`, `shortcut`).
- **Every widget:** **`type`** and **`id`**.
- **`clock`:** `show` (`time`, `date` or `date-time`).
- **`shortcut`:** **`label`**, **`action`** (same as a scene action).
- **`list`:** **`title`**, **`binding`** (with `view_id`), `max_items`, `empty_text`.
- **`focus`:** **`title`**, **`binding`** (with `view_id`); shows the view's first row.
- **`moodlets`:** **`items`**, up to 6, each **`id`**, **`label`** (24 characters at most), **`source`**, **`binding`**, `only_today` (count only today's records, by the view's date field).
- **`measure`:** **`label`**, **`value`** (binding with `column`), **`unit`**, **`source`** (`measured` or `you-logged`), `target` (`number` or `binding`, always `your-target`).
- **In the app:** the shipped `scene.json` can't name a view, because its ID belongs to one owner's database. So the Focus and Moodlets blocks keep their widget in the block's own `props.hud`, in this shape (#836).
- **Example:** "6,200 of 8,000 steps · measured" is a `measure` with a fixed `target`.

### avatar

- **Top level:** **`schema_version`**, **`id`**, **`alt_text`**, `built_for_look`, **`default_outfit`**, **`outfits`**, `viewer`, `source`.
- **`outfits[]` (`outfit`):** **`id`**, **`label`**, **`model`** (`.glb`), **`still`** (fallback image), `animations`, `scenes`, `room_pictures`.
- **`room_pictures`:** the outfit drawn for a room, by scene id, with a transparent **`desktop`** and **`phone`** picture the same size as that room's background. Example: `{ "my-space": { "desktop": …, "phone": … } }`.
- **`viewer`:** `camera_target_height_m`, `camera_distance_m`, `turntable`, `auto_rotate`.
- **`source`:** `tool`, `tool_version`, `blend_file`, `exporter`, `exported_at`.
- **Example:** outfit `cardigan` has `gem-life/avatar/cardigan.glb` and `gem-life/avatar/cardigan.png`.

### hotspots

- **Top level:** `schema_version`, **`scene`**, **`coordinates`**, **`cameras`**.
- **Each camera (`camera_hotspots`):** **`width`**, **`height`**, **`objects`** (nearest first).
- **Each object (`hotspot`):** **`id`**, **`label`**, **`link`**, `place`, **`bbox`**, **`polygon`**, **`depth`**, **`cutout`**. `place` is used when the scene file names none.
- **Example:** `"bbox": [0.42, 0.55, 0.12, 0.1]` is x, y, width and height as fractions of the picture.

### common

- **`asset`:** **`relative_path`**, **`mime_type`**, `file_metadata_id`, `byte_size`, `checksum` (mirrors the `FileMetadata` table).
- **`binding`:** **`table`**, `view_id`, `column`: a pointer to existing data, never a copy.
- **`source_tag`:** `measured`, `you-logged` or `your-target`.
- **Formats:** `slug` (lower-case id), `label` (1 to 80 characters), `app_link` (a route starting with `/`), `place_id` (letters, digits and hyphens), `camera` (a slug such as `desktop`).

### profile

- **Top level:** **`schema_version`**, `updated_at`, then nine sections; every field inside them is optional.
- **`you`:** `preferred_name`, `pronouns`, `birthday`, `hometown`.
- **`look`:** `skin_depth`, `undertone`, `hair_texture`, `hair_styles`, `hair_accessories`, `night_hair`, `body_shape`, `style_vibe`, `jewellery`.
- **`culture`:** `roots`, `places`, `celebrations`, `community`, `faith`, `artists`, `authors`, `music`, `patterns`, `foods`.
- **`home`:** `rooms`, `companions`, `vehicle`, `objects`.
- **`life`:** `priorities`, `aspirations`, `focus`.
- **`health`:** `track`, `wash_day`, `skin_care`, `sources`.
- **`privacy`:** `on_screen`, `ai_access`.
- **`preferences`:** `schedule`, `food`, `activities`, `support`, `other`.
- **`constraints`:** `time`, `money`, `food`, `health`, `other`.
- **Example:** `look.skin_depth` is one of `light` to `deepest`; the avatar's `built_for_look` reuses it.

**Kept current:** `npm test -- avatar/src/contracts` fails when a schema field is missing from this section.

## How the files fit together

**Gem Life Console files**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart LR
  B[<b>Blender .blend</b><br/>your arranged scene] -- export script --> G[<b>avatar GLBs</b><br/>one per outfit]
  B -- render script --> R[<b>room images</b><br/>per camera]
  B -- click areas script --> H[<b>hotspots.json</b><br/>generated geometry]
  G --> A[<b>avatar manifest</b><br/>avatar.schema.json]
  R --> S[<b>scene manifest</b><br/>scene.schema.json]:::key
  H --> S
  D[(<b>GemsForgeAPI</b><br/>tables and views)] -- bindings --> S
  A --> C[<b>Console room</b><br/>picture, List view, HUD]:::done
  S --> C
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** Blender makes the files, the scene manifest gives them meaning and data, and the Console draws the room from both.

## Rules the schemas enforce

- **3D avatar, still fallback:** every outfit needs a `.glb` model and a still image. Rooms use `still`, or the outfit's `room_pictures` when it has them; Create My Gem uses `live` (decided 16 Dec 2026). **Example:** `outfits[0].model = gem-life/avatar/cardigan.glb`.
- **Looks stay in the profile:** `built_for_look` reuses the profile's `look` section, so the avatar can't invent a value the profile doesn't allow. **Example:** `skin_depth: "grey"` fails.
- **Every number shows its source:** a measure says `measured` or `you-logged`, and its target is always `your-target`. **Example:** "6,200 of 8,000 steps · measured".
- **No invented scores:** a percentage is allowed only when a device measured it, and there are no currency, level or score widgets. **Example:** `unit: "%"` with `source: "you-logged"` fails.
- **Moodlets are backed by records:** a chip shows only when its Table View has a row. **Example:** "Walk done · you logged".
- **Links stay in the app:** actions open a Console route, a panel on a Table View, or another scene. **Example:** `https://…` fails.
- **Portable paths only:** assets are relative paths from the asset root, never absolute or `..`. **Example:** `/Users/…/avatar.glb` fails.
- **Every object works without the picture:** the scene's `objects` list is the Tab order and the List view. **Example:** each hotspot id must match an object.

## The profile survey

**To change a question:** edit `profile/gen.py`, raise `VERSION`, then run `python3 gen.py` in `profile/`. Never edit the two JSON files by hand.

- **Version 1.2.0:** adds private preference and constraint lists. Answers saved as 1.0.0 and 1.1.0 stay valid.
- **Version 1.1.0:** adds microlocs, loc bob, curly locs, low bun and bang sweep to the hair styles. Answers saved as 1.0.0 stay valid.
- **"Other" answers:** `other_separators` in `questions.json` says where typed answers split: a semicolon or a new line, never a comma. **Example:** `Half-up, half-down; Ponytail` is two answers.

## Check them

**Command:** `cd Console && npm test -- avatar/src/contracts` validates every schema in strict mode, checks each example, and checks the rules above with failing cases.

**Versions:** each file's `$id` is its own path, so relative `$ref`s resolve the same way in any validator. A breaking change raises `schema_version`.
