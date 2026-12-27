"""Rebuild the sample hotspots.json that the Console's contract tests check.

Run it after changing gemlife_click_areas.py or gemlife_export_avatar.py:
  blender --background --factory-startup --python-exit-code 1 --python make_sample.py

It builds a small made-up room, runs both scripts on it in a temporary folder,
checks the avatar files, and copies hotspots.json to sample/. Nothing personal goes in.
"""
import os, shutil, sys, tempfile
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
import gemlife_click_areas, gemlife_export_avatar


def collection(name, parent):
    col = bpy.data.collections.new(name)
    parent.children.link(col)
    return col


def cube(name, col, location, scale, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location, scale=scale)
    ob = bpy.context.object
    ob.name = name
    ob.parent = parent
    for old in list(ob.users_collection):
        old.objects.unlink(ob)
    col.objects.link(ob)
    return ob


def camera(name, col, distance):
    cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    cam.location = (0, -distance, 1)
    cam.rotation_euler = (1.5707963, 0, 0)
    col.objects.link(cam)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "Sample Room"
    root = scene.collection
    camera("CAM.desktop", root, 8)
    camera("CAM.phone", root, 12)

    clickable = collection("Clickable", root)
    shelf = cube("Bookshelf", clickable, (-1.5, 1, 1), (1, 0.4, 2))
    shelf["label"], shelf["link"] = "Bookshelf · Knowledge", "/knowledge"
    shelf["place"] = "sample-bookshelf"
    # A clickable made of many parts, without a label or link.
    desk = collection("Desk", clickable)
    cube("Desk top", desk, (1.5, 0, 0.8), (1.4, 0.7, 0.1))
    cube("Desk leg", desk, (1.5, 0, 0.4), (0.1, 0.1, 0.8))
    cube("Behind the camera", clickable, (0, -40, 1), (1, 1, 1))

    turntable = bpy.data.objects.new("Turntable", None)
    root.objects.link(turntable)
    cube("Body", root, (0, 0, 0.9), (0.4, 0.3, 1.8), turntable)
    for name in ("Outfit.Cardigan", "Outfit.Evening Wear"):
        cube(name + " top", collection(name, root), (0, 0, 1.2), (0.5, 0.4, 0.6), turntable)

    with tempfile.TemporaryDirectory() as folder:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(folder, "sample.blend"))
        gemlife_click_areas.main()
        gemlife_export_avatar.main()
        avatar = os.path.join(folder, "gemlife_out", "avatar")
        files = sorted(os.listdir(avatar))
        if files != ["cardigan.glb", "evening-wear.glb"]:
            raise RuntimeError(f"Unexpected avatar files: {files}")
        for name in files:
            with open(os.path.join(avatar, name), "rb") as f:
                if f.read(4) != b"glTF":
                    raise RuntimeError(f"{name} is not a GLB file.")
        os.makedirs(os.path.join(HERE, "sample"), exist_ok=True)
        shutil.copyfile(
            os.path.join(folder, "gemlife_out", "sample-room", "hotspots.json"),
            os.path.join(HERE, "sample", "hotspots.json"),
        )
    print("Sample rebuilt.")


if __name__ == "__main__":
    main()
