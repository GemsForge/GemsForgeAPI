"""Check that gemlife_render.py leaves the scene's own settings alone.

Run it after changing gemlife_render.py:
  blender --background --factory-startup --python-exit-code 1 --python check_render.py

It builds a small made-up room with two cameras, renders it with cut-outs on in a
temporary folder, and checks the pictures and the settings afterwards.
"""
import os, sys, tempfile
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
import gemlife_render
from make_sample import camera, collection, cube


WIDTH, HEIGHT = 48, 32


def alpha(path, x, y):
    """How solid one pixel is, from 0 (see-through) to 1 (solid)."""
    image = bpy.data.images.load(path)
    value = image.pixels[(y * WIDTH + x) * 4 + 3]
    bpy.data.images.remove(image)
    return value


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "Check Room"
    root = scene.collection
    # Two cameras, because the settings of the first must not reach the second.
    for name, distance in (("CAM.desktop", 8), ("CAM.phone", 12)):
        camera(name, root, distance)
        scene.objects[name]["res_x"], scene.objects[name]["res_y"] = WIDTH, HEIGHT
    cube("Bookshelf", collection("Clickable", root), (0, 1, 1), (1, 0.4, 2))
    # Held out by the owner, so it is see-through in every background, on purpose.
    window = cube("Window", root, (2, 0, 1), (1, 0.1, 1))
    window.is_holdout = True
    turntable = bpy.data.objects.new("Turntable", None)
    root.objects.link(turntable)

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.render.film_transparent = False
    scene.render.resolution_x, scene.render.resolution_y = 111, 222
    image = scene.render.image_settings
    image.file_format, image.color_depth = "OPEN_EXR", "32"
    gemlife_render.TURNTABLE_STEPS = 1

    with tempfile.TemporaryDirectory() as folder:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(folder, "check.blend"))
        gemlife_render.main()
        out = os.path.join(folder, "gemlife_out", "check-room")
        problems = []
        # Where the window is in each camera's picture; the bookshelf is in the middle.
        for cam, window_x in (("desktop", 40), ("phone", 35)):
            expected = [
                ("default__default.png", "empty wall", 0, 0, 1),
                ("default__default.png", "window", window_x, HEIGHT // 2, 0),
                ("turntable/default/00.png", "empty wall", 0, 0, 1),
                ("cutouts/bookshelf.png", "empty wall", 0, 0, 0),
                ("cutouts/bookshelf.png", "bookshelf", WIDTH // 2, HEIGHT // 2, 1),
            ]
            for picture, thing, x, y, solid in expected:
                found = alpha(os.path.join(out, cam, picture), x, y)
                if abs(found - solid) > 0.01:
                    problems.append(f"{cam}/{picture}: {thing} has alpha {found:.2f}, expected {solid}")

    size = scene.render.resolution_x, scene.render.resolution_y
    if size != (111, 222):
        problems.append(f"The render size was left at {size[0]} x {size[1]}, expected 111 x 222")
    if (image.file_format, image.color_depth) != ("OPEN_EXR", "32"):
        problems.append(f"The file format was left at {image.file_format}, {image.color_depth}-bit")
    if scene.render.film_transparent:
        problems.append("The transparent background was left on")
    if not window.is_holdout:
        problems.append("The window's own holdout setting was lost")
    if problems:
        raise RuntimeError("gemlife_render.py check failed:\n  " + "\n  ".join(problems))
    print("Render check passed.")


if __name__ == "__main__":
    main()
