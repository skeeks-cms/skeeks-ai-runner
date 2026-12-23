"""A picture for a web page: not larger than the asked side, WebP when that is smaller (pictures.mjs).

argv: the longest side, "keep" (the format stays) or "webp". The picture comes on stdin; stdout is one line of JSON and,
when there is a new picture, its bytes. Whatever is not surely safe to change is left alone: {"same": reason}.
"""
import io
import json
import sys


def answer(head, body=b""):
    sys.stdout.buffer.write(json.dumps(head).encode() + b"\n" + body)
    sys.exit(0)


def main():
    from PIL import Image, ImageOps
    side, keep = int(sys.argv[1]), sys.argv[2] == "keep"
    data = sys.stdin.buffer.read()
    Image.MAX_IMAGE_PIXELS = None
    image = Image.open(io.BytesIO(data))
    kind = image.format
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
