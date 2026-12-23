import { rectToQuad, type Quad } from "./geometry"

/** RGBA pixels. */
export interface Image {
  data: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
}

// Bicubic weights (a = -0.75) at 1/32 px steps, the same table OpenCV uses.
const STEPS = 32
const WEIGHTS = new Float32Array(STEPS * 4)
for (let i = 0; i < STEPS; i++) {
  const x = i / STEPS
  const A = -0.75
  const w0 = ((A * (x + 1) - 5 * A) * (x + 1) + 8 * A) * (x + 1) - 4 * A
  const w1 = ((A + 2) * x - (A + 3)) * x * x + 1
  const w2 = ((A + 2) * (1 - x) - (A + 3)) * (1 - x) * (1 - x) + 1
  WEIGHTS.set([w0, w1, w2, 1 - w0 - w1 - w2], i * 4)
}

/** Flatten the quad to a w x h rectangle. Pixels beyond the photo repeat its edge. */
export function warp(src: Image, quad: Quad, w: number, h: number): Image {
  const { data, width: sw, height: sh } = src
  const out = new Uint8ClampedArray(w * h * 4)
  const [a, b, c, d, e, f, g, k] = rectToQuad(quad, w, h)
  const col = new Int32Array(4)
  const row = new Int32Array(4)
  const clamp = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v)

  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4) {
      const z = STEPS / (g * x + k * y + 1)
      const px = Math.round((a * x + b * y + c) * z)
      const py = Math.round((d * x + e * y + f) * z)
      const ix = (px >> 5) - 1
      const iy = (py >> 5) - 1
      const wx = (px & 31) * 4
      const wy = (py & 31) * 4
      for (let i = 0; i < 4; i++) {
        col[i] = clamp(ix + i, sw - 1) * 4
        row[i] = clamp(iy + i, sh - 1) * sw * 4
      }
      const x0 = WEIGHTS[wx]
      const x1 = WEIGHTS[wx + 1]
      const x2 = WEIGHTS[wx + 2]
      const x3 = WEIGHTS[wx + 3]
      let R = 0
      let G = 0
      let B = 0
      for (let j = 0; j < 4; j++) {
        const v = WEIGHTS[wy + j]
        const p0 = row[j] + col[0]
        const p1 = row[j] + col[1]
        const p2 = row[j] + col[2]
        const p3 = row[j] + col[3]
        R += v * (x0 * data[p0] + x1 * data[p1] + x2 * data[p2] + x3 * data[p3])
        G += v * (x0 * data[p0 + 1] + x1 * data[p1 + 1] + x2 * data[p2 + 1] + x3 * data[p3 + 1])
        B += v * (x0 * data[p0 + 2] + x1 * data[p1 + 2] + x2 * data[p2 + 2] + x3 * data[p3 + 2])
      }
      out[o] = R
      out[o + 1] = G
      out[o + 2] = B
      out[o + 3] = 255
    }
  }
  return { data: out, width: w, height: h }
}
