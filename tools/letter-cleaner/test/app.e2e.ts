import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { expect, test, type Download, type Page } from "@playwright/test"
import { PDFDocument } from "pdf-lib"

const fixture = (name: string) => fileURLToPath(new URL(`.golden/${name}`, import.meta.url))
const pages = (page: Page) => page.getByRole("button", { name: /^Page \d+$/ })

/** Opens the tool and records anything it asks the network for from then on. */
async function start(page: Page) {
  const problems: string[] = []
  page.on("pageerror", (e) => problems.push(String(e)))
  await page.goto("./", { waitUntil: "networkidle" })
  // Only the worker can turn a file down, so once it has, everything has loaded.
  const junk = { name: "junk.txt", mimeType: "text/plain", buffer: Buffer.from("nope") }
  await page.setInputFiles("#files", junk)
  await expect(page.getByText(/junk\.txt: couldn't open/)).toBeVisible()
  const requests: string[] = []
  page.context().on("request", (r) => {
    // Firefox fetches the tab icon whenever it likes.
    if (!/^(blob|data):|\/static\/icon\.png$/.test(r.url())) requests.push(r.url())
  })
  return { problems, requests }
}

async function add(page: Page, ...names: string[]) {
  const before = await pages(page).count()
  await page.setInputFiles("#files", names.map(fixture))
  await expect(pages(page)).toHaveCount(before + names.length)
  await expect(page.locator("#status")).toBeEmpty()
}

/** Average colour of the middle of the preview, to tell when it changes. */
const previewColour = (page: Page) =>
  page.locator("#preview").evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height)
    const sum = [0, 0, 0]
    for (let i = 0; i < data.length; i += 4) for (let j = 0; j < 3; j++) sum[j] += data[i + j]
    return sum.map((s) => Math.round((s * 40) / data.length) / 10).join()
  })

async function pdfPages(download: Download) {
  const doc = await PDFDocument.load(await readFile(await download.path()))
  return doc.getPages().map((p) => p.getSize())
}

test("adds, edits and exports letters without touching the network", async ({ page }) => {
  test.setTimeout(90_000) // nine full-size pages, on slow CI machines
  const { problems, requests } = await start(page)
  await add(page, "ruled.jpg", "shadow.jpg")

  // Clean print is the default, and every other look changes the preview.
  await expect(page.getByRole("radio", { name: "Clean print" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Exact ink" })).toBeHidden()
  await page.getByText("More options").click()
  const seen = new Set([await previewColour(page)])
  for (const [i, look] of ["Natural", "Exact ink", "Original colour"].entries()) {
    await page.getByRole("radio", { name: new RegExp(`^${look}`) }).check()
    await expect
      .poll(async () => seen.add(await previewColour(page)).size, { timeout: 20_000 })
      .toBe(i + 2)
  }
  await page.getByRole("checkbox", { name: /fringing/ }).check()

  await page.getByRole("button", { name: "Duplicate page" }).click()
  await expect(pages(page)).toHaveCount(3)
  await page.getByRole("button", { name: "Rotate" }).click()

  for (const [size, width, height] of [
    ["A5", 419.53, 595.28],
    ["A4", 595.28, 841.89],
  ] as const) {
    await page.getByRole("radio", { name: size }).check()
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Download PDF" }).click()
    const sizes = await pdfPages(await download)
    expect(sizes).toHaveLength(3)
    for (const s of sizes) {
      expect(Math.abs(s.width - width)).toBeLessThan(1)
      expect(Math.abs(s.height - height)).toBeLessThan(1)
    }
  }

  await page.getByRole("button", { name: "Download JPEGs" }).click()
  await expect(page.getByRole("link", { name: /letter-\d\.jpg/ })).toHaveCount(3, {
    timeout: 20_000,
  })

  expect(requests).toEqual([])
  expect(problems).toEqual([])
})

test("reorders and removes pages", async ({ page }) => {
  await start(page)
  await add(page, "ruled.jpg", "shadow.jpg")
  await expect(pages(page).first()).toHaveAttribute("aria-current", "true")
  await page.getByRole("button", { name: "Move page 1 later" }).click()
  await expect(pages(page).last()).toHaveAttribute("aria-current", "true")
  await expect(page.getByRole("button", { name: "Move page 2 earlier" })).toBeFocused()
  await page.getByRole("button", { name: "Remove page 2" }).click()
  await expect(pages(page)).toHaveCount(1)
  await page.getByRole("button", { name: "Remove page 1" }).click()
  await expect(page.locator("#work")).toBeHidden()
})

test("moves corners by keyboard and by dragging", async ({ page }) => {
  await start(page)
  await add(page, "ruled.jpg")
  const corner = page.getByRole("button", { name: "Top left corner" })
  const lens = page.locator(".lens")
  // Measured against the photo, since focusing can scroll the page.
  const at = async () => {
    const [box, stage] = [await corner.boundingBox(), await page.locator(".stage").boundingBox()]
    return { x: box!.x - stage!.x, y: box!.y - stage!.y }
  }

  const first = await at()
  await corner.focus()
  await corner.press("Shift+ArrowRight")
  await corner.press("ArrowDown")
  const second = await at()
  expect(second.x - first.x).toBeCloseTo(10, 0)
  expect(second.y - first.y).toBeCloseTo(1, 0)

  await corner.scrollIntoViewIfNeeded()
  const from = await at()
  const box = (await corner.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(lens).toBeVisible()
  await page.mouse.move(x + 30, y + 20, { steps: 4 })
  await page.mouse.up()
  await expect(lens).toBeHidden()
  const to = await at()
  expect(to.x - from.x).toBeCloseTo(30, 0)
  expect(to.y - from.y).toBeCloseTo(20, 0)
})

test("holding compare shows the original", async ({ page }) => {
  await start(page)
  await add(page, "ruled.jpg")
  await expect.poll(() => previewColour(page)).not.toBe("0,0,0")
  const cleaned = await previewColour(page)
  const compare = page.getByRole("button", { name: "Hold to see the original" })
  await compare.focus()
  await page.keyboard.down("Space")
  expect(await previewColour(page)).not.toBe(cleaned)
  await page.keyboard.up("Space")
  expect(await previewColour(page)).toBe(cleaned)
})

test("turns sideways phone photos upright", async ({ page }) => {
  await start(page)
  await add(page, "rotated.jpg")
  const box = (await page.locator(".stage").boundingBox())!
  expect(box.height / box.width).toBeCloseTo(4 / 3, 1)
})

test("warns when the print will be soft", async ({ page }) => {
  await start(page)
  await add(page, "ruled.jpg")
  const warning = page.getByText("This may print slightly soft.")
  await expect(warning).toBeHidden() // 1128 px across A5 is about 206 dpi
  await page.getByRole("radio", { name: "A4" }).check()
  await expect(warning).toBeVisible()
})

test("explains files it can't open", async ({ page }) => {
  await start(page)
  await page.setInputFiles("#files", [
    { name: "holiday.HEIC", mimeType: "image/heic", buffer: Buffer.from("nope") },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("nope") },
  ])
  await expect(page.getByText(/holiday\.HEIC: this browser can't open HEIC/)).toBeVisible()
  await expect(page.getByText(/notes\.txt: couldn't open/)).toBeVisible()
  await expect(page.locator("#work")).toBeHidden()
})

test("fits the screen", async ({ page }) => {
  await start(page)
  await add(page, "ruled.jpg", "shadow.jpg", "edges.jpg", "rotated.jpg")
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
})

test("handles a 12 megapixel photo quickly", async ({ page }) => {
  await start(page)
  await add(page, "12mp.jpg")
  const blank = await previewColour(page)
  const previewTime = Date.now()
  await page.getByRole("radio", { name: /^Natural/ }).check()
  await expect.poll(() => previewColour(page), { intervals: [50] }).not.toBe(blank)
  const previewed = Date.now() - previewTime

  await page.getByRole("radio", { name: "A4" }).check()
  const exportTime = Date.now()
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download PDF" }).click()
  await download
  const exported = Date.now() - exportTime
  console.log(`preview ${previewed} ms, A4 export ${exported} ms`)
  expect(previewed).toBeLessThan(1000)
  expect(exported).toBeLessThan(5000)
})
