'use client'

import { useEffect, useState } from 'react'
import { Box } from '@mantine/core'
import { useInViewport } from '@mantine/hooks'
import { MantineLinkPreviewCard } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'
import type { LinkPreview } from '../lib/messageLinks'

/** the card of the first web address of a message, read once the message is on screen; a page without a card, a refusal or a failure leaves the link in the text alone */
export function ChatLinkPreview({ messageId, url }: { messageId: string; url: string }) {
  const { ref, inViewport } = useInViewport<HTMLDivElement>()
  const [seen, setSeen] = useState(false)
  const [preview, setPreview] = useState<LinkPreview | null | 'none'>(null)
  if (inViewport && !seen) setSeen(true)

  useEffect(() => {
    if (!seen) return
    const abort = new AbortController()
    fetch(`/api/chats/link-preview/${messageId}`, { signal: abort.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as { preview: LinkPreview | null }).preview : null))
      .then((answer) => setPreview(answer ?? 'none'), () => { if (!abort.signal.aborted) setPreview('none') })
    return () => abort.abort()
  }, [seen, messageId])

  if (preview === 'none') return null
  return (
    <Box ref={ref}>
      <MantineLinkPreviewCard href={url} host={new URL(url).hostname.replace(/^www\./, '')} preview={preview} />
    </Box>
  )
}
