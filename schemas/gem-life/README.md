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

**Example:** [examples/](examples/) holds synthetic files for an avatar, three rooms (My Space, Create My Gem, Health) and one hotspots file. Table names such as `SampleTasks` are placeholders.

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

- **3D avatar, still fallback:** every outfit needs a `.glb` model and a still image. Rooms use `still`; Create My Gem uses `live` (decided 16 Dec 2026). **Example:** `outfits[0].model = gem-life/avatar/cardigan.glb`.
- **Looks stay in the profile:** `built_for_look` reuses the profile's `look` section, so the avatar can't invent a value the profile doesn't allow. **Example:** `skin_depth: "grey"` fails.
- **Every number shows its source:** a measure says `measured` or `you-logged`, and its target is always `your-target`. **Example:** "6,200 of 8,000 steps · measured".
- **No invented scores:** a percentage is allowed only when a device measured it, and there are no currency, level or score widgets. **Example:** `unit: "%"` with `source: "you-logged"` fails.
- **Moodlets are backed by records:** a chip shows only when its Table View has a row. **Example:** "Walk done · you logged".
- **Links stay in the app:** actions open a Console route, a panel on a Table View, or another scene. **Example:** `https://…` fails.
- **Portable paths only:** assets are relative paths from the asset root, never absolute or `..`. **Example:** `/Users/…/avatar.glb` fails.
- **Every object works without the picture:** the scene's `objects` list is the Tab order and the List view. **Example:** each hotspot id must match an object.

## The profile survey

**To change a question:** edit `profile/gen.py`, raise `VERSION`, then run `python3 gen.py` in `profile/`. Never edit the two JSON files by hand.

- **Version 1.1.0:** adds microlocs, loc bob, curly locs, low bun and bang sweep to the hair styles. Answers saved as 1.0.0 stay valid.
- **"Other" answers:** `other_separators` in `questions.json` says where typed answers split: a semicolon or a new line, never a comma. **Example:** `Half-up, half-down; Ponytail` is two answers.

## Check them

**Command:** `cd Console && npm test -- src/contracts` validates every schema in strict mode, checks each example, and checks the rules above with failing cases.

**Versions:** each file's `$id` is its own path, so relative `$ref`s resolve the same way in any validator. A breaking change raises `schema_version`.
