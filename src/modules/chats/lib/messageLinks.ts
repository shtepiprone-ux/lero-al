import { publicHttpsUrl } from '@/lib/security/publicUrl'
import { safeExternalUrl } from '@/lib/security/safeUrl'

/** what the card under a message shows; `image` is a `data:` address the server made, so the browser asks the other site for nothing */
export interface LinkPreview {
  title: string
  description: string | null
  image: string | null
}

export interface MessagePart {
  text: string
  /** set when the part is a web address; `text` is always exactly what the person wrote */
  href: string | null
}

/** an address starts at `http://`, `https://` or `www.` and ends at a space, a quote, an angle bracket or an invisible character (a bidirectional control could show another address) */
const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"\p{C}]+/giu
const CLOSING: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

/** the punctuation of the sentence around an address is not part of it; a closing bracket is, when the address opened it */
function withoutTail(address: string): string {
  // the characters are counted once and the counts are corrected while the end moves back, so a long tail is walked once (a sender chooses the body the other side computes)
  const counts = new Map<string, number>()
  for (const character of address) counts.set(character, (counts.get(character) ?? 0) + 1)
  let end = address.length
  while (end > 0) {
    const last = address[end - 1]
    const open = CLOSING[last]
    if (!(open ? (counts.get(last) ?? 0) > (counts.get(open) ?? 0) : '.,;:!?\'*_~»”’…'.includes(last))) break
    counts.set(last, (counts.get(last) ?? 0) - 1)
    end -= 1
  }
  return address.slice(0, end)
}

/** the message cut into text and web addresses, in order; joined together the parts are the message, letter for letter */
export function messageParts(body: string): MessagePart[] {
  const parts: MessagePart[] = []
  let from = 0
  for (const match of body.matchAll(ADDRESS)) {
    // `xhttps://` and `mail@www.site.com` hold no address of their own
    if (match.index > 0 && /[\p{L}\p{N}@/]/u.test(body[match.index - 1])) continue
    const text = withoutTail(match[0])
    const href = safeExternalUrl(text)
    if (!href) continue
    if (match.index > from) parts.push({ text: body.slice(from, match.index), href: null })
    parts.push({ text, href })
    from = match.index + text.length
  }
  if (from < body.length) parts.push({ text: body.slice(from), href: null })
  return parts
}

/** the first address of the message, when the server may open it: the one the card is about */
export function previewUrlOf(body: string): string | null {
  const first = messageParts(body).find((part) => part.href !== null)?.href
  return first ? publicHttpsUrl(first)?.href ?? null : null
}
