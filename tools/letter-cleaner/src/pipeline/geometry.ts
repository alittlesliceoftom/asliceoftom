export type Point = [number, number]
/** Page corners in reading order: top left, top right, bottom right, bottom left. */
export type Quad = [Point, Point, Point, Point]
export type Size = "A5" | "A4"

/** Page sizes in pixels at 300 dpi. */
export const SIZES: Record<Size, [number, number]> = { A5: [1748, 2480], A4: [2480, 3508] }
const SAFE_AREA = 0.94

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Where the letter lands on the page. `scale` shrinks everything for previews. */
export function layout(q: Quad, size: Size, scale = 1) {
  const W = Math.round(SIZES[size][0] * scale)
  const H = Math.round(SIZES[size][1] * scale)
  const ratio = (dist(q[0], q[3]) + dist(q[1], q[2])) / (dist(q[0], q[1]) + dist(q[3], q[2]))
  const bw = W * SAFE_AREA
  const bh = H * SAFE_AREA
  const fitsWidth = bw * ratio <= bh
  const w = Math.max(1, Math.round(fitsWidth ? bw : bh / ratio))
  const h = Math.max(1, Math.round(fitsWidth ? bw * ratio : bh))
  return { W, H, w, h, x: (W - w) >> 1, y: (H - h) >> 1 }
}

/** Resolution the photo really provides once the crop is printed at this size. */
export function printDpi(q: Quad, size: Size) {
  const across = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2
  return (300 * across) / layout(q, size).w
}

/** True if the corners make a sensible page: convex, in order, and not tiny. */
export function isValidQuad(q: Quad, minArea: number) {
  let area = 0
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]]
    const turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (turn <= 0) return false
    area += (a[0] * b[1] - b[0] * a[1]) / 2
  }
  return area >= minArea
}

/** Homography from a w x h rectangle to the quad, as [a, b, c, d, e, f, g, h]. */
export function rectToQuad(q: Quad, w: number, h: number) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q
  const dx1 = x1 - x2
  const dx2 = x3 - x2
  const dy1 = y1 - y2
  const dy2 = y3 - y2
  const sx = x0 - x1 + x2 - x3
  const sy = y0 - y1 + y2 - y3
  const den = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / den
  const k = (dx1 * sy - sx * dy1) / den
  return [
    (x1 - x0 + g * x1) / w,
    (x3 - x0 + k * x3) / h,
    x0,
    (y1 - y0 + g * y1) / w,
    (y3 - y0 + k * y3) / h,
    y0,
    g / w,
    k / h,
  ]
}
