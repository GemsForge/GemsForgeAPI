"""Gem Life batch render. Open your .blend, go to Scripting > Text Editor,
open this file and press Run Script (or: blender room.blend --background --python gemlife_render.py).

It renders, for the current scene:
  * every camera named CAM.<name>   x  every collection named Outfit.<name>
    x  every timeline marker named Pose.<name>       -> backgrounds
  * a turntable for each outfit if an object named Turntable exists
  * one transparent cut-out per clickable object (for the hover glow)
Files go next to your .blend in gemlife_out/<scene>/. Your .blend is not changed
or saved: every setting the script touches is put back when it finishes.
"""
import bpy, os, re, math

# ---- Settings you may change -------------------------------------------
DRY_RUN = False          # True: only list what would be rendered
RENDER_BACKGROUNDS = True
RENDER_TURNTABLE = True
RENDER_CUTOUTS = True
TURNTABLE_STEPS = 24
DEFAULT_SIZES = {"desktop": (2560, 1440), "phone": (1080, 1920), "tablet": (2048, 1536)}
# -------------------------------------------------------------------------

def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "item"

def prefixed(items, prefix):
    return [i for i in items if i.name.startswith(prefix)]

def cameras(scene):
    cams = [o for o in scene.objects if o.type == "CAMERA" and o.name.startswith("CAM.")]
    if not cams:
        raise RuntimeError("No camera named CAM.<name> (for example CAM.desktop, CAM.phone).")
    return cams

def cam_size(cam):
    key = slug(cam.name[4:])
    if "res_x" in cam and "res_y" in cam:
        return int(cam["res_x"]), int(cam["res_y"])
    for k, v in DEFAULT_SIZES.items():
        if k in key:
            return v
    return DEFAULT_SIZES["desktop"]

def clickable_units(scene):
    """Each child collection of 'Clickable' is one object; so is each object directly in it (with its children)."""
    root = bpy.data.collections.get("Clickable")
    if not root:
        return []
    units = []
    for col in root.children:
        units.append((col, set(col.all_objects)))
    for ob in root.objects:
        units.append((ob, {ob, *ob.children_recursive}))
    return units

class Restore:
    """Remembers settings and puts them back."""
    def __init__(self):
        self.saved = []
    def set(self, owner, attr, value):
        self.saved.append((owner, attr, getattr(owner, attr)))
        setattr(owner, attr, value)
    def undo(self):
        for owner, attr, value in reversed(self.saved):
            try:
                setattr(owner, attr, value)
            except ReferenceError:
                pass

def render_to(scene, path, log):
    log.append(path)
    if DRY_RUN:
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)

def main():
    if not bpy.data.filepath:
        raise RuntimeError("Save your .blend first: renders are written next to it.")
    scene = bpy.context.scene
    out = os.path.join(os.path.dirname(bpy.data.filepath), "gemlife_out", slug(scene.name))
    outfits = prefixed(bpy.data.collections, "Outfit.") or [None]
    poses = sorted(prefixed(scene.timeline_markers, "Pose."), key=lambda m: m.frame) or [None]
    turntable = scene.objects.get("Turntable")
    r = Restore()
    log = []
    try:
        image = scene.render.image_settings
        # Each of these limits the ones before it, so they go back in the opposite order:
        # output type, then format, then colour depth and mode.
        for attr in ("color_mode", "color_depth", "file_format"):
            r.set(image, attr, getattr(image, attr))
        if hasattr(image, "media_type"):  # Blender 5: PNG needs the output type set to image
            r.set(image, "media_type", "IMAGE")
        image.file_format = "PNG"
        image.color_mode = "RGBA"
        r.set(scene.render, "resolution_percentage", 100)
        r.set(scene.render, "resolution_x", scene.render.resolution_x)
        r.set(scene.render, "resolution_y", scene.render.resolution_y)
        r.set(scene.render, "filepath", scene.render.filepath)
        r.set(scene, "camera", scene.camera)
        r.set(scene, "frame_current", scene.frame_current)
        for col in outfits:
            if col:
                r.set(col, "hide_render", col.hide_render)

        def wear(outfit):
            for col in outfits:
                if col:
                    col.hide_render = col is not outfit

        for cam in cameras(scene):
            cname = slug(cam.name[4:])
            w, h = cam_size(cam)
            scene.camera = cam
            scene.render.resolution_x, scene.render.resolution_y = w, h
            # Backgrounds: every outfit x pose
            if RENDER_BACKGROUNDS:
                for outfit in outfits:
                    wear(outfit)
                    for pose in poses:
                        if pose:
                            scene.frame_set(pose.frame)
                        name = f"{slug(outfit.name[7:]) if outfit else 'default'}__{slug(pose.name[5:]) if pose else 'default'}.png"
                        render_to(scene, os.path.join(out, cname, name), log)
            # Turntable: first pose, every outfit
            if RENDER_TURNTABLE and turntable:
                r.set(turntable, "rotation_euler", turntable.rotation_euler.copy())
                start = turntable.rotation_euler.z
                if poses[0]:
                    scene.frame_set(poses[0].frame)
                for outfit in outfits:
                    wear(outfit)
                    for i in range(TURNTABLE_STEPS):
                        turntable.rotation_euler.z = start + 2 * math.pi * i / TURNTABLE_STEPS
                        oname = slug(outfit.name[7:]) if outfit else "default"
                        render_to(scene, os.path.join(out, cname, "turntable", oname, f"{i:02d}.png"), log)
                turntable.rotation_euler.z = start
            # Cut-outs: each clickable alone, everything else held out (true occlusion)
            if RENDER_CUTOUTS:
                units = clickable_units(scene)
                if units:
                    wear(outfits[0])
                    if poses[0]:
                        scene.frame_set(poses[0].frame)
                    others = [o for o in scene.objects if o.type in {"MESH", "CURVE", "SURFACE", "META", "FONT", "VOLUME", "CURVES", "POINTCLOUD"}]
                    # Put back after each camera, or the next camera's backgrounds come out transparent.
                    cut = Restore()
                    try:
                        cut.set(scene.render, "film_transparent", True)
                        for o in others:
                            cut.set(o, "is_holdout", o.is_holdout)
                        for owner, members in units:
                            for o in others:
                                o.is_holdout = o not in members
                            render_to(scene, os.path.join(out, cname, "cutouts", slug(owner.name) + ".png"), log)
                    finally:
                        cut.undo()
    finally:
        r.undo()
    verb = "Would render" if DRY_RUN else "Rendered"
    print(f"\nGem Life: {verb} {len(log)} images into {out}")
    for p in log:
        print("  ", os.path.relpath(p, out))
    return log

if __name__ == "__main__":
    main()
