import "./style.css"
import { ask } from "./client"
import { cornerEditor, rotate, type EditorPage } from "./corners"
import { startPdf } from "./pdf"
import { printDpi, SIZES, type Quad, type Size } from "./pipeline/geometry"
import type { Look } from "./pipeline/process"

interface Page extends EditorPage {
  /** The original file, only read in full on export. */
  file: File
  /** A small copy for editing and previews. */
  photo: Blob
  defringe: boolean
  thumb: HTMLCanvasElement
}

const PREVIEW_SIDE = 1200
const START_INSET = 0.03
const MIN_DPI = 150

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = $<HTMLInputElement>("files")
const preview = $<HTMLCanvasElement>("preview")
const defringe = $<HTMLInputElement>("defringe")
const compare = $("compare")
const looks = [...document.querySelectorAll<HTMLInputElement>("input[name=look]")]
const sizes = [...document.querySelectorAll<HTMLInputElement>("input[name=size]")]
const exporters = [$<HTMLButtonElement>("export-pdf"), $<HTMLButtonElement>("export-jpeg")]

let pages: Page[] = []
let current: Page | null = null
let downloads: string[] = []
const look = () => looks.find((l) => l.checked)!.value as Look
const size = () => sizes.find((s) => s.checked)!.value as Size

// The site remembers its theme here. Otherwise the stylesheet follows the system.
try {
  const theme = localStorage.getItem("theme")
  if (theme) document.documentElement.dataset.theme = theme
} catch {
  // Storage can be blocked. The system theme is fine.
}

// --- Adding photos ---

async function addFiles(files: File[]) {
  for (const [i, file] of files.entries()) {
    say(`Opening photo ${i + 1} of ${files.length}`)
    try {
      const { photo, width, height } = await ask("open", { photo: file })
      const a = START_INSET
      const page: Page = {
        file,
        photo,
        width,
        height,
        url: URL.createObjectURL(photo),
        quad: [
          [a, a],
          [1 - a, a],
          [1 - a, 1 - a],
          [a, 1 - a],
        ],
        turns: 0,
        defringe: false,
        thumb: document.createElement("canvas"),
      }
      pages.push(page)
      if (!current) select(page)
      else {
        showPages()
        await renderPreview(page)
      }
    } catch {
      problem(file)
    }
  }
  say("")
}

function problem(file: File) {
  const item = document.createElement("li")
  item.textContent = /\.hei[cf]$/i.test(file.name)
    ? `${file.name}: this browser can't open HEIC photos. Try Safari, or save the photo as a JPEG first.`
    : `${file.name}: couldn't open this file. Use a JPEG, PNG or WebP photo.`
  $("problems").append(item)
}

function receive(files: Iterable<File> | null | undefined) {
  const list = [...(files ?? [])]
  if (!list.length) return
  $("problems").replaceChildren()
  void addFiles(list)
}

input.addEventListener("change", () => {
  receive(input.files)
  input.value = ""
})
document.addEventListener("paste", (e) => receive(e.clipboardData?.files))
document.addEventListener("dragover", (e) => {
  e.preventDefault()
  $("drop").classList.add("over")
})
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) $("drop").classList.remove("over")
})
document.addEventListener("drop", (e) => {
  e.preventDefault()
  $("drop").classList.remove("over")
  receive(e.dataTransfer?.files)
})

// --- Pages ---

function select(page: Page | null) {
  current = page
  $("work").hidden = !page
  showPages()
  if (!page) return
  editor.show(page)
  defringe.checked = page.defringe
  refresh()
}

function showPages() {
  const list = $("pages")
  list.replaceChildren(
    ...pages.map((page, i) => {
      const item = document.createElement("li")
      const pick = button(`Page ${i + 1}`, () => select(page))
      pick.className = "pick"
      if (page === current) pick.setAttribute("aria-current", "true")
      pick.prepend(page.thumb)
      const earlier = button("←", () => shift(i, -1), `Move page ${i + 1} earlier`)
      earlier.disabled = i === 0
      const later = button("→", () => shift(i, 1), `Move page ${i + 1} later`)
      later.disabled = i === pages.length - 1
      const remove = button("×", () => removePage(page), `Remove page ${i + 1}`)
      const actions = document.createElement("div")
      actions.append(earlier, later, remove)
      item.append(pick, actions)
      return item
    }),
  )
}

function button(text: string, onClick: () => void, label?: string) {
  const el = document.createElement("button")
  el.type = "button"
  el.append(text)
  if (label) el.setAttribute("aria-label", label)
  el.addEventListener("click", onClick)
  return el
}

function shift(from: number, by: number) {
  const [page] = pages.splice(from, 1)
  pages.splice(from + by, 0, page)
  showPages()
  // Keep focus on the page that moved, so it can be moved again.
  const buttons = $("pages").children[from + by].querySelectorAll<HTMLButtonElement>("div button")
  const same = buttons[by < 0 ? 0 : 1]
  ;(same.disabled ? buttons[by < 0 ? 1 : 0] : same).focus()
}

function removePage(page: Page) {
  const i = pages.indexOf(page)
  pages.splice(i, 1)
  if (!pages.some((p) => p.url === page.url)) URL.revokeObjectURL(page.url)
  if (page === current) select(pages[Math.min(i, pages.length - 1)] ?? null)
  else showPages()
  const picks = document.querySelectorAll<HTMLButtonElement>(".pick")
  ;(picks[Math.min(i, picks.length - 1)] ?? input).focus()
}

$("duplicate").addEventListener("click", () => {
  if (!current) return
  const copy: Page = {
    ...current,
    quad: current.quad.map((p) => [...p]) as Quad,
    thumb: document.createElement("canvas"),
  }
  pages.splice(pages.indexOf(current) + 1, 0, copy)
  select(copy)
})

$("rotate").addEventListener("click", () => {
  if (!current) return
  rotate(current)
  editor.show(current)
  refresh()
})

// --- Look and preview ---

const editor = cornerEditor($("editor"), refresh)

for (const l of looks) {
  l.addEventListener("change", async () => {
    await refresh()
    for (const page of pages.filter((p) => p !== current)) await renderPreview(page)
  })
}
defringe.addEventListener("change", () => {
  if (current) current.defringe = defringe.checked
  refresh()
})
for (const s of sizes) s.addEventListener("change", refresh)

let shown: { page: ImageBitmap; before: ImageBitmap } | null = null
let comparing = false
let busy = false
let stale = false

/** Redraw the current page. Changes that arrive meanwhile collapse into one more pass. */
async function refresh() {
  checkResolution()
  stale = true
  if (busy) return
  busy = true
  while (stale && current) {
    stale = false
    await renderPreview(current).catch(() => say("The preview failed. Try reloading the page."))
  }
  busy = false
}

async function renderPreview(page: Page) {
  const { photo, quad, defringe } = page
  const scale = PREVIEW_SIDE / SIZES[size()][1]
  const result = await ask("preview", {
    photo,
    quad,
    defringe,
    look: look(),
    size: size(),
    scale,
  })
  draw(page.thumb, result.page, 120)
  if (page !== current) {
    result.page.close()
    result.before.close()
    return
  }
  shown?.page.close()
  shown?.before.close()
  shown = result
  paint()
}

function paint() {
  if (shown) draw(preview, comparing ? shown.before : shown.page)
}

function draw(canvas: HTMLCanvasElement, bitmap: ImageBitmap, height = bitmap.height) {
  canvas.width = Math.round((bitmap.width * height) / bitmap.height)
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
}

function setComparing(on: boolean) {
  comparing = on
  compare.setAttribute("aria-pressed", String(on))
  paint()
}
for (const el of [compare, preview]) {
  el.addEventListener("pointerdown", () => setComparing(true))
  for (const end of ["pointerup", "pointercancel", "pointerleave"]) {
    el.addEventListener(end, () => setComparing(false))
  }
  el.addEventListener("contextmenu", (e) => e.preventDefault())
}
compare.addEventListener("keydown", (e) => {
  if (e.key === " " || e.key === "Enter") {
    e.preventDefault()
    if (!comparing) setComparing(true)
  }
})
compare.addEventListener("keyup", () => setComparing(false))
compare.addEventListener("blur", () => setComparing(false))

function checkResolution() {
  if (!current) return
  const { width, height } = current
  const quad = current.quad.map(([x, y]) => [x * width, y * height]) as Quad
  $("soft").hidden = printDpi(quad, size()) >= MIN_DPI
}

// --- Export ---

async function exportAll(kind: "pdf" | "jpeg") {
  for (const b of exporters) b.disabled = true
  for (const url of downloads) URL.revokeObjectURL(url)
  downloads = []
  $("saved").replaceChildren()
  const chosen = size()
  const todo = pages.map(({ file, quad, defringe }) => ({
    photo: file,
    quad,
    defringe,
    look: look(),
    size: chosen,
  }))
  try {
    const pdf = kind === "pdf" ? await startPdf(chosen) : null
    for (const [i, job] of todo.entries()) {
      say(`Making page ${i + 1} of ${todo.length}`)
      const jpeg = await ask("export", job)
      if (pdf) await pdf.add(jpeg)
      else save(jpeg, `letter-${i + 1}.jpg`)
    }
    if (pdf) save(await pdf.finish(), "letters.pdf")
    say("Done. If the download didn't start, use the link below.")
  } catch {
    say("The export failed. Your browser may be short of memory: close other tabs and try again.")
  }
  for (const b of exporters) b.disabled = false
}

function save(blob: Blob, name: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.textContent = name
  downloads.push(link.href)
  const item = document.createElement("li")
  item.append(link)
  $("saved").append(item)
  link.click()
}

exporters[0].addEventListener("click", () => exportAll("pdf"))
exporters[1].addEventListener("click", () => exportAll("jpeg"))

function say(message: string) {
  $("status").textContent = message
}
