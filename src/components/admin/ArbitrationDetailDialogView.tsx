'use client'

import { History } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Alert, Anchor, Button, Loader, Stack, Text, Textarea, rem, useMantineTheme } from '@mantine/core'
import { RelativeTime } from '@/components/shared/RelativeTime'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { MantineChatBubble, MantineChatFileName } from '@/design-system/mantine/patterns/MantineChatBubble'
import { MantineDetailList } from '@/design-system/mantine/patterns/MantineDetailList'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineDialogSection, MantineDialogSections } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineNavRowList } from '@/design-system/mantine/patterns/MantineNavRowList'
import { useResponsiveDropdown } from '@/design-system/mantine/patterns/responsiveBottomSheet'
import type { ArbitrationChatData, ArbitrationChatMessage } from '@/modules/admin/actions/arbitration'

/** the longest decision; the table's check and `setArbitrationStatus` say the same */
const MAX_DECISION = 2000

export type ArbitrationStepError = 'own_chat' | 'moved' | 'validation' | 'failed'

export interface ArbitrationDetailDialogViewProps {
  /** null while the first read runs, and after a failed one */
  data: ArbitrationChatData | null
  /** the read failed: an error with a retry, never an empty chat */
  failed: boolean
  onRetry: () => void
  onLoadEarlier: () => void
  loadingEarlier: boolean
  decision: string
  onDecisionChange: (value: string) => void
  onTake: (arbitrationId: string) => void
  onFinish: (arbitrationId: string) => void
  /** a step is being saved */
  saving: boolean
  /** why the last step was refused; the typed decision stays */
  error: ArbitrationStepError | null
  onClose: () => void
  /** The server's `now` (ISO): relative times are measured against it. */
  now?: string
}

/**
 * Presentational View of the chat of an arbitration (Task 1238): a structured `MantineModal` (the bottom sheet below 640px) with the facts, each arbitration's reason and decision,
 * the messages with their writer's side named in words, and the one action of the unfinished arbitration's status. Every text a person wrote is a React child, so markup in it is text.
 */
export function ArbitrationDetailDialogView({ data, failed, onRetry, onLoadEarlier, loadingEarlier, decision, onDecisionChange, onTake, onFinish, saving, error, onClose, now }: ArbitrationDetailDialogViewProps) {
  const t = useTranslations('admin.arbitration')
  const tStatus = useTranslations('chats')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const { isMobile } = useResponsiveDropdown()

  /** the unfinished arbitration of the chat: at most one, the database says so */
  const current = data?.tickets.find((ticket) => ticket.status !== 'done') ?? null
  const shown = current ?? data?.tickets[data.tickets.length - 1] ?? null
  const sideName = (side: 'visitor' | 'owner' | null) => (side ? t(side) : t('deleted_account'))
  const writer = (message: ArbitrationChatMessage) => {
    if (!data || !message.side) return t('deleted_account')
    const name = message.side === 'visitor' ? data.chat.visitorName : data.chat.ownerName
    return name ? `${t(message.side)}: ${name}` : t(message.side)
  }

  /** from 640px the header's X closes the dialog; the sheet below it has no X, so there the footer holds "Close" (owner, 2026-12-25) */
  const close = isMobile ? <Button type="button" variant="default" onClick={onClose}>{tc('close')}</Button> : null
  const step = current?.status === 'open'
    ? <Button type="button" loading={saving} onClick={() => onTake(current.id)}>{t('take')}</Button>
    : current?.status === 'in_review'
      ? <Button type="button" loading={saving} disabled={decision.trim() === ''} onClick={() => onFinish(current.id)}>{t('finish')}</Button>
      : null
  /** after a failed first read, trying again is what the dialog is for */
  const retry = !data && failed ? <Button type="button" onClick={onRetry}>{t('retry')}</Button> : null
  const primary = retry ?? step

  return (
    <MantineModal
      structured
      size="lg"
      opened
      onClose={onClose}
      title={data && data.tickets.length === 0 ? t('detail_chat_title') : t('detail_title')}
      description={data?.chat.listingTitle}
      footer={primary ? <MantineDialogFooter secondary={close} primary={primary} /> : close && <MantineDialogFooter primary={close} />}
    >
      {!data ? (
        <MantineDialogSections>
          <MantineDialogSection>
            {failed ? (
              <Alert color="red" variant="light" role="alert">{t('load_failed')}</Alert>
            ) : (
              <MantineEmptyLoadingErrorState state="loading" />
            )}
          </MantineDialogSection>
        </MantineDialogSections>
      ) : (
        <MantineDialogSections>
          <MantineDialogSection>
            <MantineDetailList
              items={[
                ...(shown
                  ? [{ label: t('col_status'), value: <MantineBadge variant="status" entity="arbitration" value={shown.status}>{tStatus(`arbitration_status_${shown.status}`)}</MantineBadge> }]
                  : []),
                { label: t('col_listing'), value: data.chat.listingTitle },
                { label: t('visitor'), value: data.chat.visitorName ?? t('deleted_account') },
                { label: t('owner'), value: data.chat.ownerName ?? t('deleted_account') },
                { label: t('chat_id'), value: <Text size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>{data.chat.id}</Text> },
                ...(shown
                  ? [
                      { label: t('started_by'), value: sideName(shown.startedBy) },
                      { label: t('col_date'), value: <RelativeTime date={shown.createdAt} baseDate={now} /> },
                    ]
                  : []),
              ]}
            />
          </MantineDialogSection>

          {data.tickets.map((ticket) => (
            <MantineDialogSection key={ticket.id} title={t('reason_title')}>
              {/* the facts above name these for the shown one; an earlier one names its own */}
              {ticket !== shown && (
                <Text size="xs" c="dimmed" component="div">
                  {tStatus(`arbitration_status_${ticket.status}`)} · {t('started_by')}: {sideName(ticket.startedBy)} · <RelativeTime date={ticket.createdAt} baseDate={now} />
                </Text>
              )}
              <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ticket.reason}</Text>
              {ticket.decision !== null && (
                <Stack gap="tight">
                  <Text size="sm" fw={500}>{t('decision_title')}</Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ticket.decision}</Text>
                </Stack>
              )}
            </MantineDialogSection>
          ))}

          <MantineDialogSection title={t('messages_title')}>
            {data.hasEarlier && (
              // an action of the body is a row, not a button (§23.7); a second press while it reads is ignored by the caller
              <MantineNavRowList
                items={[{ key: 'earlier', icon: loadingEarlier ? <Loader size="xs" color="gray" /> : <History size={theme.other.iconSize.standard} aria-hidden />, label: t('load_earlier'), onClick: onLoadEarlier }]}
              />
            )}
            {failed && <Alert color="red" variant="light" role="alert">{t('load_failed')}</Alert>}
            {data.messages.length === 0 && <Text size="sm" c="dimmed">{t('no_messages')}</Text>}
            <Stack gap="xs">
              {data.messages.map((message, index) => (
                <Stack key={message.id} gap="tight">
                  {/* indented by the bubble's empty picture place and its gap, so the name starts where the bubble starts */}
                  {data.messages[index - 1]?.side !== message.side || index === 0 ? <Text size="xs" c="dimmed" pl={`calc(${rem(theme.other.iconSize.prominent)} + var(--mantine-spacing-xs))`}>{writer(message)}</Text> : null}
                  <MantineChatBubble own={message.side === 'owner'} meta={<RelativeTime date={message.createdAt} baseDate={now} />}>
                    {message.file ? (
                      <Anchor href={`/api/admin/chat-file?file=${message.file.id}`} target="_blank" rel="noopener noreferrer" size="sm" mih={theme.other.touchTarget} display="inline-flex" style={{ alignItems: 'center' }}>
                        <MantineChatFileName name={message.file.filename} />
                      </Anchor>
                    ) : message.body}
                  </MantineChatBubble>
                </Stack>
              ))}
            </Stack>
          </MantineDialogSection>

          {(current?.status === 'in_review' || error) && (
            <MantineDialogSection>
              {error && <Alert color="red" variant="light" role="alert">{t(`error_${error}`)}</Alert>}
              {current?.status === 'in_review' && (
                <Textarea
                  label={t('decision_label')}
                  description={`${decision.length}/${MAX_DECISION}`}
                  inputWrapperOrder={['label', 'input', 'description']}
                  value={decision}
                  onChange={(event) => onDecisionChange(event.currentTarget.value)}
                  rows={4}
                  maxLength={MAX_DECISION}
                />
              )}
            </MantineDialogSection>
          )}
        </MantineDialogSections>
      )}
    </MantineModal>
  )
}
