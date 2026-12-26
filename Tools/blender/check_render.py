"""Check that gemlife_render.py leaves the scene's own settings alone.

Run it after changing gemlife_render.py:
  blender --background --factory-startup --python-exit-code 1 --python check_render.py

It builds a small made-up room with two cameras, renders it with cut-outs on in a
temporary folder, and checks the pictures and the settings afterwards. It does this
for a file set to image, multilayer and video output.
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


# Output type (Blender 5 only), format and colour depth a file may be set to.
OUTPUTS = [
    ("IMAGE", "OPEN_EXR", "32"),
    ("MULTI_LAYER_IMAGE", "OPEN_EXR_MULTILAYER", "32"),
    ("VIDEO", "FFMPEG", None),
]


def output_settings(image):
    return getattr(image, "media_type", None), image.file_format, image.color_mode, image.color_depth


def check(media_type, file_format, color_depth):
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
    if hasattr(image, "media_type"):
        image.media_type = media_type
    image.file_format, image.color_mode = file_format, "RGB"
    if color_depth:
        image.color_depth = color_depth
    output = output_settings(image)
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
    if output_settings(image) != output:
        problems.append(f"The output settings were left at {output_settings(image)}, expected {output}")
    if scene.render.film_transparent:
        problems.append("The transparent background was left on")
    if not window.is_holdout:
        problems.append("The window's own holdout setting was lost")
    return problems


def main():
    problems = []
    for output in OUTPUTS:
        try:
            problems += [f"{output[1]}: {problem}" for problem in check(*output)]
        except (RuntimeError, TypeError) as error:
            problems.append(f"{output[1]}: the script stopped: {error}")
    if problems:
        raise RuntimeError("gemlife_render.py check failed:\n  " + "\n  ".join(problems))
    print("Render check passed.")


if __name__ == "__main__":
    main()
