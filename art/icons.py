"""The site's icon files, made from the one picture beside this script.

Run after the picture changes (needs Pillow): python3 art/icons.py

The picture is a thin outline of a bolt on a wide field. As small as a browser's
tab it would be lost, so there the bolt is shown closer; elsewhere it is the
picture as it is.
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public"
PICTURE = Image.open(HERE / "icon.png").convert("RGBA")
CENTRE = (321, 308.5)  # of the bolt in the picture


def whole(size):
    return PICTURE.convert("RGBa").resize((size, size), Image.LANCZOS).convert("RGBA")


def square(side, size):
    """The part of the picture `side` pixels wide around the bolt, drawn at `size`; no transparency."""
    x, y = CENTRE
    box = (x - side / 2, y - side / 2, x + side / 2, y + side / 2)
    return PICTURE.convert("RGB").resize((size, size), Image.LANCZOS, box=box)


def tile(side, size):
    """The same with the corners rounded as they are in the picture."""
    fine = 8
    corners = Image.new("L", (size * fine, size * fine), 0)
    ImageDraw.Draw(corners).rounded_rectangle(
        (0, 0, size * fine - 1, size * fine - 1), radius=size * fine * 0.225, fill=255)
    image = square(side, size)
    image.putalpha(corners.resize((size, size), Image.BOX))
    return image


# A browser's tab; the name is the one browsers and wallets ask for by themselves.
small = [tile(440, 16), tile(480, 32), tile(500, 48)]
small[-1].save(PUBLIC / "favicon.ico", sizes=[image.size for image in small], append_images=small[:-1])
# The mark beside the name on the page: 36 points, up to three pixels each.
whole(108).save(PUBLIC / "mark.png", optimize=True)
# The larger places of a browser: a shortcut, a list of sites.
whole(192).save(PUBLIC / "icon-192.png", optimize=True)
# A phone's home screen rounds the corners itself and shows transparent ones black.
square(520, 180).save(PUBLIC / "apple-touch-icon.png", optimize=True)
