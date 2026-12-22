'use client'

import type { ReactNode } from 'react'
import { Box, Flex, Text, useMantineTheme } from '@mantine/core'

export interface MantineChatBubbleProps {
  /** `true` is the person's own message: it stands at the end of the row in the own fill; `false` is the other side's, at the start, in the light grey. */
  own: boolean
  /** The message itself: a string (kept as text, line breaks and all) or an element such as a file link. Never markup built from a string. */
  children: ReactNode
  /** Under the message, inside the bubble: its time. */
  meta?: ReactNode
}

/**
 * Canonical chat bubble (Task 1235, O1234-10): one message of a chat thread. Fills and the widest the bubble grows are the theme's `other.chat` tokens; text keeps its line breaks
 * (`white-space: pre-wrap`) and breaks a word that is longer than the line, so nothing is clipped at 320 px (mobile contract: required text wraps). Own and other are told apart by
 * position and the `data-own` attribute as well as the fill, never by the fill alone.
 */
export function MantineChatBubble({ own, children, meta }: MantineChatBubbleProps) {
  const theme = useMantineTheme()
  return (
    <Flex justify={own ? 'flex-end' : 'flex-start'} data-own={own ? 'true' : 'false'}>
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
