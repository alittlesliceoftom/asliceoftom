import { PDFDocument } from "pdf-lib"
import type { Size } from "./pipeline/geometry"

/** Page sizes in points. */
const POINTS: Record<Size, [number, number]> = { A5: [419.53, 595.28], A4: [595.28, 841.89] }

export async function startPdf(size: Size) {
  const doc = await PDFDocument.create()
  doc.setTitle("Letters")
  return {
    async add(jpeg: Blob) {
      const [width, height] = POINTS[size]
      const image = await doc.embedJpg(await jpeg.arrayBuffer())
      doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height })
    },
    finish: async () => new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" }),
  }
}
