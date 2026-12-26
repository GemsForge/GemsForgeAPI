"""Gem Life avatar export. Open your .blend, go to Scripting > Text Editor,
open this file and press Run Script (or: blender avatar.blend --background --python gemlife_export_avatar.py).

It exports your avatar as a live 3D model (GLB, the binary form of glTF, an open
format) for the Create My Gem viewer:
  * the avatar is everything parented to the empty named Turntable
  * one GLB per collection named Outfit.<name>, wearing only that outfit
Files go next to your .blend in gemlife_out/avatar/<outfit>.glb. Your .blend is
not changed or saved: the selection and the active object are put back afterwards.
"""
import bpy, os, re

# ---- Settings you may change -------------------------------------------
DRY_RUN = False             # True: only list what would be exported
APPLY_MODIFIERS = True      # bake modifiers (subdivision, hair to mesh...) into the file
EXPORT_ANIMATIONS = False   # True: include actions (poses, idle loop)
WARN_MB = 15                # warn when a file is bigger than this (phones load it too)
# -------------------------------------------------------------------------

def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "item"

def descendants(obj):
    out = []
    for c in obj.children:
        out.append(c)
        out.extend(descendants(c))
    return out

def outfit_objects(col):
    objs = set(col.all_objects)
    return objs

def main():
    if not bpy.data.filepath:
        raise RuntimeError("Save your .blend first: the export is written next to it.")
    scene = bpy.context.scene
    turntable = scene.objects.get("Turntable")
    if not turntable:
        raise RuntimeError("Add an empty named Turntable and parent your avatar to it.")
    out = os.path.join(os.path.dirname(bpy.data.filepath), "gemlife_out", "avatar")
    avatar = [turntable] + descendants(turntable)
    outfits = [c for c in bpy.data.collections if c.name.startswith("Outfit.")] or [None]
    in_any_outfit = set()
    for col in outfits:
        if col:
            in_any_outfit |= outfit_objects(col)

    view_layer = bpy.context.view_layer
    old_sel = [o for o in view_layer.objects if o.select_get()]
    old_active = view_layer.objects.active
    old_hidden = {o: o.hide_get() for o in avatar if o.name in view_layer.objects}
    log = []
    try:
        if not DRY_RUN:
            os.makedirs(out, exist_ok=True)
        for col in outfits:
            wear = outfit_objects(col) if col else set()
            keep = [o for o in avatar if o not in in_any_outfit or o in wear]
            name = slug(col.name[7:]) if col else "default"
            path = os.path.join(out, name + ".glb")
            log.append((path, len(keep)))
            if DRY_RUN:
                continue
            for o in view_layer.objects:
                o.select_set(False)
            for o in keep:
                if o.name in view_layer.objects:
                    o.hide_set(False)
                    o.select_set(True)
            view_layer.objects.active = turntable
            bpy.ops.export_scene.gltf(
                filepath=path,
                export_format="GLB",
                use_selection=True,
                export_apply=APPLY_MODIFIERS,
                export_animations=EXPORT_ANIMATIONS,
                export_yup=True,
            )
    finally:
        for o, h in old_hidden.items():
            o.hide_set(h)
        for o in view_layer.objects:
            o.select_set(o in old_sel)
        view_layer.objects.active = old_active

    verb = "Would export" if DRY_RUN else "Exported"
    print(f"\nGem Life: {verb} {len(log)} avatar files into {out}")
    for path, n in log:
        size = ""
        if os.path.exists(path):
            mb = os.path.getsize(path) / 1e6
            size = f"  {mb:.1f} MB" + ("  <- big for phones; lower the subdivision or texture size" if mb > WARN_MB else "")
        print(f"   {os.path.basename(path)}  ({n} objects){size}")
    return log

if __name__ == "__main__":
    main()
