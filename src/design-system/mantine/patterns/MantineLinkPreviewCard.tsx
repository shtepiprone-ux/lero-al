'use client'

import { AspectRatio, Card, Image, Skeleton, Stack, Text, useMantineTheme } from '@mantine/core'

export interface MantineLinkPreviewCardProps {
  /** Where the card leads: an address the caller has checked. */
  href: string
  /** The site the address leads to, taken from `href` itself, never from the page. */
  host: string
  /** `null` while the page is being read: the card keeps its size, so the thread does not jump. */
  preview: { title: string; description: string | null; image: string | null } | null
}

/**
 * Canonical card of a shared web address: the page's picture, title and description, and the site it leads to. The whole card is one link that opens a new tab. The title and the
 * description come from another site and are React text; both wrap in full (mobile contract), and whoever reads the page holds their length.
 */
export function MantineLinkPreviewCard({ href, host, preview }: MantineLinkPreviewCardProps) {
  const theme = useMantineTheme()
  const { linkCardWidth, linkCardRatio } = theme.other.chat
  return (
    <Card component="a" href={href} target="_blank" rel="noopener noreferrer nofollow" withBorder radius="md" padding="xs" w={linkCardWidth} maw="100%" mt="xs" aria-busy={preview === null}>
      {(preview === null || preview.image) && (
        <Card.Section>
          <AspectRatio ratio={linkCardRatio}>
            {preview?.image ? <Image src={preview.image} alt="" /> : <Skeleton radius={0} />}
          </AspectRatio>
        </Card.Section>
      )}
      <Stack gap="tight" pt="xs">
        {preview ? <Text size="sm" fw={500}>{preview.title}</Text> : <Skeleton height="1lh" />}
        {preview?.description && <Text size="xs" c="dimmed">{preview.description}</Text>}
        <Text size="xs" c="dimmed">{host}</Text>
      </Stack>
    </Card>
  )
}
