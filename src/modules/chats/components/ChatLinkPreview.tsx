'use client'

import { useEffect, useState } from 'react'
import { MantineLinkPreviewCard } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'
import type { LinkPreview } from '../lib/messageLinks'

/** how long until the next question while the card of a message just sent is still on the way; the server ends the waiting */
const ASK_AGAIN_MS = 2000

/** what this tab has read, by message id, so a chat opened again shows its cards at once and asks nothing. In memory only, gone with the tab; an effect alone fills it, so it stays empty on the server */
const read = new Map<string, LinkPreview | 'none'>()

/**
 * The card of the first web address of a message. Until there is a card nothing is shown, so no placeholder moves the thread when it goes again (owner, 2026-12-23); a page without a card,
 * a refusal or a failure leaves the link in the text alone. It is read as soon as the chat shows the message, not when the message comes on screen: the cards then arrive while the thread
 * stands at its end and is kept there, and none appears at the edge of what a person scrolls up to, where it would push the text down.
 */
export function ChatLinkPreview({ messageId, url }: { messageId: string; url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null | 'none'>(() => read.get(messageId) ?? null)

  useEffect(() => {
    if (read.has(messageId)) return
    const abort = new AbortController()
    let again: ReturnType<typeof setTimeout> | undefined
    const ask = () => {
      fetch(`/api/chats/link-preview/${messageId}`, { signal: abort.signal })
        .then(async (response) => (response.ok ? ((await response.json()) as { preview: LinkPreview | null; pending?: boolean }) : null))
        .then(
          (answer) => {
            if (abort.signal.aborted) return
            if (answer?.pending) {
              again = setTimeout(ask, ASK_AGAIN_MS)
              return
            }
            const card = answer?.preview ?? 'none'
            // a refusal is no answer about the page: it is asked again when the chat is opened again
            if (answer) read.set(messageId, card)
            setPreview(card)
          },
          () => { if (!abort.signal.aborted) setPreview('none') },
        )
    }
    ask()
    return () => {
      abort.abort()
      clearTimeout(again)
    }
  }, [messageId])

  if (!preview || preview === 'none') return null
  return <MantineLinkPreviewCard href={url} host={new URL(url).hostname.replace(/^www\./, '')} preview={preview} />
}
