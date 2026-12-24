"""Reference pipeline for the letter cleaner. Port process() to TypeScript.

process(bgr, quad, mode, size, defringe) -> BGR uint8 page at 300 dpi
quad: page corners in source px, reading order TL, TR, BR, BL
"""
import cv2
import numpy as np

CREAM = np.array([238, 246, 250], np.float32)  # BGR; RGB(250, 246, 238)
SIZES = {"A5": (1748, 2480), "A4": (2480, 3508)}
MODES = ("clean", "natural", "ink", "original")


def background(p, scale=4):
    """Blank-page estimate: close away the ink, then smooth. Run at 1/scale size.

    Also returns the small page divided by it, for lift().
    """
    h, w = p.shape[:2]
    s = small = cv2.resize(p, (w // scale, h // scale), interpolation=cv2.INTER_AREA)
    k = max(5, round(min(s.shape[:2]) * 0.04)) | 1
    s = cv2.morphologyEx(s, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    s = cv2.GaussianBlur(s, (0, 0), k / 4)
    ratio = np.clip(small.astype(np.float32) / np.maximum(s, 1), 0, 1)
    return np.maximum(cv2.resize(s, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32), 1), ratio


def levels(x, lo, hi):
    return np.clip((x - lo) / (hi - lo), 0, 1)


def lift(r, small):
    """Darken faint writing to normal strength. Pages with strong ink come back unchanged."""
    h, w = r.shape[:2]
    mean = small.mean(2)
    paper = np.median(mean)
    noise = np.percentile(mean, 84) - paper                # brighter side only: no ink there
    dark = np.maximum(paper - mean, 0)
    dark[dark < 4 * noise] = 0
    near = np.clip(cv2.GaussianBlur((dark > 0).astype(np.float32), (0, 0), 1.5) * 4, 0, 1)
    e = max(1, round(min(dark.shape) * 0.03))              # a sliver of desk is not strong ink
    inner = np.zeros_like(dark)
    inner[e:-e, e:-e] = dark[e:-e, e:-e]

    # How dark the ink is, over the page and around each point.
    blur = lambda a: cv2.GaussianBlur(a, (0, 0), min(dark.shape) * 0.05)
    page = (inner ** 2).sum() / max(inner.sum(), 1e-4)
    local = (blur(inner ** 2) + 5e-4 * page) / (blur(inner) + 5e-4)
    # Beside strong ink, faint marks are ruled lines or show-through: leave those alone.
    gain = np.clip(0.36 / np.maximum(local, max(2 * page ** 2, 6 * noise, 0.04)), 1, None)
    gain = 1 + (gain - 1) * near

    # Ink hue around each point. Coloured paper tints grey ink, so weak hues become neutral.
    ink = (inner > 0)[..., None] * (paper - small)
    hue = (blur(ink) + 1e-4) / (blur(ink.mean(2)) + 1e-4)[..., None]
    hue = 1 + (hue - 1) * levels(np.ptp(hue, axis=2, keepdims=True), 0.4, 0.6)

    gain = cv2.resize(gain, (w, h))[..., None]
    hue = cv2.resize(hue, (w, h))
    d = paper - r
    t = np.clip((gain - 1) * 4, 0, 1)
    d = d * (1 - t) + d.mean(2, keepdims=True) * hue * t
    return paper - d * gain


def process(bgr, quad, mode="clean", size="A5", defringe=False):
    W, H = SIZES[size]
    q = np.float32(quad)
    d = lambda a, b: np.linalg.norm(q[a] - q[b])
    ratio = (d(0, 3) + d(1, 2)) / (d(0, 1) + d(3, 2))      # height / width
    bw, bh = W * 0.94, H * 0.94                            # printer-safe margin
    w, h = (round(bw), round(bw * ratio)) if bw * ratio <= bh else (round(bh / ratio), round(bh))
    M = cv2.getPerspectiveTransform(q, np.float32([[0, 0], [w, 0], [w, h], [0, h]]))
    p = cv2.warpPerspective(bgr, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    g, small = background(p.astype(np.uint8))
    r = np.clip(p / g, 0, 1)                               # paper ~1, ink < 1
    if defringe:                                           # blue ink on plain paper only
        r[..., 0] = r.max(2)
        small[..., 0] = small.max(2)
    paper = CREAM
    if mode == "clean":                                    # colour ink on bare white, paper texture dropped
        paper = np.full(3, 255, np.float32)
        out = levels(lift(r, small), 0.13, 0.88) * paper
    elif mode == "natural":
        out = levels(r, 0.13, 0.95) * paper
    elif mode == "ink":                                    # exact source ink pixels
        t = levels(lift(r, small).mean(2, keepdims=True), 0.72, 0.92)
        t = t * t * (3 - 2 * t)
        out = p * (1 - t) + paper * t
    else:                                                  # original: paper colour of best-lit 30%
        f = g[::8, ::8].reshape(-1, 3)
        L = f.mean(1)
        paper = np.median(f[L >= np.percentile(L, 70)], 0)
        out = r * paper
    page = np.ones((H, W, 3), np.float32) * paper
    y, x = (H - h) // 2, (W - w) // 2
    page[y:y + h, x:x + w] = out
    return np.clip(page, 0, 255).astype(np.uint8)
