import 'server-only'
import sanitizeHtml from 'sanitize-html'
import sharp from 'sharp'
import { fetchPublic } from '@/lib/security/publicFetch'
import { sniffImageType } from '@/lib/uploads/imageSniff'
import type { LinkPreview } from './messageLinks'

/** the page and its picture together */
const DEADLINE_MS = 6000
/** the tags of a card stand in the head; a longer page is read up to here */
const MAX_PAGE_BYTES = 1024 * 1024
const MAX_PICTURE_BYTES = 5 * 1024 * 1024
const MAX_PICTURE_PIXELS = 40_000_000
/** the card shows its texts whole at every width, so their length is held here */
const MAX_TITLE = 100
const MAX_DESCRIPTION = 140

/** one line of plain text: no control or bidirectional character, at most `max` characters (the last is `…` when more were there), null when nothing is left */
function plain(value: string | undefined, max: number): string | null {
  const characters = Array.from((value ?? '').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim())
  if (characters.length === 0) return null
  return characters.length > max ? `${characters.slice(0, max - 1).join('').trimEnd()}…` : characters.join('')
}

/** the first value of each `<meta>` of the page and its `<title>`; the parser is the site's HTML sanitiser, whose output is thrown away: no markup of the page is kept */
export function readPageTags(html: string): { meta: Map<string, string>; title: string | undefined } {
  const meta = new Map<string, string>()
  let title: string | undefined
  sanitizeHtml(html, {
    allowedTags: ['title', 'meta'],
    allowedAttributes: {},
    transformTags: {
      meta: (tagName, attribs) => {
        const name = (attribs.property ?? attribs.name ?? '').toLowerCase()
        if (name && attribs.content && !meta.has(name)) meta.set(name, attribs.content)
        return { tagName, attribs: {} }
      },
    },
    exclusiveFilter: (frame) => {
      if (frame.tag === 'title' && title === undefined) title = frame.text
      return true
    },
  })
  return { meta, title }
}

function decodePage(body: Uint8Array, contentType: string): string {
  const charset = /charset="?([\w-]+)/i.exec(contentType)?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(charset).decode(body)
  } catch {
    return new TextDecoder().decode(body)
  }
}

/** the picture drawn again by this server (cut to the card, WebP, no metadata), as a `data:` address; a file that is not a JPEG, PNG or WebP by its bytes is never decoded */
async function readPicture(address: string | undefined, page: string, signal: AbortSignal): Promise<string | null> {
  if (!address) return null
  let absolute: string
  try {
    absolute = new URL(address, page).href
  } catch {
    return null
  }
  const picture = await fetchPublic(absolute, { accept: 'image/webp,image/png,image/jpeg', maxBytes: MAX_PICTURE_BYTES, overflow: 'refuse', signal })
  if (!picture || !sniffImageType(picture.body)) return null
  try {
    const drawn = await sharp(picture.body, { limitInputPixels: MAX_PICTURE_PIXELS }).rotate().resize(640, 336, { fit: 'cover' }).webp({ quality: 75 }).toBuffer()
    return `data:image/webp;base64,${drawn.toString('base64')}`
  } catch {
    return null
  }
}

/** the card of a page (the Open Graph tags, else Twitter's, else the title), or null when the page cannot be opened or names itself nowhere */
export async function readLinkPreview(url: string): Promise<LinkPreview | null> {
  const signal = AbortSignal.timeout(DEADLINE_MS)
  const page = await fetchPublic(url, { accept: 'text/html,application/xhtml+xml', maxBytes: MAX_PAGE_BYTES, overflow: 'cut', signal })
  if (!page || !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(page.contentType)) return null
  const { meta, title } = readPageTags(decodePage(page.body, page.contentType))
  const name = plain(meta.get('og:title') ?? meta.get('twitter:title') ?? title, MAX_TITLE)
  if (!name) return null
  return {
    title: name,
    description: plain(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), MAX_DESCRIPTION),
    image: await readPicture(meta.get('og:image:secure_url') ?? meta.get('og:image') ?? meta.get('twitter:image'), page.url, signal),
  }
}
