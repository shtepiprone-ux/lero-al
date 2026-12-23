'use client'

import { useEffect, useState } from 'react'
import { Box } from '@mantine/core'
import { useInViewport } from '@mantine/hooks'
import { MantineLinkPreviewCard } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'
import type { LinkPreview } from '../lib/messageLinks'

/** how long until the next question while the card of a message just sent is still on the way; the server ends the waiting */
const ASK_AGAIN_MS = 2000

/** the card of the first web address of a message, read once the message is on screen; a page without a card, a refusal or a failure leaves the link in the text alone */
export function ChatLinkPreview({ messageId, url }: { messageId: string; url: string }) {
  const { ref, inViewport } = useInViewport<HTMLDivElement>()
  const [seen, setSeen] = useState(false)
  const [preview, setPreview] = useState<LinkPreview | null | 'none'>(null)
  if (inViewport && !seen) setSeen(true)

  useEffect(() => {
    if (!seen) return
    const abort = new AbortController()
    let again: ReturnType<typeof setTimeout> | undefined
    const ask = () => {
      fetch(`/api/chats/link-preview/${messageId}`, { signal: abort.signal })
        .then(async (response) => (response.ok ? ((await response.json()) as { preview: LinkPreview | null; pending?: boolean }) : null))
        .then(
          (answer) => {
            if (abort.signal.aborted) return
            if (answer?.pending) again = setTimeout(ask, ASK_AGAIN_MS)
            else setPreview(answer?.preview ?? 'none')
          },
          () => { if (!abort.signal.aborted) setPreview('none') },
        )
    }
    ask()
    return () => {
      abort.abort()
      clearTimeout(again)
    }
  }, [seen, messageId])

  if (preview === 'none') return null
  return (
    <Box ref={ref}>
      <MantineLinkPreviewCard href={url} host={new URL(url).hostname.replace(/^www\./, '')} preview={preview} />
    </Box>
  )
}
