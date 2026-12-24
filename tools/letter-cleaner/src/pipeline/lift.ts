import { enlarge, gaussian, type Plane } from "./background"

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x)

/**
 * How much to darken faint writing, and what colour it is. Port of lift() in reference.py.
 * `small` is the quarter-size page divided by its background. Each row holds gain, then the
 * ink's red, green and blue relative to their mean. Null means the ink is strong already.
 */
export function lift(small: Plane[], width: number, height: number) {
  const { w, h } = small[0]
  const plane = (value: (i: number) => number): Plane => ({
    data: Float32Array.from({ length: w * h }, (_, i) => value(i)),
    w,
    h,
  })
  const [r, g, b] = small.map((p) => p.data)
  const mean = plane((i) => (r[i] + g[i] + b[i]) / 3)
  const sorted = mean.data.slice().sort()
  const paper = sorted[sorted.length >> 1]
  // Measured on the brighter side only, where there is no ink.
  const noise = sorted[Math.floor(sorted.length * 0.84)] - paper
  const dark = plane((i) => {
    const d = paper - mean.data[i]
    return d < 4 * noise ? 0 : Math.max(0, d)
  })

  // Ignore the outer 3% when measuring: a sliver of desk is not strong ink.
  const side = Math.min(w, h)
  const e = Math.max(1, Math.round(side * 0.03))
  const inner = plane((i) => {
    const x = i % w
    const y = (i - x) / w
    return x < e || y < e || x >= w - e || y >= h - e ? 0 : dark.data[i]
  })
  const squared = plane((i) => inner.data[i] ** 2)
  const sum = (p: Plane) => p.data.reduce((a, v) => a + v, 0)
  const page = sum(squared) / Math.max(sum(inner), 1e-4)

  // How dark the ink is around each point. Beside strong ink, faint marks are ruled
  // lines or show-through, so the floor rises to leave those alone.
  const floor = Math.max(2 * page ** 2, 6 * noise, 0.04)
  if (floor >= 0.36) return null
  const near = plane((i) => (dark.data[i] > 0 ? 1 : 0))
  gaussian(near, 1.5)
  const amount = plane((i) => inner.data[i])
  for (const p of [amount, squared]) gaussian(p, side * 0.05)
  const gain = plane((i) => {
    const local = (squared.data[i] + 5e-4 * page) / (amount.data[i] + 5e-4)
    const full = Math.max(1, 0.36 / Math.max(local, floor))
    return 1 + (full - 1) * clamp(near.data[i] * 4, 0, 1)
  })

  // Coloured paper tints grey ink, so weak hues become neutral.
  const hue = small.map(({ data }) => {
    const p = plane((i) => (inner.data[i] > 0 ? paper - data[i] : 0))
    gaussian(p, side * 0.05)
    return p
  })
  for (let i = 0; i < w * h; i++) {
    const c = hue.map((p) => (p.data[i] + 1e-4) / (amount.data[i] + 1e-4))
    const keep = clamp((Math.max(...c) - Math.min(...c) - 0.4) / 0.2, 0, 1)
    hue.forEach((p, ch) => (p.data[i] = 1 + (c[ch] - 1) * keep))
  }

  return { paper, rowOf: enlarge([gain, ...hue], width, height) }
}

/** Apply one row of lift() to a pixel's [r, g, b], in place. */
export function darken(px: Float32Array, x: number, row: Float32Array, paper: number) {
  const gain = row[x * 4]
  if (gain === 1) return
  const t = Math.min(1, (gain - 1) * 4)
  const mean = paper - (px[0] + px[1] + px[2]) / 3
  for (let c = 0; c < 3; c++) {
    const d = (paper - px[c]) * (1 - t) + mean * row[x * 4 + 1 + c] * t
    px[c] = paper - d * gain
  }
}
