"""A picture for a web page: not larger than the asked side, WebP when that is smaller (pictures.mjs).

argv: the longest side, "keep" (the format stays), "webp" or "site" (always WebP, not heavier than the third argument, with the focus of the picture). The picture comes on stdin; stdout is one line of JSON and,
when there is a new picture, its bytes. Whatever is not surely safe to change is left alone: {"same": reason}.
"""
import io
import json
import sys


def answer(head, body=b""):
    sys.stdout.buffer.write(json.dumps(head).encode() + b"\n" + body)
    sys.exit(0)


def focus(image):
    """The narrowest band across and down that holds 70 % of the detail: [left, right, top, bottom] in shares."""
    from PIL import Image, ImageFilter
    small = image.convert("L").resize((96, 96), Image.BILINEAR).filter(ImageFilter.FIND_EDGES).crop((2, 2, 94, 94))
    cells = list(small.getdata())
    n, edges = small.width, []
    for lines in ([sum(cells[y * n + x] for y in range(n)) for x in range(n)], [sum(cells[y * n + x] for x in range(n)) for y in range(n)]):
        # The even noise of the paper is no subject.
        base = sorted(lines)[n // 5]
        lines = [max(0, v - base) for v in lines]
        total, best = sum(lines), (0, n)
        if total:
            left, held = 0, 0
            for right in range(n):
                held += lines[right]
                while held - lines[left] >= total * 0.7:
                    held -= lines[left]
                    left += 1
                if held >= total * 0.7 and right + 1 - left < best[1] - best[0]:
                    best = (left, right + 1)
        edges += [round(best[0] / n, 3), round(best[1] / n, 3)]
    return edges


def site(image, side, limit):
    from PIL import Image, ImageOps
    image = ImageOps.exif_transpose(image).convert("RGB")
    image.thumbnail((side, side), Image.LANCZOS)
    where = focus(image)
    while True:
        for quality in (84, 76, 68, 60, 52):
            out = io.BytesIO()
            image.save(out, "WEBP", quality=quality, method=4)
            if out.tell() <= limit or (quality == 52 and max(image.size) < 700):
                answer({"format": "webp", "width": image.width, "height": image.height, "size": out.tell(), "focus": where}, out.getvalue())
        image = image.resize((max(1, image.width * 4 // 5), max(1, image.height * 4 // 5)), Image.LANCZOS)


def main():
    from PIL import Image, ImageOps
    side, keep = int(sys.argv[1]), sys.argv[2] == "keep"
    data = sys.stdin.buffer.read()
    Image.MAX_IMAGE_PIXELS = None
    image = Image.open(io.BytesIO(data))
    kind = image.format
    if sys.argv[2] == "site" and image.width * image.height <= 40_000_000:
        site(image, side, int(sys.argv[3]))
    if kind not in ("PNG", "JPEG", "WEBP"):
        answer({"same": "format"})
    if getattr(image, "n_frames", 1) > 1 or getattr(image, "is_animated", False):
        answer({"same": "animated"})
    large = max(image.size) > side
    if image.width * image.height > (120_000_000 if kind == "JPEG" else 40_000_000):
        answer({"same": "pixels"})
    # Colours of print and 16 bits a channel have no safe way into WebP.
    if image.mode not in ("1", "L", "LA", "P", "PA", "RGB", "RGBA"):
        answer({"same": "mode"})
    if not large and (kind == "WEBP" or keep):
        answer({"same": "fits"})
    # A profile of shades of grey does not fit the colours it is saved with.
    profile = image.info.get("icc_profile") if image.mode not in ("1", "L", "LA") else None
    if kind == "JPEG" and large:
        image.draft("RGB", (side, side))
    image = ImageOps.exif_transpose(image)
    alpha = image.mode in ("LA", "PA", "RGBA") or "transparency" in image.info
    image = image.convert("RGBA" if alpha else "RGB")
    if large:
        image.thumbnail((side, side), Image.LANCZOS)
    drawn = kind == "PNG" and image.getcolors(4096) is not None
    out, target = io.BytesIO(), kind if keep else "WEBP"
    more = {"icc_profile": profile} if profile else {}
    if target == "WEBP":
        image.save(out, "WEBP", **({"lossless": True} if drawn else {"quality": 85, "alpha_quality": 100}), method=4, **more)
    elif target == "JPEG":
        image.save(out, "JPEG", quality=88, optimize=True, progressive=True, **more)
    else:
        image.save(out, "PNG", optimize=True, **more)
    body = out.getvalue()
    if not large and len(body) >= len(data):
        answer({"same": "smaller"})
    answer({"format": target.lower(), "width": image.width, "height": image.height, "size": len(body)}, body)


try:
    main()
except SystemExit:
    raise
except ImportError:
    answer({"same": "pillow"})
except Exception as error:
    answer({"same": "error", "error": type(error).__name__})
