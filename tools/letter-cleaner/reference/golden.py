# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.4.*", "opencv-python-headless==4.13.*", "pillow==12.*"]
# ///
"""Draw synthetic letters, run reference.py on them, and save everything for the tests.

Real letters are other people's private writing, so none are ever used here.
Arrays are written as raw RGB bytes so the TypeScript tests need no image decoder.
"""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from reference import MODES, process

OUT = Path(__file__).parent.parent / "test" / ".golden"


def handwriting(img, x0, x1, y, color, thickness, seed):
    """A wobbly line of pretend handwriting."""
    rng = np.random.default_rng(seed)
    x = np.linspace(x0, x1, 400)
    wobble = np.sin(x / 9) * 9 + np.sin(x / 23 + rng.uniform(0, 6)) * 7
    gaps = np.sin(x / 37 + rng.uniform(0, 6)) > -0.75
    pts = np.stack([x, y + wobble], 1).round().astype(np.int32)
    for a, b, on in zip(pts[:-1], pts[1:], gaps):
        if on:
            cv2.line(img, tuple(map(int, a)), tuple(map(int, b)), color, thickness, cv2.LINE_AA)


def sheet(w, h, paper, ink, ruled=False, margin=False):
    img = np.full((h, w, 3), paper, np.uint8)
    if ruled:
        for y in range(120, h - 40, 60):
            cv2.line(img, (0, y), (w, y), (205, 190, 170), 2, cv2.LINE_AA)
    if margin:
        cv2.line(img, (110, 0), (110, h), (70, 70, 215), 3, cv2.LINE_AA)
    for i, y in enumerate(range(110, h - 60, 60)):
        handwriting(img, 140, w - 60, y, ink, 4, i)
    return img


def faint_note():
    """Grey pencil on a yellow sticky note, fading to almost nothing by the last line."""
    paper, pencil = np.float32((150, 232, 240)), np.float32((90, 95, 100))
    img = np.full((1050, 1050, 3), paper, np.uint8)
    for i, t in enumerate(np.linspace(0.6, 0.12, 12)):
        ink = tuple(map(float, paper * (1 - t) + pencil * t))
        handwriting(img, 100, 950, 110 + 75 * i, ink, 4, i)
    return img


def photograph(page, quad, size, light):
    """Place a flat page on a dark desk under uneven light, with sensor noise."""
    w, h = size
    ph, pw = page.shape[:2]
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [pw, 0], [pw, ph], [0, ph]]), np.float32(quad))
    img = cv2.warpPerspective(page, M, size, flags=cv2.INTER_AREA, borderValue=(52, 60, 70)).astype(np.float32)
    img = img * light(*np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h)))[..., None]
    img += np.random.default_rng(1).normal(0, 1.5, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def fixtures():
    blue, black = (120, 60, 30), (40, 38, 36)
    quad = [[95, 80], [1120, 120], [1150, 1510], [60, 1480]]
    gradient = lambda x, y: 1.0 - 0.35 * x - 0.15 * y
    yield "ruled", photograph(sheet(1050, 1450, (225, 238, 243), blue, True, True), quad, (1200, 1600), gradient), quad

    quad = [[70, 90], [1130, 60], [1110, 1530], [100, 1500]]
    shadow = lambda x, y: np.where(x + 0.3 * y > 0.75, 0.62, 0.97)
    yield "shadow", photograph(sheet(1050, 1450, (232, 236, 238), black), quad, (1200, 1600), shadow), quad

    quad = [[80, 70], [1110, 90], [1120, 1100], [60, 1120]]
    yield "faint", photograph(faint_note(), quad, (1200, 1200), gradient), quad

    # Strokes 5 px inside a square-on crop, on all four sides.
    page = sheet(1000, 1400, (228, 238, 243), black)
    cv2.rectangle(page, (7, 7), (1000 - 8, 1400 - 8), black, 4)
    img = np.full((1600, 1200, 3), (52, 60, 70), np.uint8)
    img[100:1500, 100:1100] = page
    yield "edges", img, [[100, 100], [1100, 100], [1100, 1500], [100, 1500]]


def save(name, bgr):
    (OUT / name).write_bytes(bgr[..., ::-1].tobytes())


def write(name, img, quad):
    """Save one photo and what reference.py makes of it. Returns its test cases."""
    save(f"{name}.rgb", img)
    cv2.imwrite(str(OUT / f"{name}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    if name == "ruled":
        cv2.imwrite(str(OUT / "12mp.jpg"), cv2.resize(img, (3000, 4000), interpolation=cv2.INTER_CUBIC))
        # Stored sideways with an EXIF flag, the way phones do it.
        exif = Image.Exif()
        exif[0x0112] = 6
        Image.fromarray(np.rot90(img[..., ::-1])).save(OUT / "rotated.jpg", exif=exif, quality=92)

    runs = [(m, "A5", False) for m in MODES] + [("natural", "A5", True)]
    if name == "ruled":
        runs.append(("natural", "A4", False))
    cases = []
    for mode, size, defringe in runs:
        file = f"{name}-{mode}-{size}{'-defringe' if defringe else ''}.rgb"
        save(file, process(img, quad, mode, size, defringe))
        cases.append(dict(name=name, width=img.shape[1], height=img.shape[0], quad=quad,
                          mode=mode, size=size, defringe=defringe, file=file))
    return cases


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor() as pool:
        cases = sum(pool.map(lambda f: write(*f), fixtures()), [])
    (OUT / "manifest.json").write_text(json.dumps(cases, indent=1))


if __name__ == "__main__":
    main()
