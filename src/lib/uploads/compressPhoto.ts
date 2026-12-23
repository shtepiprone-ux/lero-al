import imageCompression from 'browser-image-compression'

/**
 * One photo made again in the browser, for the photos of a listing (`photoPipeline.ts`, Task 1038) and of a chat (`sendChatFile.ts`, Task 1245): at most `maxSide` px on the long side, quality
 * 0.85, in the asked type, with no metadata (`preserveExif: false`: the GPS position and the camera model of a phone photo stay in the file the person chose). `browser-image-compression` does the
 * work in a Web Worker, applies the camera's orientation itself, only ever scales a photo DOWN and always answers a photo drawn again, never the chosen file. A browser that cannot encode the asked
 * type answers another one: the caller reads `type` of the result.
 */

export type PhotoType = 'image/webp' | 'image/jpeg'

/** the long side and the size, in MB, of the large version of a photo */
export const FULL_MAX_SIDE = 1920
export const FULL_MAX_SIZE_MB = 0.5

/**
 * The Worker's script is the package's own file served by this site (`public/vendor/`, a byte copy of `node_modules/browser-image-compression/dist/browser-image-compression.js`, held by `photoPipeline.test.ts`):
 * without `libURL` the library loads it from cdn.jsdelivr.net at run time. The Worker is made from a blob, where `importScripts` refuses a site-relative path ("The URL ... is invalid") and the library then
 * compresses on the main thread without a word, so the address is absolute, built from the page's own origin when a photo is processed (no host is written in the code; owner decision O1038-6).
 */
const WORKER_SCRIPT_PATH = '/vendor/browser-image-compression-2.0.2.js'

export function compressPhoto(file: File, fileType: PhotoType, maxWidthOrHeight: number, maxSizeMB?: number): Promise<File> {
  const libURL = new URL(WORKER_SCRIPT_PATH, window.location.origin).href
  return imageCompression(file, { initialQuality: 0.85, useWebWorker: true, preserveExif: false, libURL, maxWidthOrHeight, maxSizeMB, fileType })
}
