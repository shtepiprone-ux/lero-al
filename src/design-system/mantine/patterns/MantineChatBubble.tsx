'use client'

import type { ReactNode } from 'react'
import { Avatar, Box, Flex, Group, Text, useMantineTheme } from '@mantine/core'
import { Paperclip } from 'lucide-react'

export interface MantineChatBubbleProps {
  /** `true` is the person's own message, in the own fill; `false` is the other side's, in the light grey. */
  own: boolean
  /** The message itself: a string (kept as text, line breaks and all) or an element such as a file link. Never markup built from a string. */
  children: ReactNode
  /** Under the message, inside the bubble: its time. */
  meta?: ReactNode
  /** Who wrote it: the picture, else the initials of the name, else the placeholder. Without it the place of the picture stays empty, so the messages of one run line up. */
  author?: { name: string | null; avatarUrl: string | null }
}

/**
 * Canonical chat bubble (Task 1235, O1234-10): one message of a chat thread. Every message stands at the start of its row, after the place of its writer's picture, which is level
 * with the bottom of the bubble (owner, 2026-12-23, as in Telegram). Fills and the widest the bubble grows are the theme's `other.chat` tokens; text keeps its line breaks
 * (`white-space: pre-wrap`) and breaks a word that is longer than the line, so nothing is clipped at 320 px (mobile contract: required text wraps). Own and other are told apart by
 * the picture and the `data-own` attribute as well as the fill, never by the fill alone.
 */
export function MantineChatBubble({ own, children, meta, author }: MantineChatBubbleProps) {
  const theme = useMantineTheme()
  return (
    <Flex align="flex-end" gap="xs" data-own={own ? 'true' : 'false'}>
      <Box w={theme.other.iconSize.prominent} flex="none">
        {author && <Avatar src={author.avatarUrl ?? undefined} name={author.name ?? undefined} alt={author.name ?? ''} color="brand" size={theme.other.iconSize.prominent} />}
      </Box>
      <Box
        maw={theme.other.chat.bubbleMaxWidth}
        miw={0}
        px="sm"
        py="xs"
        bdrs="md"
        bg={own ? theme.other.chat.ownBubbleBg : theme.other.chat.otherBubbleBg}
      >
        <Text component="div" size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {children}
        </Text>
        {meta && (
          <Text component="div" size="xs" c="dimmed" ta="end" mt="tight">
            {meta}
          </Text>
        )}
      </Box>
    </Flex>
  )
}

/** The name of a file in a message, after a paperclip: what the link to a file holds, under its picture too. */
export function MantineChatFileName({ name }: { name: string }) {
  const theme = useMantineTheme()
  return (
    <Group component="span" gap="xs" wrap="nowrap" display="inline-flex">
      <Paperclip size={theme.other.iconSize.compact} aria-hidden />
      <span>{name}</span>
    </Group>
  )
}
