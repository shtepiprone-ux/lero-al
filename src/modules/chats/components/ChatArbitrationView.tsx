'use client'

import { useTranslations } from 'next-intl'
import { Alert, Box, Group, Stack, Text } from '@mantine/core'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { MantineCopyIdButton } from '@/design-system/mantine/patterns/MantineCopyIdButton'
import type { ArbitrationItem } from '../lib/messagesPage'

export interface ChatArbitrationViewProps {
  chatId: string
  /** oldest first */
  arbitrations: ArbitrationItem[]
}

/** a text a person wrote, with its label; its line breaks are kept and a long word breaks. `full` is the body text colour instead of the block's quiet one */
function Written({ label, text, full = false }: { label: string; text: string; full?: boolean }) {
  return (
    <Box>
      <Text size="sm" fw={500}>{label}</Text>
      <Text size="sm" c={full ? 'var(--mantine-color-text)' : undefined} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Text>
    </Box>
  )
}

/**
 * What a side of a chat reads under its messages (Task 1238): the short chat ID, which copies the whole one, the line that the site's administration may view the chat in a dispute,
 * and each arbitration with its status, who started it, the person's own reason and the decision. A reason and a decision are React children, so markup in them is text.
 */
export function ChatArbitrationView({ chatId, arbitrations }: ChatArbitrationViewProps) {
  const t = useTranslations('chats')
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <MantineCopyIdButton id={chatId} label={t('arbitration_chat_id', { id: chatId.slice(0, 8) })} copyLabel={t('arbitration_copy_id', { id: chatId })} copiedLabel={t('arbitration_id_copied')} />
        <Text size="xs" c="dimmed">{t('arbitration_notice')}</Text>
      </Group>
      {arbitrations.map((item) => (
        // grey: a record of a dispute that stays under the messages, not a warning in the brand red
        <Alert key={item.id} variant="light" color="gray">
          <Stack gap="xs">
            <Group gap="xs">
              <MantineBadge variant="status" entity="arbitration" value={item.status}>{t(`arbitration_status_${item.status}`)}</MantineBadge>
              <Text size="sm">{t(item.mine ? 'arbitration_you' : 'arbitration_other')}</Text>
            </Group>
            {item.reason !== null && <Written label={t('arbitration_reason')} text={item.reason} />}
            {/* the decision is the one full-strength text of the block */}
            {item.decision !== null && <Written label={t('arbitration_decision')} text={item.decision} full />}
          </Stack>
        </Alert>
      ))}
    </Stack>
  )
}
