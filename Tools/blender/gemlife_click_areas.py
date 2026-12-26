"""Gem Life click-area export. Run it the same way as gemlife_render.py.

For every camera named CAM.<name>, it finds where each clickable object sits
in the picture and writes gemlife_out/<scene>/hotspots.json for the app.
Nothing is rendered and your .blend is not changed.

Clickable objects: put each one in a collection called Clickable, either as an
object (its children come with it) or as a child collection (for props made of
many parts). Optional custom properties on that object or collection:
  label  -> text on the button, e.g. "Bookshelf · Knowledge"
  link   -> where it opens in the app, e.g. "/knowledge"
  place  -> the ID of one of your places, the last part of its address in the Console
Coordinates are fractions of the image (0 to 1), measured from the top-left,
so one file works at any screen size.
"""
import bpy, os, re, json
from bpy_extras.object_utils import world_to_camera_view

DEFAULT_SIZES = {"desktop": (2560, 1440), "phone": (1080, 1920), "tablet": (2048, 1536)}
MAX_POINTS = 20000   # vertices sampled per object; enough for an outline

def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "item"

def cam_size(cam):
    if "res_x" in cam and "res_y" in cam:
        return int(cam["res_x"]), int(cam["res_y"])
    key = slug(cam.name[4:])
    for k, v in DEFAULT_SIZES.items():
        if k in key:
            return v
    return DEFAULT_SIZES["desktop"]

def clickable_units():
    root = bpy.data.collections.get("Clickable")
    if not root:
        raise RuntimeError("Make a collection called Clickable and put the objects people can click in it.")
    units = [(c, list(c.all_objects)) for c in root.children]
    units += [(o, [o, *o.children_recursive]) for o in root.objects]
    return units

def hull(points):
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts
    def cross(o, a, b):
        return (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]

def project(scene, cam, objects, depsgraph):
    pts, depths = [], []
    for ob in objects:
        if ob.type not in {"MESH", "CURVE", "SURFACE", "META", "FONT"} or ob.hide_render:
            continue
        ev = ob.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        try:
            verts = mesh.vertices
            step = max(1, len(verts) // MAX_POINTS)
            mw = ev.matrix_world
            for v in verts[::step]:
                co = world_to_camera_view(scene, cam, mw @ v.co)
                if co.z <= 0:
                    continue   # behind the camera
                x, y = min(max(co.x, 0.0), 1.0), min(max(1.0 - co.y, 0.0), 1.0)
                pts.append((round(x, 4), round(y, 4)))
                depths.append(co.z)
        finally:
            ev.to_mesh_clear()
    return pts, depths

def main():
    if not bpy.data.filepath:
        raise RuntimeError("Save your .blend first: the file is written next to it.")
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    sname = slug(scene.name)
    out = os.path.join(os.path.dirname(bpy.data.filepath), "gemlife_out", sname)
    cams = [o for o in scene.objects if o.type == "CAMERA" and o.name.startswith("CAM.")]
    if not cams:
        raise RuntimeError("No camera named CAM.<name> (for example CAM.desktop, CAM.phone).")
    units = clickable_units()
    saved = (scene.render.resolution_x, scene.render.resolution_y)
    result = {"scene": sname, "coordinates": "fractions of the image, origin top-left", "cameras": {}}
    try:
        for cam in cams:
            cname = slug(cam.name[4:])
            w, h = cam_size(cam)
            scene.render.resolution_x, scene.render.resolution_y = w, h  # aspect affects projection
            items = []
            for owner, objects in units:
                pts, depths = project(scene, cam, objects, depsgraph)
                if not pts:
                    print(f"  {owner.name}: not visible from {cam.name}, skipped")
                    continue
                xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                bbox = [min(xs), min(ys), round(max(xs) - min(xs), 4), round(max(ys) - min(ys), 4)]
                if bbox[2] * bbox[3] == 0:
                    continue
                oid = slug(owner.name)
                item = {
                    "id": oid,
                    "label": str(owner.get("label", owner.name)),
                    "link": str(owner.get("link", "")),
                    "bbox": bbox,
                    "polygon": [list(p) for p in hull(pts)],
                    "depth": round(min(depths), 3),
                    "cutout": f"{cname}/cutouts/{oid}.png",
                }
                place = str(owner.get("place", "")).strip()
                if place:
                    item["place"] = place
                items.append(item)
            items.sort(key=lambda i: i["depth"])   # nearest first: wins when areas overlap
            result["cameras"][cname] = {"width": w, "height": h, "objects": items}
    finally:
        scene.render.resolution_x, scene.render.resolution_y = saved
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, "hotspots.json")
    with open(path, "w") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    n = sum(len(c["objects"]) for c in result["cameras"].values())
    print(f"\nGem Life: wrote {n} click areas for {len(cams)} cameras to {path}")
    return result

if __name__ == "__main__":
    main()
