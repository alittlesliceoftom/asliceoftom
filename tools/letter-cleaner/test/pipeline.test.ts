import { describe, expect, it } from "vitest"
import { isValidQuad, layout, printDpi, type Quad } from "../src/pipeline/geometry"
import { process, type Look } from "../src/pipeline/process"
import { warp } from "../src/pipeline/warp"
import { cases, photo } from "./fixtures"

const LOOKS: Look[] = ["clean", "natural", "ink", "original"]
const fixture = (name: string) => cases.find((c) => c.name === name)!
const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]

describe("never clips writing", () => {
  const c = fixture("edges")
  it.each(LOOKS)("keeps strokes 5 px inside the crop: %s", (look) => {
    const { page } = process(photo(c), c.quad, { look, size: "A5", defringe: false })
    const { x, y, w, h } = layout(c.quad, "A5")
    const px = w / 1000 // output pixels per source pixel
    const green = (col: number, row: number) =>
      page.data[(Math.round(row) * page.width + Math.round(col)) * 4 + 1]
    const inset = 7 * px // centre of the 4 px stroke that starts 5 px in
    for (let t = 0.05; t < 1; t += 0.05) {
      expect(green(x + inset, y + t * h)).toBeLessThan(100)
      expect(green(x + w - 1 - inset, y + t * h)).toBeLessThan(100)
      expect(green(x + t * w, y + inset)).toBeLessThan(100)
      expect(green(x + t * w, y + h - 1 - inset)).toBeLessThan(100)
    }
  })
})

describe("exact ink", () => {
  it.each(["ruled", "shadow"])("keeps the source ink colour: %s", (name) => {
    const c = fixture(name)
    const src = photo(c)
    const { page } = process(src, c.quad, { look: "ink", size: "A5", defringe: false })
    const { x, y, w, h } = layout(c.quad, "A5")
    const flat = warp(src, c.quad, w, h)
    const before: number[][] = [[], [], []]
    const after: number[][] = [[], [], []]
    for (let i = 0; i < w * h; i++) {
      const p = flat.data.subarray(i * 4, i * 4 + 3)
      if (p[0] + p[1] + p[2] > 3 * 90) continue
      const o = ((Math.floor(i / w) + y) * page.width + (i % w) + x) * 4
      for (let ch = 0; ch < 3; ch++) {
        before[ch].push(p[ch])
        after[ch].push(page.data[o + ch])
      }
    }
    expect(before[0].length).toBeGreaterThan(1000)
    for (let ch = 0; ch < 3; ch++) {
      expect(Math.abs(median(before[ch]) - median(after[ch]))).toBeLessThanOrEqual(2)
    }
  })
})

describe("clean print", () => {
  const c = fixture("ruled")
  const { page } = process(photo(c), c.quad, { look: "clean", size: "A5", defringe: false })
  const { x, y, w, h } = layout(c.quad, "A5")
  const at = (col: number, row: number) => {
    const o = ((Math.round(row) + y) * page.width + Math.round(col) + x) * 4
    return [...page.data.subarray(o, o + 3)]
  }
  /** Darkest pixel in a short vertical strip through sheet row `v` (of 1450). */
  const darkest = (u: number, v: number) => {
    const col = (u / 1050) * w
    const strip = Array.from({ length: 21 }, (_, i) => at(col, (v / 1450) * h - 10 + i))
    return strip.reduce((a, b) => (a[0] + a[1] + a[2] <= b[0] + b[1] + b[2] ? a : b))
  }

  it("leaves bare paper pure white", () => {
    let bare = 0
    let white = 0
    // The left margin strip between ruled lines, where nothing is drawn.
    for (let v = 150; v < 1380; v += 60) {
      for (let u = 20; u < 95; u += 5) {
        bare++
        if (at((u / 1050) * w, (v / 1450) * h).every((n) => n === 255)) white++
      }
    }
    expect(white / bare).toBeGreaterThan(0.98)
  })
  it("keeps ruled lines, the red margin and the ink colour", () => {
    const [r, , b] = darkest(50, 600)
    expect(b).toBeGreaterThan(r + 20) // pale blue rule, still there and still blue
    const margin = Array.from({ length: 21 }, (_, i) =>
      at((110 / 1050) * w - 10 + i, (570 / 1450) * h),
    )
    expect(margin.some(([r, g]) => r > g + 80)).toBe(true)
  })
})

describe("faint pencil on coloured paper", () => {
  const c = fixture("faint")
  // 0.34 is roughly the size of the on-screen preview.
  it.each([1, 0.34])("keeps every line readable, grey, and on white: scale %s", (scale) => {
    const { page } = process(photo(c), c.quad, {
      look: "clean",
      size: "A5",
      defringe: false,
      scale,
    })
    const { x, y, w, h } = layout(c.quad, "A5", scale)
    const at = (u: number, v: number) => {
      const o =
        ((Math.round((v / 1050) * h) + y) * page.width + Math.round((u / 1050) * w) + x) * 4
      return [...page.data.subarray(o, o + 3)]
    }
    for (let line = 0; line < 12; line++) {
      // The darkest pixel in each column that crosses the writing.
      const strokes: number[][] = []
      for (let u = 150; u < 900; u += 10) {
        const column = Array.from({ length: 45 }, (_, i) => at(u, 110 + 75 * line - 22 + i))
        strokes.push(column.reduce((a, b) => (a[1] <= b[1] ? a : b)))
      }
      expect(median(strokes.map((p) => p[1]))).toBeLessThan(200)
      expect(median(strokes.map((p) => Math.max(...p) - Math.min(...p)))).toBeLessThan(12)
    }
    const bare = Array.from({ length: 900 }, (_, i) => at(75 + i, 72))
    expect(bare.filter((p) => p.every((n) => n === 255)).length / bare.length).toBeGreaterThan(0.98)
  })
})

describe("original colour", () => {
  it("shows no seam between bare paper and the margin", () => {
    const c = fixture("shadow")
    // Crop just inside the sheet, so the edge is paper and not desk.
    const [tl, tr, br, bl] = c.quad
    const quad: Quad = [
      [tl[0] + 9, tl[1] + 9],
      [tr[0] - 9, tr[1] + 9],
      [br[0] - 9, br[1] - 9],
      [bl[0] + 9, bl[1] - 9],
    ]
    const { page } = process(photo(c), quad, { look: "original", size: "A5", defringe: false })
    const { x, y, h } = layout(quad, "A5")
    const at = (col: number, row: number) => page.data[(row * page.width + col) * 4 + 1]
    const steps: number[] = []
    for (let row = y + 20; row < y + h - 20; row++)
      steps.push(Math.abs(at(x, row) - at(x - 1, row)))
    expect(median(steps)).toBeLessThanOrEqual(1)
  })
})

describe("geometry", () => {
  const square: Quad = [
    [0, 0],
    [1000, 0],
    [1000, 1414],
    [0, 1414],
  ]
  it("reports print resolution", () => {
    expect(printDpi(square, "A5")).toBeCloseTo(300 * (1000 / layout(square, "A5").w), 5)
    expect(printDpi(square, "A4")).toBeLessThan(150)
  })
  it("rejects crossed and tiny crops", () => {
    expect(isValidQuad(square, 1)).toBe(true)
    expect(isValidQuad([square[1], square[0], square[2], square[3]], 1)).toBe(false)
    expect(isValidQuad(square, 1e9)).toBe(false)
  })
})
