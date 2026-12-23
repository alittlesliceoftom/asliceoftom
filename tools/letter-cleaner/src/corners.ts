import { isValidQuad, type Point, type Quad } from "./pipeline/geometry"

export interface EditorPage {
  url: string
  width: number
  height: number
  quad: Quad
  /** Clockwise quarter turns. */
  turns: number
}

const NAMES = ["Top left", "Top right", "Bottom right", "Bottom left"]
const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
const ZOOM = 3
const MIN_AREA = 0.005

// Corners are stored against the photo as taken. These convert to and from the turned view.
function toView([x, y]: Point, turns: number): Point {
  for (let i = 0; i < turns; i++) [x, y] = [1 - y, x]
  return [x, y]
}
const toPhoto = (p: Point, turns: number) => toView(p, (4 - turns) % 4)

/** Turn the photo a quarter clockwise. What was bottom left becomes top left. */
export function rotate(page: EditorPage) {
  const [tl, tr, br, bl] = page.quad
  page.quad = [bl, tl, tr, br]
  page.turns = (page.turns + 1) % 4
}

/** The photo with four corners that can be dragged or moved with the arrow keys. */
export function cornerEditor(root: HTMLElement, onChange: () => void) {
  const stage = document.createElement("div")
  stage.className = "stage"
  const photo = photoView()
  const outline = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  outline.setAttribute("viewBox", "0 0 1 1")
  outline.setAttribute("preserveAspectRatio", "none")
  outline.setAttribute("aria-hidden", "true")
  const shade = document.createElementNS(outline.namespaceURI, "path")
  shade.setAttribute("class", "shade")
  const line = document.createElementNS(outline.namespaceURI, "path")
  line.setAttribute("class", "line")
  outline.append(shade, line)

  const lens = document.createElement("div")
  lens.className = "lens"
  lens.hidden = true
  const zoomed = document.createElement("div")
  zoomed.className = "zoomed"
  const zoomedPhoto = photoView()
  zoomed.append(zoomedPhoto)
  lens.append(zoomed)

  const handles = NAMES.map((name, i) => {
    const handle = document.createElement("button")
    handle.type = "button"
    handle.className = "handle"
    handle.setAttribute("aria-label", `${name} corner. Move with the arrow keys.`)
    let grab: Point | null = null

    handle.addEventListener("pointerdown", (e) => {
      const box = handle.getBoundingClientRect()
      grab = [e.clientX - box.x - box.width / 2, e.clientY - box.y - box.height / 2]
      handle.setPointerCapture(e.pointerId)
      showLens(i)
    })
    handle.addEventListener("pointermove", (e) => {
      if (!grab) return
      const box = stage.getBoundingClientRect()
      move(i, [
        (e.clientX - grab[0] - box.x) / box.width,
        (e.clientY - grab[1] - box.y) / box.height,
      ])
    })
    const release = () => {
      grab = null
      lens.hidden = true
    }
    handle.addEventListener("pointerup", release)
    handle.addEventListener("pointercancel", release)
    // Safari blurs a focused button when it is pressed, so a drag must outlive this.
    handle.addEventListener("blur", () => {
      if (!grab) lens.hidden = true
    })
    handle.addEventListener("keydown", (e) => {
      const arrow = ARROWS[e.key]
      if (!arrow || !page) return
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      const [x, y] = toView(page.quad[i], page.turns)
      move(i, [
        x + (arrow[0] * step) / stage.clientWidth,
        y + (arrow[1] * step) / stage.clientHeight,
      ])
      showLens(i)
    })
    return handle
  })

  stage.append(photo, outline, ...handles, lens)
  root.append(stage)
  let page: EditorPage | null = null

  function move(i: number, [x, y]: Point) {
    if (!page) return
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    const quad = page.quad.slice() as Quad
    quad[i] = toPhoto([clamp(x), clamp(y)], page.turns)
    if (!isValidQuad(quad, MIN_AREA)) return
    page.quad = quad
    drawCorners()
    if (!lens.hidden) showLens(i)
    onChange()
  }

  function drawCorners() {
    if (!page) return
    const corners = page.quad.map((p) => toView(p, page!.turns))
    corners.forEach(([x, y], i) => {
      handles[i].style.left = `${x * 100}%`
      handles[i].style.top = `${y * 100}%`
    })
    const d = `M${corners.map((p) => p.join(" ")).join("L")}Z`
    shade.setAttribute("d", `M0 0H1V1H0Z${d}`)
    line.setAttribute("d", d)
  }

  function showLens(i: number) {
    if (!page) return
    const [x, y] = toView(page.quad[i], page.turns)
    lens.hidden = false
    // Sit in the opposite top corner, out from under the finger.
    lens.classList.toggle("right", x < 0.5)
    const w = stage.clientWidth * ZOOM
    const h = stage.clientHeight * ZOOM
    zoomed.style.width = `${w}px`
    zoomed.style.height = `${h}px`
    zoomed.style.left = `${lens.clientWidth / 2 - x * w}px`
    zoomed.style.top = `${lens.clientHeight / 2 - y * h}px`
  }

  return {
    show(next: EditorPage) {
      page = next
      const sideways = page.turns % 2 === 1
      const aspect = sideways ? page.height / page.width : page.width / page.height
      stage.style.aspectRatio = String(aspect)
      stage.style.width = `min(100%, ${70 * aspect}vh)`
      for (const img of [photo, zoomedPhoto]) {
        if (img.src !== page.url) img.src = page.url
        img.style.width = sideways ? `${(100 * page.width) / page.height}%` : "100%"
        img.style.transform = `translate(-50%, -50%) rotate(${page.turns * 90}deg)`
      }
      drawCorners()
    },
  }
}

function photoView() {
  const img = document.createElement("img")
  img.className = "photo"
  img.alt = ""
  img.draggable = false
  return img
}
