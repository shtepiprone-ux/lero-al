// @ts-check
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { PDFiumLibrary } from '@hyzyla/pdfium'

/**
 * The first page of a PDF of a chat drawn as pixels (Task 1245 R1-12) by PDFium in a throwaway Worker, one per file: the library parses bytes a person sent, so what it takes is bounded.
 * Its memory may grow to `MAX_MEMORY` (a Worker's `resourceLimits` count no `ArrayBuffer`, and the memory of a WebAssembly module is one), the caller ends the Worker after its time limit,
 * and the picture is at most `WIDTH` x `MAX_HEIGHT` whatever size the page claims.
 *
 * JavaScript, not TypeScript: Node loads this file as it is, with no build step and no path alias. `next.config.ts` traces it and its library into the upload route.
 */

export const MAX_MEMORY = 256 * 1024 * 1024
const WIDTH = 320
/** a very tall page is drawn narrower rather than taller */
const MAX_HEIGHT = 1280
const WASM_PAGE = 65_536

/** @typedef {{ width: number, height: number, pixels: Uint8Array<ArrayBuffer> }} Drawn pixels as RGBA, 4 bytes each */

/** PDFium `chromium/8230` (vendor/pdfium-8230/README.md): newer than the build inside `@hyzyla/pdfium`, which is only its wrapper here */
// joined as a path, not as `new URL(…, import.meta.url)`: a bundler reads that form as an import of the folder and fails to build
const ENGINE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'vendor', 'pdfium-8230')

/**
 * Starts the engine's own loader for the wrapper. The loader is no module: it reads `Module`, `require` and `__dirname` around it, so it is compiled with those three names.
 * @param {Record<string, unknown>} options
 * @returns {Promise<any>}
 */
function loadEngine(options) {
  const loader = path.join(ENGINE_DIR, 'pdfium.js')
  const run = vm.compileFunction(readFileSync(loader, 'utf8'), ['Module', 'require', '__dirname'], { filename: loader })
  return new Promise((resolve, reject) => {
    // what the engine prints about a file is dropped
    const Module = /** @type {any} */ ({ ...options, print: () => {}, printErr: () => {}, onAbort: reject })
    Module.onRuntimeInitialized = () => {
      // the two functions the wrapper takes from the exports of the build inside it
      Module.wasmExports = { malloc: Module._malloc, free: Module._free }
      resolve(Module)
    }
    run(Module, createRequire(loader), ENGINE_DIR)
  })
}

/** refuses any growth of a WebAssembly memory past `limit` bytes in this thread */
export function limitMemory(limit = MAX_MEMORY) {
  const grow = WebAssembly.Memory.prototype.grow
  /**
   * @this {WebAssembly.Memory}
   * @param {number} pages
   */
  WebAssembly.Memory.prototype.grow = function (pages) {
    if (this.buffer.byteLength + pages * WASM_PAGE > limit) throw new RangeError('memory limit')
    return grow.call(this, pages)
  }
}

/**
 * The first page, or null when there is none to draw. A file PDFium cannot open throws.
 * @param {Uint8Array} bytes
 * @returns {Promise<Drawn | null>}
 */
export async function drawFirstPage(bytes) {
  const library = await PDFiumLibrary.initBase({ vendor: loadEngine, wasmBinary: readFileSync(path.join(ENGINE_DIR, 'pdfium.wasm')) })
  const page = (await library.loadDocument(bytes)).getPage(0)
  const size = page.getOriginalSize()
  const pageWidth = Math.floor(size.originalWidth)
  const pageHeight = Math.floor(size.originalHeight)
  if (!(pageWidth >= 1 && pageHeight >= 1)) return null
  const scale = Math.min(WIDTH / pageWidth, MAX_HEIGHT / pageHeight)
  if (Math.floor(pageWidth * scale) < 1 || Math.floor(pageHeight * scale) < 1) return null
  const { width, height, data } = await page.render({ scale })
  return { width, height, pixels: new Uint8Array(data) }
}

// as a Worker: one file, one answer, the pixels moved rather than copied. Nothing is destroyed: the memory ends with the Worker.
if (!isMainThread && parentPort) {
  limitMemory()
  const drawn = await drawFirstPage(workerData.bytes).catch(() => null)
  parentPort.postMessage(drawn, drawn ? [drawn.pixels.buffer] : [])
}
