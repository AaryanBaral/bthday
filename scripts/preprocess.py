#!/usr/bin/env python3
"""
Turn a portrait photo into box-color data for the pixel portrait page.

The photo never leaves your machine. This script crops it to a square around
the face, shrinks it to a GRID x GRID grid of boxes, quantizes the colors, and
writes only those box colors (plus the eye positions) to src/data/pixels.json.

Usage:
  python3 scripts/preprocess.py photos/main.jpg
  python3 scripts/preprocess.py photos/main.jpg --closed photos/closed.jpg
  python3 scripts/preprocess.py photos/main.jpg --left-eye 30,38,14,6 --right-eye 52,38,14,6

Eye boxes are in grid coordinates (x, y, w, h). "left" and "right" always mean
the viewer's left and right, i.e. as the image appears on screen.
"""

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

# ---- Tunables ---------------------------------------------------------------

GRID = 160             # boxes per side; the page reads it from the JSON
PALETTE_SIZE = 192     # colors kept after quantization
FACE_CROP_SCALE = 1.3  # square crop side = detected (Haar, loose) face width * this
FACE_CROP_LIFT = 0.06  # shift the crop up by this * side, to keep some hair
PREVIEW_SCALE = 5      # preview PNG pixels per box
EYE_PAD = 2            # boxes around each eye box that the page repaints for blinks and glances
GLANCE_SHIFT = 0.18    # how far a drawn glance moves the iris, as a share of eye width

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "src" / "data" / "pixels.json"
DEFAULT_PREVIEW = ROOT / "photos" / "preview.png"


# ---- Helpers ----------------------------------------------------------------

def parse_box(text, name):
    try:
        values = [int(v) for v in text.split(",")]
    except ValueError:
        values = []
    if len(values) not in (3, 4):
        sys.exit(f"--{name} expects comma-separated integers, got {text!r}")
    return values


def load(path):
    img = Image.open(path)
    img = ImageOps.exif_transpose(img)
    return img.convert("RGB")


def try_import_cv2():
    try:
        import cv2
        import numpy as np
        return cv2, np
    except ImportError:
        return None, None


def detect_face(img):
    """Return (x, y, w, h) of the largest face in source pixels, or None."""
    cv2, np = try_import_cv2()
    if cv2 is None:
        return None
    gray = cv2.cvtColor(np.array(img), cv2.COLOR_RGB2GRAY)
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    min_side = min(img.size) // 5
    faces = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=6, minSize=(min_side, min_side))
    if len(faces) == 0:
        return None
    return max(faces, key=lambda f: f[2] * f[3])


def square_crop(img, face):
    """Square crop centered on the face (or the upper middle if no face)."""
    w, h = img.size
    if face is not None:
        fx, fy, fw, fh = face
        side = int(fw * FACE_CROP_SCALE)
        cx = fx + fw / 2
        cy = fy + fh / 2 - side * FACE_CROP_LIFT
    else:
        side = min(w, h)
        cx, cy = w / 2, h * 0.42
    side = min(side, w, h)
    left = int(round(min(max(cx - side / 2, 0), w - side)))
    top = int(round(min(max(cy - side / 2, 0), h - side)))
    return left, top, side


def detect_eyes(cropped):
    """Find both eyes in the cropped square. Returns [left_box, right_box] in grid coords or None."""
    cv2, np = try_import_cv2()
    if cv2 is None:
        return None
    side = cropped.size[0]
    gray = cv2.cvtColor(np.array(cropped), cv2.COLOR_RGB2GRAY)
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_eye.xml")
    min_side = side // 14
    found = cascade.detectMultiScale(gray, scaleFactor=1.05, minNeighbors=8, minSize=(min_side, min_side))
    # Eyes sit in the upper-middle band of a face crop; drop anything else (nostrils, earrings).
    found = [e for e in found if side * 0.2 < e[1] + e[3] / 2 < side * 0.65]
    if len(found) < 2:
        return None
    found = sorted(found, key=lambda e: e[2] * e[3], reverse=True)[:2]
    found.sort(key=lambda e: e[0])
    scale = GRID / side
    boxes = []
    for ex, ey, ew, eh in found:
        # Haar boxes are loose squares around the eye; tighten to the eye opening.
        cx, cy = (ex + ew / 2) * scale, (ey + eh / 2) * scale
        bw, bh = ew * 0.85 * scale, eh * 0.42 * scale
        boxes.append([int(round(cx - bw / 2)), int(round(cy - bh / 2)),
                      max(3, int(round(bw))), max(2, int(round(bh)))])
    return boxes


# ---- Synthesized eye frames -------------------------------------------------
#
# Without extra photos, the closed / looking-left / looking-right frames are drawn
# here at full resolution (smooth, then shrunk to boxes like the rest), editing
# only the area around each eye box.

def eye_parts(cv2, np, patch, inner):
    """Finds the iris, the eye opening and the lash color inside one eye patch."""
    ix0, iy0, ix1, iy1 = inner
    h, w = patch.shape[:2]
    lum = patch @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    mx, mn = patch.max(axis=2), patch.min(axis=2)
    sat = (mx - mn) / np.maximum(mx, 1)

    inside = np.zeros((h, w), bool)
    inside[iy0:iy1, ix0:ix1] = True
    skin_lum = float(np.median(lum[~inside]))
    skin_sat = float(np.median(sat[~inside]))
    dark = inside & (lum < skin_lum * 0.45)

    # Eye whites: pale, less saturated than skin. Keep only the big blobs, not stray specks.
    white_raw = (inside & ~dark & (sat < skin_sat - 0.1)).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(white_raw, connectivity=8)
    keep = [i for i in range(1, n) if stats[i, cv2.CC_STAT_AREA] >= max(12, white_raw.sum() * 0.08)]
    white = np.isin(labels, keep)

    # Iris: the dark gap between the white on its left and the white on its right.
    seed = ix0 + int(np.argmax(dark[:, ix0:ix1].sum(0)))
    lefts, rights, rows = [], [], []
    for y in range(iy0, iy1):
        wl = np.nonzero(white[y, :seed])[0]
        wr = np.nonzero(white[y, seed:])[0]
        if len(wl) and len(wr):
            lefts.append(wl.max() + 1)
            rights.append(seed + wr.min() - 1)
            rows.append(y)
    if rows:
        left, right = float(np.median(lefts)), float(np.median(rights))
    else:  # only one side shows white: use the dark run through the seed column
        dcols = np.nonzero(dark[iy0:iy1].any(0))[0]
        left, right = float(max(dcols.min(), seed - (iy1 - iy0) * 0.5)), float(min(dcols.max(), seed + (iy1 - iy0) * 0.5))
    cx = (left + right) / 2
    # The whites start a little outside the iris edge, so pad the radius slightly.
    r = max(3.0, (right - left) / 2 * 1.12)

    # Vertical center: the thickest part of the dark area between the whites (lashes are thin).
    dist = cv2.distanceTransform(cv2.morphologyEx(dark.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)),
                                 cv2.DIST_L2, 5)
    band = dist[:, int(left):int(right) + 1]
    cy = float(np.unravel_index(int(np.argmax(band)), band.shape)[0]) if band.size and band.max() > 0 \
        else (iy0 + iy1) / 2

    # Opening: an almond through both eye corners, arching just over and under the iris.
    wy, wx = np.nonzero(white)
    if len(wx):
        xl, xr = float(wx.min()), float(wx.max())
        yl = float(wy[wx <= xl + 3].mean())
        yr = float(wy[wx >= xr - 3].mean())
    else:
        xl, xr = cx - r * 1.8, cx + r * 1.8
        yl = yr = cy
    xl, xr = min(xl, cx - r), max(xr, cx + r)
    top_fit = np.polyfit([xl, cx, xr], [yl, cy - r * 0.85, yr], 2)
    bottom_fit = np.polyfit([xl, cx, xr], [yl, cy + r * 0.9, yr], 2)
    xs = np.arange(w)
    top = np.polyval(top_fit, xs)
    bottom = np.maximum(np.polyval(bottom_fit, xs), top)
    yy, xx = np.mgrid[0:h, 0:w]
    opening = (xx >= xl) & (xx <= xr) & (yy >= top[xx]) & (yy <= bottom[xx])
    c0, c1 = int(np.floor(xl)), int(np.ceil(xr))
    disc = (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r

    lash = patch[dark].reshape(-1, 3)
    lash = lash[np.argsort(lash @ np.array([0.2126, 0.7152, 0.0722]))][: max(1, len(lash) // 10)].mean(0) \
        if len(lash) else np.array([30.0, 22.0, 20.0])
    return dict(cx=cx, cy=cy, r=r, disc=disc, opening=opening, white=white, dark=dark, inside=inside,
                lash=lash, top=top, bottom=bottom, c0=c0, c1=c1)


def move_iris(cv2, np, patch, parts, dx):
    """The same eye looking dx pixels sideways: iris moves, eye white fills where it was."""
    h, w = patch.shape[:2]
    out = patch.copy()
    opening, disc, white = parts["opening"], parts["disc"], parts["white"]

    # Erase the iris: fill with the average eye-white color of the same row (or the nearest
    # row that has white), which keeps the lid shading, then soften it.
    white_rows = [y for y in range(h) if white[y].any()]
    white_mean = patch[white].mean(0) if white.any() else patch[opening].mean(0)
    erase = disc & opening
    fill = out.copy()
    for y in range(h):
        if not erase[y].any():
            continue
        ry = min(white_rows, key=lambda wy: abs(wy - y)) if white_rows else None
        fill[y, erase[y]] = patch[ry, white[ry]].mean(0) if ry is not None else white_mean
    fill = cv2.GaussianBlur(fill, (0, 0), 1.5)
    out[erase] = fill[erase]

    # Paint the iris back, shifted, with a soft edge, only inside the opening.
    yy, xx = np.mgrid[0:h, 0:w]
    sx = xx - dx
    d = np.sqrt((sx - parts["cx"]) ** 2 + (yy - parts["cy"]) ** 2)
    alpha = np.clip(parts["r"] - d + 0.5, 0, 1) * opening
    src_x = np.clip(np.round(sx).astype(int), 0, w - 1)
    src = patch[yy, src_x]
    return out * (1 - alpha[..., None]) + src * alpha[..., None]


def close_eye(cv2, np, patch, parts, edit_area):
    """The same eye closed: lid skin over the opening and upper lashes, with a curved lash line."""
    h, w = patch.shape[:2]
    top, bottom, c0, c1 = parts["top"], parts["bottom"], parts["c0"], parts["c1"]
    oh = max(4.0, float(np.max(bottom[c0:c1 + 1] - top[c0:c1 + 1])))
    lash_band = oh * 0.35  # upper lashes and liner sit just above the opening

    # Region to cover: the opening plus the lash band above it, a little wider at the corners.
    yy, xx = np.mgrid[0:h, 0:w]
    region = (xx >= c0 - 2) & (xx <= c1 + 2) & (yy >= top[xx] - lash_band) & (yy <= bottom[xx] + 1)
    region &= edit_area

    # Each column fades from the lid skin above the lashes to the skin below the eye.
    # The samples are smoothed across columns so the lid has no stripes.
    span = range(max(0, c0 - 2), min(w, c1 + 3))
    above, below, ranges = {}, {}, {}
    for c in span:
        rows = np.nonzero(region[:, c])[0]
        if len(rows):
            y0, y1 = rows.min(), rows.max()
            ranges[c] = (rows, y0, y1)
            above[c] = patch[max(0, y0 - 6):max(1, y0 - 1), c].mean(0)
            below[c] = patch[min(h - 1, y1 + 2):min(h, y1 + 7), c].mean(0)
    cs = sorted(ranges)
    if cs:
        smooth = lambda d: cv2.GaussianBlur(np.array([d[c] for c in cs], np.float32)[None], (0, 0), 5.0)[0]
        above_s, below_s = smooth(above), smooth(below)
    fill = patch.copy()
    for i, c in enumerate(cs):
        rows, y0, y1 = ranges[c]
        t = ((rows - y0) / max(1, y1 - y0))[:, None]
        fill[rows, c] = above_s[i] * (1 - t) + below_s[i] * t
    fill = cv2.GaussianBlur(fill, (0, 0), 2.0)
    soft = cv2.GaussianBlur(region.astype(np.float32), (0, 0), 1.2)[..., None]
    out = patch * (1 - soft) + fill * soft

    # Lash line: corner to corner just above the lower lid, thickest in the middle.
    ss = 4  # draw 4x larger, then shrink for smooth edges
    mask = Image.new("L", (w * ss, h * ss), 0)
    draw = ImageDraw.Draw(mask)
    thick = max(3.0, oh * 0.2)
    upper, lower = [], []
    n = 40
    for i in range(n + 1):
        t = i / n
        x = c0 + (c1 - c0) * t
        y = top[int(round(x))] * 0.3 + bottom[int(round(x))] * 0.7
        half = thick * (0.3 + 0.7 * np.sin(np.pi * t)) / 2
        upper.append((x * ss, (y - half) * ss))
        lower.append((x * ss, (y + half) * ss))
    draw.polygon(upper + lower[::-1], fill=255)
    alpha = np.asarray(mask.resize((w, h), Image.Resampling.LANCZOS), np.float32)[..., None] / 255
    return out * (1 - alpha) + parts["lash"] * alpha


def synthesize_eye_frames(cropped, eye_boxes, pad):
    """closed / left / right versions of the cropped photo, or None without OpenCV."""
    cv2, np = try_import_cv2()
    if cv2 is None:
        return None
    base = np.asarray(cropped, np.float32)
    side = base.shape[0]
    scale = side / GRID
    frames = {name: base.copy() for name in ("closed", "left", "right")}
    for x, y, w, h in eye_boxes:
        X0, Y0 = max(0, int((x - pad) * scale)), max(0, int((y - pad) * scale))
        X1, Y1 = min(side, int(np.ceil((x + w + pad) * scale))), min(side, int(np.ceil((y + h + pad) * scale)))
        patch = base[Y0:Y1, X0:X1]
        inner = (int(x * scale) - X0, int(y * scale) - Y0, int((x + w) * scale) - X0, int((y + h) * scale) - Y0)
        parts = eye_parts(cv2, np, patch, inner)
        # Keep every edit a few pixels inside the patch so the boxes around it never change.
        edit_area = np.zeros(patch.shape[:2], bool)
        m = int(scale * 0.8)
        edit_area[m:-m, m:-m] = True
        shift = GLANCE_SHIFT * w * scale
        frames["closed"][Y0:Y1, X0:X1] = close_eye(cv2, np, patch, parts, edit_area)
        frames["left"][Y0:Y1, X0:X1] = move_iris(cv2, np, patch, parts, -shift)
        frames["right"][Y0:Y1, X0:X1] = move_iris(cv2, np, patch, parts, shift)
    return {k: Image.fromarray(np.clip(v, 0, 255).astype(np.uint8)) for k, v in frames.items()}


def write_eye_preview(path, palette, frames, eyes, pad):
    """Side-by-side zoom of each eye in every frame, to check the blink and glances."""
    scale = 10
    rows = []
    for name, ind in frames.items():
        img = Image.new("RGB", (GRID, GRID))
        img.putdata([tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in (palette[k] for k in ind)])
        tiles = []
        for e in eyes.values():
            box = (e["x"] - pad, e["y"] - pad, e["x"] + e["w"] + pad, e["y"] + e["h"] + pad)
            tile = img.crop(box)
            tiles.append(tile.resize((tile.width * scale, tile.height * scale), Image.Resampling.NEAREST))
        row = Image.new("RGB", (sum(t.width for t in tiles) + 10 * len(tiles) + 70, max(t.height for t in tiles)), "white")
        ImageDraw.Draw(row).text((4, 4), name, fill="black")
        x = 70
        for t in tiles:
            row.paste(t, (x, 0))
            x += t.width + 10
        rows.append(row)
    sheet = Image.new("RGB", (max(r.width for r in rows), sum(r.height + 10 for r in rows)), "white")
    y = 0
    for r in rows:
        sheet.paste(r, (0, y))
        y += r.height + 10
    sheet.save(path)


def quantize_frames(frames, colors):
    """Quantize all frames against one shared palette. Returns (palette_hex, [indices per frame])."""
    stacked = Image.new("RGB", (GRID, GRID * len(frames)))
    for i, frame in enumerate(frames):
        stacked.paste(frame, (0, GRID * i))
    q = stacked.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    raw_palette = q.getpalette()
    data = list(q.get_flattened_data() if hasattr(q, "get_flattened_data") else q.getdata())

    # Keep only used colors, most frequent first, so common colors get short indices.
    counts = {}
    for idx in data:
        counts[idx] = counts.get(idx, 0) + 1
    order = sorted(counts, key=counts.get, reverse=True)
    remap = {old: new for new, old in enumerate(order)}
    palette = ["#%02x%02x%02x" % tuple(raw_palette[old * 3: old * 3 + 3]) for old in order]
    indices = [remap[i] for i in data]

    per_frame = GRID * GRID
    return palette, [indices[i * per_frame:(i + 1) * per_frame] for i in range(len(frames))]


def write_preview(path, palette, indices, eyes):
    img = Image.new("RGB", (GRID, GRID))
    img.putdata([tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in (palette[k] for k in indices)])
    img = img.resize((GRID * PREVIEW_SCALE, GRID * PREVIEW_SCALE), Image.Resampling.NEAREST)
    draw = ImageDraw.Draw(img)
    # The page shows only the circle inscribed in the square.
    size = GRID * PREVIEW_SCALE
    draw.ellipse([0, 0, size - 1, size - 1], outline=(255, 255, 255), width=2)
    for name, color in (("left", (0, 255, 120)), ("right", (255, 60, 200))):
        e = eyes[name]
        s = PREVIEW_SCALE
        draw.rectangle([e["x"] * s, e["y"] * s, (e["x"] + e["w"]) * s - 1, (e["y"] + e["h"]) * s - 1],
                       outline=color, width=2)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


# ---- Main -------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("photo", help="main photo: eyes open, looking forward")
    parser.add_argument("--closed", help="optional photo with eyes closed (same pose and framing)")
    parser.add_argument("--left", help="optional photo looking to the viewer's left (same pose and framing)")
    parser.add_argument("--right", help="optional photo looking to the viewer's right (same pose and framing)")
    parser.add_argument("--crop", help="manual square crop in source pixels: x,y,size")
    parser.add_argument("--left-eye", help="manual eye box in grid coords: x,y,w,h")
    parser.add_argument("--right-eye", help="manual eye box in grid coords: x,y,w,h")
    parser.add_argument("--no-synth", action="store_true",
                        help="don't draw closed / left / right frames; let the page animate the eyes itself")
    parser.add_argument("--colors", type=int, default=PALETTE_SIZE, help=f"palette size (default {PALETTE_SIZE})")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="output JSON path")
    parser.add_argument("--preview", default=str(DEFAULT_PREVIEW), help="preview PNG path (eye boxes outlined)")
    args = parser.parse_args()

    main_img = load(args.photo)

    if args.crop:
        left, top, side = parse_box(args.crop, "crop")
        crop_note = "manual"
    else:
        face = detect_face(main_img)
        left, top, side = square_crop(main_img, face)
        crop_note = "face detected" if face is not None else "no face found, used upper-center square"
    box = (left, top, left + side, top + side)

    frame_paths = {"open": args.photo, "closed": args.closed, "left": args.left, "right": args.right}
    frame_paths = {k: v for k, v in frame_paths.items() if v}
    cropped = {}
    for name, path in frame_paths.items():
        img = main_img if name == "open" else load(path)
        if img.size != main_img.size:
            print(f"warning: {name} frame is {img.size}, main is {main_img.size}; crop may not line up")
        cropped[name] = img.crop(box)

    if args.left_eye and args.right_eye:
        eye_boxes = [parse_box(args.left_eye, "left-eye"), parse_box(args.right_eye, "right-eye")]
        eye_note = "manual"
    elif args.left_eye or args.right_eye:
        sys.exit("pass both --left-eye and --right-eye, or neither")
    else:
        eye_boxes = detect_eyes(cropped["open"])
        eye_note = "auto-detected"
        if eye_boxes is None:
            small_open = cropped["open"].resize((GRID, GRID), Image.Resampling.LANCZOS)
            palette, (indices,) = quantize_frames([small_open], args.colors)
            write_preview(Path(args.preview), palette, indices,
                          {"left": dict(x=0, y=0, w=0, h=0), "right": dict(x=0, y=0, w=0, h=0)})
            sys.exit("Could not find both eyes automatically.\n"
                     f"Open {args.preview} (each box is {PREVIEW_SCALE}px) and pass them by hand, e.g.\n"
                     "  --left-eye 42,77,19,9 --right-eye 89,65,23,12")
    eyes = {name: dict(zip("xywh", b)) for name, b in zip(("left", "right"), eye_boxes)}

    # Draw any blink / glance frame that wasn't given as a photo.
    missing = [k for k in ("closed", "left", "right") if k not in cropped]
    drawn = []
    if missing and not args.no_synth:
        synth = synthesize_eye_frames(cropped["open"], eye_boxes, EYE_PAD)
        if synth is None:
            print("note: OpenCV not installed, so the page will draw blinks and glances itself")
        else:
            for k in missing:
                cropped[k] = synth[k]
                drawn.append(k)

    small = {k: v.resize((GRID, GRID), Image.Resampling.LANCZOS) for k, v in cropped.items()}
    palette, frame_indices = quantize_frames(list(small.values()), args.colors)
    frames = dict(zip(small.keys(), frame_indices))

    # Extra frames only ever change the eyes, so store just those patches.
    def patches(indices):
        out = []
        for e in eyes.values():
            x0, y0 = max(0, e["x"] - EYE_PAD), max(0, e["y"] - EYE_PAD)
            x1, y1 = min(GRID, e["x"] + e["w"] + EYE_PAD), min(GRID, e["y"] + e["h"] + EYE_PAD)
            data = [indices[y * GRID + x] for y in range(y0, y1) for x in range(x0, x1)]
            out.append({"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "data": data})
        return {"patches": out}

    stored = {k: (v if k == "open" else patches(v)) for k, v in frames.items()}

    # Palette + indices is much smaller than repeating hex strings; keep whichever wins.
    to_hex = lambda v: [palette[i] for i in v]
    indexed = {"width": GRID, "height": GRID, "palette": palette, "frames": stored, "eyes": eyes, "eyePad": EYE_PAD}
    hexed = {"width": GRID, "height": GRID, "eyes": eyes, "eyePad": EYE_PAD,
             "frames": {k: to_hex(v) if k == "open" else
                        {"patches": [{**p, "data": to_hex(p["data"])} for p in v["patches"]]}
                        for k, v in stored.items()}}
    indexed_text = json.dumps(indexed, separators=(",", ":"))
    hexed_text = json.dumps(hexed, separators=(",", ":"))
    use_indexed = len(indexed_text) < len(hexed_text) * 0.8
    text = indexed_text if use_indexed else hexed_text

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text + "\n")
    write_preview(Path(args.preview), palette, frames["open"], eyes)
    eye_preview = Path(args.preview).with_name("eyes-preview.png")
    write_eye_preview(eye_preview, palette, frames, eyes, EYE_PAD)

    print(f"crop:    x={left} y={top} size={side} ({crop_note})")
    print(f"grid:    {GRID}x{GRID}, frames: {', '.join(frames)}" + (f" (drawn: {', '.join(drawn)})" if drawn else ""))
    print(f"colors:  {len(palette)}")
    print(f"eyes:    left {eye_boxes[0]}  right {eye_boxes[1]} ({eye_note})")
    print(f"size:    {len(text) / 1024:.1f} KB ({'palette + indices' if use_indexed else 'hex colors'}; "
          f"hex would be {len(hexed_text) / 1024:.1f} KB)")
    print(f"wrote:   {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out}")
    print(f"preview: {args.preview}  <- check the eye boxes")
    print(f"eyes:    {eye_preview}  <- check the blink and glance frames")


if __name__ == "__main__":
    main()
