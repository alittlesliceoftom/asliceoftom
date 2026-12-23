import type { Requests } from "./worker"

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
const waiting = new Map<
  number,
  { resolve: (output: never) => void; reject: (error: Error) => void }
>()
let lastId = 0

worker.onmessage = ({ data: { id, output, error } }) => {
  const request = waiting.get(id)
  waiting.delete(id)
  if (error) request?.reject(new Error(error))
  else request?.resolve(output as never)
}
worker.onerror = (event) => {
  for (const request of waiting.values()) request.reject(new Error(event.message))
  waiting.clear()
}

/** Ask the worker to do something and wait for the answer. */
export function ask<K extends keyof Requests>(
  kind: K,
  input: Requests[K]["in"],
): Promise<Requests[K]["out"]> {
  return new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject })
    worker.postMessage({ id: lastId, kind, input })
  })
}
