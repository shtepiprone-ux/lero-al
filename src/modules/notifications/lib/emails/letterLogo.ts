/**
 * The logo of the letters (Task 1277): the image the admin saved for the whole site, in a form a mail program draws.
 * The address is judged at the read by its text alone: the brand's own (`isBrandImageUrl`), written the way a URL writes it (so it holds no quote mark, angle bracket
 * or space), and either a raster file or an image of Cloudinary, which converts it to PNG. Anything else, a failed read and a read silent for a second give null:
 * the letter carries the word instead and never waits for its logo.
 */
import 'server-only'
import { readSiteSettings } from '@/lib/siteSettings'
import { isBrandImageUrl, isCloudImageUrl } from '@/lib/uploads/imageUrl'

const TIME_LIMIT_MS = 1000
/** the raster files every mail program draws; an SVG or a WebP of the media host is not one of them */
const MAIL_IMAGE = /\.(png|jpe?g|gif)$/i
const CLOUD_UPLOAD = '/upload/'

function forMail(value: string): string | null {
  if (!isBrandImageUrl(value) || new URL(value).href !== value) return null
  if (!isCloudImageUrl(value)) return MAIL_IMAGE.test(value) ? value : null
  // 96 px of height, as the link preview of a listing takes it: more than three pixels for each of the 28 the letter draws
  return value.includes(CLOUD_UPLOAD) ? value.replace(CLOUD_UPLOAD, '/upload/h_96,f_png/') : null
}

export async function getLetterLogoUrl(): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const silence = new Promise<Record<string, string>>((resolve) => { timer = setTimeout(resolve, TIME_LIMIT_MS, {}) })
    const settings = await Promise.race([readSiteSettings(), silence])
    return forMail(settings.logo_url ?? '')
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
