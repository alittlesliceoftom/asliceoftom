import { expect, it } from "vitest"
import { process } from "../src/pipeline/process"
import { cases, difference, photo } from "./fixtures"

it.each(cases.filter((c) => c.name === "faint"))("matches reference.py: $file", (c) => {
  const { page } = process(photo(c), c.quad, c)
  expect(Math.max(...difference(page, c.file))).toBeLessThan(0.5)
})
