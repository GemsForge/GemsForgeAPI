# Gem Life Blender scripts

**What they do:** you arrange and render in Blender; these three scripts do the repetitive part.
- **gemlife_render.py:** renders every camera, outfit and pose, a 24-frame turntable, and a transparent cut-out of each clickable object (for the hover glow).
- **gemlife_click_areas.py:** writes `hotspots.json`, which tells the app where each clickable object is in the picture.
- **gemlife_export_avatar.py:** exports your avatar as a live 3D model, one `.glb` per outfit, for the Create My Gem viewer (decided 16 Dec 2026: 3D avatar only, rooms stay images).

**Tested:** all three ran on a sample scene in Blender 5.3.1. They use only standard Blender, no add-ons. `gemlife_click_areas.py` needs Blender 5: it stops with an error in 4.5.

## Set up your .blend once (names matter)

| Thing | Name it | Example |
|---|---|---|
| **Cameras** | `CAM.<name>` | `CAM.desktop` (2560 × 1440), `CAM.phone` (1080 × 1920) |
| **Outfits** | a collection `Outfit.<name>` holding that outfit's clothes | `Outfit.cardigan`, `Outfit.athletic` |
| **Poses** | a timeline marker `Pose.<name>` on the frame where you posed her | marker `Pose.stand` at frame 1, `Pose.wave` at frame 20 |
| **Turntable** | an empty called `Turntable`, with the avatar parented to it | used in Create My Gem |
| **Clickable objects** | put them in a collection called `Clickable` | the bookshelf object; a child collection `SUV` for a car made of many parts |

**Optional on a clickable object or collection:** custom properties `label` ("Bookshelf · Knowledge"), `link` ("/knowledge") and `place` (the ID of one of your places, the last part of its address in the Console). Add them in Object Properties › Custom Properties.

**Other sizes:** give a camera custom properties `res_x` and `res_y` to override its size.

## Run it

1. **Save** your .blend (output goes next to it).
2. **Scripting tab** › Text Editor › Open › `gemlife_render.py` › **Run Script**.
3. **Same for** `gemlife_click_areas.py` and `gemlife_export_avatar.py`.
4. **Find the results** in `gemlife_out/<scene name>/` next to your .blend, and drop that folder into the Gem Life images folder in Drive.

**Check first:** set `DRY_RUN = True` at the top of `gemlife_render.py` to see the list of images without rendering. Open Window › Toggle System Console (or start Blender from Terminal) to see progress.

**Your file is safe:** none of the scripts saves your .blend, and they put back every setting they change.

## What you get (example for a scene called "My Space")

```
gemlife_out/my-space/
  desktop/cardigan__stand.png      background: camera / outfit__pose
  desktop/turntable/cardigan/00-23.png
  desktop/cutouts/bookshelf.png    only the bookshelf, transparent around it
  phone/...
  hotspots.json                    click areas for every camera
gemlife_out/avatar/
  cardigan.glb                     live 3D avatar wearing Outfit.cardigan
  athletic.glb
```

**Avatar export:** everything parented to `Turntable` is the avatar; objects in an `Outfit.` collection go only into that outfit's file. Modifiers are baked in. Keep each file under about 15 MB so it loads on a phone; the script warns when one is bigger.

**Click areas:** fractions of the image from the top-left, so they fit any screen size. An object the camera can't see is skipped. When areas overlap, the nearest object comes first.

**Limits:** the click outline wraps the object's outer edge, so a hidden part still counts as clickable; the cut-out image is exact and can be used for precise hover. Render time depends on your engine settings (EEVEE is fast).

## After you change a script

**Rebuild the sample:** `make_sample.py` builds a small made-up room, runs the click-areas and avatar scripts on it, and saves `sample/hotspots.json`. From the repository root, on a Mac:

```bash
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 --python Tools/blender/make_sample.py
```

**Check the render script:** after changing `gemlife_render.py`, run `check_render.py`. It renders a small made-up room with two cameras and checks that backgrounds stay solid, cut-outs stay transparent and your settings are put back.

```bash
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 --python Tools/blender/check_render.py
```

**Then check the sample:** `cd Console && npm test -- avatar/src/contracts` checks the sample and the shipped avatar files against [the schemas](../../schemas/gem-life/README.md). CI runs this test but not Blender, so it can't notice a sample you forgot to rebuild.

**Keep private files out of Git:** never add your own `.blend`, avatar models or renders to this folder.
