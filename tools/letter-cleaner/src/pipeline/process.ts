import { background, type Row } from "./background"
import { layout, type Quad, type Size } from "./geometry"
import { darken, lift } from "./lift"
import { warp, type Image } from "./warp"

export type Look = "clean" | "natural" | "ink" | "original"

export interface Options {
  look: Look
  size: Size
  /** Hides yellow halos around blue ink. Wrong for pages with red on them. */
  defringe: boolean
  /** 1 is 300 dpi. Previews use less. */
  scale?: number
}

type RGB = [number, number, number]
const CREAM: RGB = [250, 246, 238]
const WHITE: RGB = [255, 255, 255]

const levels = (x: number, lo: number, hi: number) => {
  const t = (x - lo) / (hi - lo)
  return t < 0 ? 0 : t > 1 ? 1 : t
}
const smooth = (t: number) => t * t * (3 - 2 * t)

/** Turn a photo into a clean page. Port of process() in reference/reference.py. */
export function process(photo: Image, quad: Quad, options: Options): { page: Image; flat: Image } {
  const { look, defringe, size, scale = 1 } = options
  const { W, H, w, h, x: left, y: top } = layout(quad, size, scale)
  const flat = warp(photo, quad, w, h)
  const { rowOf, ratio } = background(flat)
  if (defringe) {
    const [r, g, b] = ratio.map((p) => p.data)
    for (let i = 0; i < b.length; i++) b[i] = Math.max(r[i], g[i], b[i])
  }
  const faint = look === "clean" || look === "ink" ? lift(ratio, w, h) : null

  const paper =
    look === "clean" ? WHITE : look === "original" ? bestLitPaper(rowOf, w, h, scale) : CREAM
  const page = blankPage(W, H, paper)
  const bg = new Float32Array(w * 3)
  const boost = new Float32Array(w * 4)
  const px = new Float32Array(3)
  const edge = Math.max(1, 0.01 * Math.min(w, h))

  for (let y = 0; y < h; y++) {
    rowOf(y, bg)
    faint?.rowOf(y, boost)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const o = ((y + top) * W + x + left) * 4
      // Paper is about 1 and ink is below it, whatever the light was doing.
      for (let c = 0; c < 3; c++) px[c] = Math.min(1, flat.data[i + c] / bg[x * 3 + c])
      if (defringe) px[2] = Math.max(px[0], px[1], px[2])
      if (faint) darken(px, x, boost, faint.paper)
      const [r, g, b] = px
      const mean = (r + g + b) / 3

      if (look === "clean" || look === "natural") {
        // Clean print has a lower ceiling, so specks and paper texture drop out to white.
        const hi = look === "clean" ? 0.88 : 0.95
        page.data[o] = levels(r, 0.13, hi) * paper[0]
        page.data[o + 1] = levels(g, 0.13, hi) * paper[1]
        page.data[o + 2] = levels(b, 0.13, hi) * paper[2]
      } else if (look === "ink") {
        const t = smooth(levels(mean, 0.72, 0.92))
        for (let c = 0; c < 3; c++) {
          page.data[o + c] = flat.data[i + c] * (1 - t) + paper[c] * t
        }
      } else {
        // Not in the reference: blend bare paper into the margin over the outer 1%
        // so no seam shows. Anything dark enough to be ink is left alone.
        const inset = Math.min(x, y, w - 1 - x, h - 1 - y)
        const t = levels(1 - inset / edge, 0, 1) * smooth(levels(mean, 0.9, 0.97))
        page.data[o] = (r + (1 - r) * t) * paper[0]
        page.data[o + 1] = (g + (1 - g) * t) * paper[1]
        page.data[o + 2] = (b + (1 - b) * t) * paper[2]
      }
    }
  }
  return { page, flat }
}

/** The flattened photo on a blank page, for comparing with the result. */
export function unprocessed(flat: Image, quad: Quad, size: Size, scale: number): Image {
  const { W, H, x, y } = layout(quad, size, scale)
  const page = blankPage(W, H, WHITE)
  for (let row = 0; row < flat.height; row++) {
    const line = flat.data.subarray(row * flat.width * 4, (row + 1) * flat.width * 4)
    page.data.set(line, ((row + y) * W + x) * 4)
  }
  return page
}

function blankPage(width: number, height: number, paper: RGB): Image {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = paper[0]
    data[i + 1] = paper[1]
    data[i + 2] = paper[2]
    data[i + 3] = 255
  }
  return { data, width, height }
}

/** Median paper colour over the best-lit 30% of the page. */
function bestLitPaper(rowOf: Row, w: number, h: number, scale: number): RGB {
  const step = Math.max(1, Math.round(8 * scale))
  const row = new Float32Array(w * 3)
  const samples: RGB[] = []
  for (let y = 0; y < h; y += step) {
    rowOf(y, row)
    for (let x = 0; x < w; x += step) samples.push([row[x * 3], row[x * 3 + 1], row[x * 3 + 2]])
  }
  const sum = (s: RGB) => s[0] + s[1] + s[2]
  samples.sort((a, b) => sum(a) - sum(b))
  const lit = samples.slice(Math.floor(samples.length * 0.7))
  const median = (c: number) => lit.map((s) => s[c]).sort((a, b) => a - b)[lit.length >> 1]
  return [median(0), median(1), median(2)]
}
