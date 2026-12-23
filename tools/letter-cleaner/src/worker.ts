import type { Quad } from "./pipeline/geometry"
import { process, unprocessed, type Options } from "./pipeline/process"
import type { Image } from "./pipeline/warp"

/** Corners are fractions of the photo, so they fit it at any resolution. */
export interface Job extends Options {
  photo: Blob
  quad: Quad
}

export interface Requests {
  open: { in: { photo: Blob }; out: { photo: Blob; width: number; height: number } }
  preview: { in: Job; out: { page: ImageBitmap; before: ImageBitmap } }
  export: { in: Job; out: Blob }
}

const EDITOR_SIDE = 1600
// iOS refuses canvases above 16.7 megapixels.
const MAX_PIXELS = 16_000_000

const handlers: {
  [K in keyof Requests]: (input: Requests[K]["in"]) => Promise<Requests[K]["out"]>
} = {
  /** Read a photo once and keep a small copy to edit and preview with. */
  async open({ photo }) {
    const bitmap = await decode(photo)
    const { width, height } = bitmap
    const canvas = draw(bitmap, Math.min(1, EDITOR_SIDE / Math.max(width, height)))
    return { photo: await encode(canvas), width, height }
  },

  async preview(job) {
    const photo = await pixels(job.photo)
    const quad = toPixels(job.quad, photo)
    const { page, flat } = process(photo, quad, job)
    const before = unprocessed(flat, quad, job.size, job.scale ?? 1)
    return {
      page: await createImageBitmap(toImageData(page)),
      before: await createImageBitmap(toImageData(before)),
    }
  },

  async export(job) {
    const photo = await pixels(job.photo)
    const { page } = process(photo, toPixels(job.quad, photo), job)
    const canvas = new OffscreenCanvas(page.width, page.height)
    canvas.getContext("2d")!.putImageData(toImageData(page), 0, 0)
    return encode(canvas)
  },
}

const decode = (photo: Blob) => createImageBitmap(photo, { imageOrientation: "from-image" })
const toImageData = (img: Image) => new ImageData(img.data, img.width, img.height)
const toPixels = (quad: Quad, { width, height }: Image) =>
  quad.map(([x, y]) => [x * width, y * height]) as Quad

/** Draw onto a canvas and free the bitmap straight away. */
function draw(bitmap: ImageBitmap, scale: number) {
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  ctx.fillStyle = "white" // behind transparent PNGs
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return canvas
}

async function pixels(photo: Blob): Promise<Image> {
  const bitmap = await decode(photo)
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)))
  const canvas = draw(bitmap, scale)
  const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height)
  free(canvas)
  return image as Image
}

async function encode(canvas: OffscreenCanvas) {
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 })
  free(canvas)
  return blob
}

/** Safari holds on to canvas memory until the canvas is empty. */
function free(canvas: OffscreenCanvas) {
  canvas.width = canvas.height = 0
}

// One job at a time, so only one full-size photo is ever in memory.
let queue = Promise.resolve()
self.onmessage = ({ data: { id, kind, input } }) => {
  queue = queue.then(async () => {
    try {
      const output = await handlers[kind as keyof Requests](input)
      const transfer = kind === "preview" ? Object.values(output) : []
      self.postMessage({ id, output }, { transfer: transfer as Transferable[] })
    } catch (error) {
      self.postMessage({ id, error: String(error) })
    }
  })
}
