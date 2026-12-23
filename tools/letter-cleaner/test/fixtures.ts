import { readFileSync } from "node:fs"
import type { Quad, Size } from "../src/pipeline/geometry"
import type { Look } from "../src/pipeline/process"
import type { Image } from "../src/pipeline/warp"

export interface Case {
  name: string
  width: number
  height: number
  quad: Quad
  look: Look
  size: Size
  defringe: boolean
  file: string
}

/** Raw output of reference/golden.py. Run `npm run fixtures` first. */
export const golden = (file: string) => readFileSync(new URL(`.golden/${file}`, import.meta.url))

export const cases: Case[] = JSON.parse(golden("manifest.json").toString()).map(
  ({ mode, ...rest }: { mode: Look }) => ({ ...rest, look: mode }),
)

export function photo({ name, width, height }: Case): Image {
  const rgb = golden(`${name}.rgb`)
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let i = 0, o = 0; i < rgb.length; i += 3, o += 4) {
    data[o] = rgb[i]
    data[o + 1] = rgb[i + 1]
    data[o + 2] = rgb[i + 2]
  }
  return { data, width, height }
}

/** Mean absolute difference from the reference output, per channel. */
export function difference(page: Image, file: string) {
  const expected = golden(file)
  if (page.data.length * 3 !== expected.length * 4) throw new Error("page size differs")
  const total = [0, 0, 0]
  for (let i = 0, o = 0; i < expected.length; i += 3, o += 4) {
    total[0] += Math.abs(expected[i] - page.data[o])
    total[1] += Math.abs(expected[i + 1] - page.data[o + 1])
    total[2] += Math.abs(expected[i + 2] - page.data[o + 2])
  }
  return total.map((t) => t / (expected.length / 3))
}
