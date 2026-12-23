import 'server-only'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import type { Drawn } from './pdfPreview.worker.mjs'

/** the heap of one Worker; the memory of the library is bounded inside it */
const WORKER_LIMITS = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 }
/** wall-clock limit of one Worker */
const WORKER_TIMEOUT_MS = 10_000
/** the message shows the top of the page in a 4:3 box, 320 px wide */
const PREVIEW_HEIGHT = 240
const QUALITY = 80

/** an object, so that a test can spy on the call */
export const previewRuntime = {
  /** One Worker per file, never reused, with none of this process's environment, and terminated in every case. Null when it draws nothing. `timeoutMs` is for tests. */
  runWorker(bytes: Uint8Array, { timeoutMs = WORKER_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<Drawn | null> {
    return new Promise<Drawn | null>((resolve) => {
      // not bundled: Node loads the file as it is, among the files `next.config.ts` traces into the upload route
      const worker = new Worker(/* webpackIgnore: true */ /* turbopackIgnore: true */ path.join(process.cwd(), 'src/modules/chats/lib/pdfPreview.worker.mjs'), {
        workerData: { bytes },
        env: {},
        resourceLimits: WORKER_LIMITS,
        // what the library prints about a file is read and dropped: the logs of the route carry outcome codes only
        stdout: true,
        stderr: true,
      })
      worker.stdout.resume()
      worker.stderr.resume()
      // the first end decides: the promise takes one value
      const end = (drawn: Drawn | null) => {
        clearTimeout(timer)
        void worker.terminate()
        resolve(drawn)
      }
      const timer = setTimeout(() => end(null), timeoutMs)
      worker.on('message', (drawn: Drawn | null) => end(drawn))
      worker.on('error', () => end(null))
      worker.on('exit', () => end(null))
      // Node throws from the constructor, with no event, when it cannot create the thread
    }).catch(() => null)
  },
}

/** The preview a chat shows for a PDF (Task 1245 R1-12): the top of its first page as WebP, or null when it cannot be drawn. Never a reason to refuse the file. */
export async function drawPdfPreview(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer> | null> {
  const drawn = await previewRuntime.runWorker(bytes)
  if (!drawn) return null
  const { width, height, pixels } = drawn
  try {
    const picture = sharp(pixels, { raw: { width, height, channels: 4 } }).extract({ left: 0, top: 0, width, height: Math.min(height, PREVIEW_HEIGHT) })
    return new Uint8Array(await picture.flatten({ background: '#ffffff' }).webp({ quality: QUALITY }).toBuffer()) // design-tokens-allow: #ffffff — the paper under a PDF page in an image the server draws, not a page style
  } catch {
    return null
  }
}
