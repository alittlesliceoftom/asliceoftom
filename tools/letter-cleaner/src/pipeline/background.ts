import type { Image } from "./warp"

const SCALE = 4

/** One colour channel of a small image. */
export interface Plane {
  data: Float32Array
  w: number
  h: number
}

/** Fills `out` with row y of some full-size planes, interleaved. */
export type Row = (y: number, out: Float32Array) => void

/**
 * Blank-page estimate: close away the ink, then smooth. Run at quarter size.
 * Also returns the quarter-size page divided by it, for lift().
 */
export function background(img: Image): { rowOf: Row; ratio: Plane[] } {
  const ratio: Plane[] = []
  const planes = [0, 1, 2].map((channel) => {
    const small = shrink(img, channel)
    const page = small.data.slice()
    const k = Math.max(5, Math.round(Math.min(small.w, small.h) * 0.04)) | 1
    eachLine(small, (line) => slidingMax(line, k))
    eachLine(small, (line) => slidingMin(line, k))
    gaussian(small, k / 4)
    for (let i = 0; i < page.length; i++) {
      small.data[i] = Math.max(1, small.data[i])
      page[i] = Math.min(1, page[i] / small.data[i])
    }
    ratio.push({ ...small, data: page })
    return small
  })
  return { rowOf: enlarge(planes, img.width, img.height), ratio }
}

/** Blur in place. */
export function gaussian(plane: Plane, sigma: number) {
  for (const size of boxSizes(sigma)) eachLine(plane, (line) => boxBlur(line, size))
}

/** Which source pixels fall in each target pixel, and how much of each. */
function spans(from: number, to: number) {
  const ratio = from / to
  return Array.from({ length: to }, (_, i) => {
    const start = i * ratio
    const end = Math.min(from, start + ratio)
    const first = Math.floor(start + 1e-6)
    const weights: number[] = []
    for (let s = first; s < end - 1e-6; s++) {
      weights.push((Math.min(end, s + 1) - Math.max(start, s)) / ratio)
    }
    return { first, weights }
  })
}

/** Area-average down to quarter size. */
function shrink({ data, width, height }: Image, channel: number): Plane {
  const w = Math.max(1, Math.floor(width / SCALE))
  const h = Math.max(1, Math.floor(height / SCALE))
  const out = new Float32Array(w * h)
  const cols = spans(width, w)
  spans(height, h).forEach((r, y) => {
    r.weights.forEach((wy, j) => {
      const base = (r.first + j) * width
      for (let x = 0; x < w; x++) {
        const { first, weights } = cols[x]
        let sum = 0
        for (let i = 0; i < weights.length; i++) {
          sum += weights[i] * data[(base + first + i) * 4 + channel]
        }
        out[y * w + x] += wy * sum
      }
    })
  })
  return { data: out, w, h }
}

/** Run a 1D filter in place along every row, then every column. */
function eachLine({ data, w, h }: Plane, filter: (line: Float32Array) => void) {
  for (let y = 0; y < h; y++) filter(data.subarray(y * w, (y + 1) * w))
  const column = new Float32Array(h)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) column[y] = data[y * w + x]
    filter(column)
    for (let y = 0; y < h; y++) data[y * w + x] = column[y]
  }
}

/** Van Herk sliding maximum: three comparisons per pixel, whatever the window size. */
function slidingMax(line: Float32Array, k: number) {
  const r = k >> 1
  const n = Math.ceil((line.length + 2 * r) / k) * k
  const ahead = new Float32Array(n).fill(-Infinity)
  ahead.set(line, r)
  const behind = ahead.slice()
  for (let i = 1; i < n; i++) {
    if (i % k) ahead[i] = Math.max(ahead[i], ahead[i - 1])
    const j = n - 1 - i
    if ((j + 1) % k) behind[j] = Math.max(behind[j], behind[j + 1])
  }
  for (let i = 0; i < line.length; i++) line[i] = Math.max(behind[i], ahead[i + 2 * r])
}

function slidingMin(line: Float32Array, k: number) {
  for (let i = 0; i < line.length; i++) line[i] = -line[i]
  slidingMax(line, k)
  for (let i = 0; i < line.length; i++) line[i] = -line[i]
}

/** Three box widths that together approximate a Gaussian. */
function boxSizes(sigma: number) {
  const ideal = Math.sqrt(4 * sigma * sigma + 1)
  const small = Math.floor(ideal) - (Math.floor(ideal) % 2 ? 0 : 1)
  const count = Math.round(
    (12 * sigma * sigma - 3 * small * small - 12 * small - 9) / (-4 * small - 4),
  )
  return [0, 1, 2].map((i) => (i < count ? small : small + 2))
}

/** Running average, mirrored at the ends. */
function boxBlur(line: Float32Array, size: number) {
  const n = line.length
  const r = Math.min(size >> 1, n - 1)
  if (r < 1) return
  const src = line.slice()
  const at = (i: number) => src[i < 0 ? -i : i >= n ? 2 * n - 2 - i : i]
  let sum = 0
  for (let i = -r; i <= r; i++) sum += at(i)
  for (let i = 0; i < n; i++) {
    line[i] = sum / (2 * r + 1)
    sum += at(i + r + 1 < 2 * n - 1 ? i + r + 1 : n - 1) - at(i - r)
  }
}

/** Bilinear scale back up, one row at a time so no full-size copy is needed. */
export function enlarge(planes: Plane[], width: number, height: number): Row {
  const { w, h } = planes[0]
  const lookup = (i: number, from: number, to: number) => {
    const s = Math.min(from - 1, Math.max(0, ((i + 0.5) * from) / to - 0.5))
    const lo = Math.min(Math.floor(s), Math.max(0, from - 2))
    return { lo, hi: Math.min(lo + 1, from - 1), t: s - lo }
  }
  const cols = Array.from({ length: width }, (_, x) => lookup(x, w, width))
  return (y, out) => {
    const row = lookup(y, h, height)
    planes.forEach(({ data }, channel) => {
      const top = row.lo * w
      const bottom = row.hi * w
      for (let x = 0; x < width; x++) {
        const { lo, hi, t } = cols[x]
        const a = data[top + lo] + (data[top + hi] - data[top + lo]) * t
        const b = data[bottom + lo] + (data[bottom + hi] - data[bottom + lo]) * t
        out[x * planes.length + channel] = a + (b - a) * row.t
      }
    })
  }
}
