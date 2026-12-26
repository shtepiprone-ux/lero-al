'use client'

import { useTranslations } from 'next-intl'
import { Group, Text } from '@mantine/core'
import { MantineCopyIdButton } from '@/design-system/mantine/patterns/MantineCopyIdButton'

export interface ChatArbitrationViewProps {
  chatId: string
}

/**
 * What a side of a chat reads under its messages (Task 1238): the short chat ID, which copies the whole one, and the line that the site's administration may view the chat in a dispute.
 * The arbitrations themselves are the pinned line and the system messages of `ChatThreadView` (owner, 2026-12-25).
 */
export function ChatArbitrationView({ chatId }: ChatArbitrationViewProps) {
  const t = useTranslations('chats')
  return (
    <Group gap="xs">
      <MantineCopyIdButton id={chatId} label={t('arbitration_chat_id', { id: chatId.slice(0, 8) })} copyLabel={t('arbitration_copy_id', { id: chatId })} copiedLabel={t('arbitration_id_copied')} />
      <Text size="xs" c="dimmed">{t('arbitration_notice')}</Text>
    </Group>
  )
}
