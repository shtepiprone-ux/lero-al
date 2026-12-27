'use client'

import { Fragment, type ReactNode } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { SendSquareIcon, TrashBinTrashIcon } from '@solar-icons/react/broken'
import { Alert, Anchor, Button, Group, Paper, Stack, Text, Textarea, useMantineTheme } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDetailList } from '@/design-system/mantine/patterns/MantineDetailList'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineDeleteConfirmModal } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { useResponsiveDropdown } from '@/design-system/mantine/patterns/responsiveBottomSheet'
import { StatusChangeSelect, type StatusSelectOption } from '@/components/admin/StatusChangeSelect'
import { formatDate } from '@/lib/formatters'
import type { InquiryRow, ReplyRow } from '@/components/admin/AdminInquiriesManager'
import type { AttachmentRefusal, ContactStatus, InquiryAttachment } from '@/types/database'

export interface InquiryDetailDialogViewProps {
  inquiry: InquiryRow
  /** Replies of this inquiry that were loaded (may be empty while `reply_count > 0`). */
  replies: ReplyRow[]
  /** Subject line of the inquiry (topic label, custom subject, or the raw unknown topic). */
  subject: string
  statusOptions: StatusSelectOption<ContactStatus>[]
  replyBody: string
  onReplyBodyChange: (value: string) => void
  /** A reply is being sent: the status select and composer disable, the send label switches. */
  isPending: boolean
  onStatusSubmit: (next: { toStatus: ContactStatus; note: string | null }) => Promise<void> | void
  onSendReply: () => void
  onClose: () => void
  /**
   * Task 1048 (O1048-2, O1048-3): only an administrator deletes a conversation. With `canDelete` the footer's secondary is the resting Delete and the confirmation exists; without it
   * (a moderator, and every caller that does not pass it) no Delete or confirmation is rendered and the secondary is Close below 640px, where the sheet has no X. The page only decides what is shown: the action checks the role.
   */
  canDelete?: boolean
  /** The delete confirmation is open (the canonical `MantineDeleteConfirmModal` over this dialog). */
  showDeleteConfirm?: boolean
  /** The delete call is running: the confirmation shows its loader. */
  deleting?: boolean
  onRequestDelete?: () => void
  onCancelDelete?: () => void
  onConfirmDelete?: () => void
}

/** Keeps line breaks of user text without a style: fragments joined by `<br />`. */
function renderLines(text: string): ReactNode {
  return text.split('\n').map((line, index) => (
    <Fragment key={index}>
      {index > 0 && <br />}
      {line}
    </Fragment>
  ))
}

/**
 * Task 1044: the attachment names of a received mail, as lines "<name> (<size> KB)". Nothing is rendered without attachments.
 * Task 1047: a stored file (with `key`) is a link to the staff route by inquiry, index and reply; a photo or PDF (`preview`) opens in a new tab, any other file is downloaded. A file of
 * a row written before that task stays a plain line, and its list keeps the "not kept" title; "Attachments" when every file is stored.
 * Task 1193: a file that was not kept (`refused`) is its plain line with the reason under it, a fixed text per code; a code this list does not know shows no text and counts as
 * not handled, so the "not kept" title stays.
 */
const REFUSAL_TEXT = {
  type_not_allowed: 'attachment_refused_type_not_allowed',
  office_legacy_or_protected: 'attachment_refused_office_legacy_or_protected',
  active_content: 'attachment_refused_active_content',
  pdf_protected: 'attachment_refused_pdf_protected',
  unreadable: 'attachment_refused_unreadable',
} as const satisfies Record<AttachmentRefusal, string>

const refusalText = (file: InquiryAttachment) => (file.refused !== undefined && Object.hasOwn(REFUSAL_TEXT, file.refused) ? REFUSAL_TEXT[file.refused] : null)

function AttachmentNames({ attachments, inquiryId, replyId }: { attachments: InquiryAttachment[] | undefined; inquiryId: string; replyId?: string }) {
  const t = useTranslations('admin.inquiries')
  if (!attachments || attachments.length === 0) return null
  const allHandled = attachments.every((file) => (typeof file.key === 'string' && file.key.length > 0) || refusalText(file) !== null)
  return (
    <Stack gap="xs">
      <Text size="xs" fw={500}>{allHandled ? t('attachments_title') : t('attachments_not_kept')}</Text>
      {attachments.map((file, index) => {
        const size = ` (${Math.ceil(file.size / 1024)} KB)`
        if (!file.key) {
          const reason = refusalText(file)
          if (reason === null) return <Text key={index} size="sm">{`${file.filename}${size}`}</Text>
          return (
            <Stack key={index} gap={0}>
              <Text size="sm">{`${file.filename}${size}`}</Text>
              <Text size="xs" c="dimmed">{t(reason)}</Text>
            </Stack>
          )
        }
        const query = new URLSearchParams({ inquiry: inquiryId, n: String(index), ...(replyId ? { reply: replyId } : {}) })
        return (
          <Text key={index} size="sm">
            <Anchor size="sm" href={`/api/admin/inquiry-attachment?${query.toString()}`} {...(file.preview ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
              {file.filename || t('attachment_unnamed')}
            </Anchor>
            {size}
          </Text>
        )
      })}
    </Stack>
  )
}

/**
 * Presentational View of the inquiry detail dialog (Task 894, Container/Presentational split of
 * `AdminInquiriesManager`; Task 859 Revision 2, R29: the canonical dialog anatomy, §23.7). A structured
 * `MantineModal` (bottom sheet below 640px) with the topic as its description and sections: the facts as
 * `MantineDetailList`, the status as `StatusChangeSelect`, the message, the replies and the reply composer, then a
 * `MantineDialogFooter` — Send reply (the one primary) and a secondary: Delete for an administrator (Task 1048), else Close below 640px only; from 640px the header's X closes (owner,
 * 2026-12-25). `useTranslations` / `useLocale` / `useMantineTheme` / the breakpoint only: no state of its own, no server action, no toast (the status toasts belong to
 * `StatusChangeSelect`).
 */
export function InquiryDetailDialogView({
  inquiry,
  replies,
  subject,
  statusOptions,
  replyBody,
  onReplyBodyChange,
  isPending,
  onStatusSubmit,
  onSendReply,
  onClose,
  canDelete = false,
  showDeleteConfirm = false,
  deleting = false,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: InquiryDetailDialogViewProps) {
  const t = useTranslations('admin.inquiries')
  const tc = useTranslations('common')
  const locale = useLocale()
  const theme = useMantineTheme()
  const { isMobile } = useResponsiveDropdown()

  /** from 640px the header's X closes the dialog; the sheet below it has no X, so there the footer holds "Close" (owner, 2026-12-25) */
  const close = isMobile ? <Button type="button" variant="default" onClick={onClose}>{tc('close')}</Button> : null

  return (
    <>
    <MantineModal
      opened
      onClose={onClose}
      structured
      size="lg"
      title={t('detail_title')}
      description={subject}
      covered={canDelete && showDeleteConfirm}
      footer={
        <MantineDialogFooter
          secondary={
            canDelete ? (
              <Button
                type="button"
                variant="default"
                c="red.7"
                leftSection={<TrashBinTrashIcon size={theme.other.iconSize.standard} aria-hidden="true" />}
                disabled={isPending}
                onClick={onRequestDelete}
              >
                {tc('delete')}
              </Button>
            ) : close
          }
          primary={
            <Button
              type="button"
              leftSection={isPending ? undefined : <SendSquareIcon size={theme.other.iconSize.compact} aria-hidden="true" />}
              onClick={onSendReply}
              disabled={isPending || replyBody.trim().length < 5}
            >
              {isPending ? t('sending_reply') : t('send_reply')}
            </Button>
          }
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <MantineDetailList
            items={[
              { label: t('from_label'), value: `${inquiry.name} · ${inquiry.email}` },
              { label: t('topic_label'), value: `${subject} · ${inquiry.target_mailbox}` },
              { label: t('received_label'), value: formatDate(inquiry.created_at, locale) },
            ]}
          />
        </MantineDialogSection>

        <MantineDialogSection title={t('change_status')}>
          <StatusChangeSelect<ContactStatus>
            currentStatus={inquiry.status}
            statuses={statusOptions}
            onSubmit={onStatusSubmit}
            disabled={isPending}
            aria-label={t('change_status')}
          />
        </MantineDialogSection>

        <MantineDialogSection title={t('detail_message')}>
          <Text size="sm">{renderLines(inquiry.message)}</Text>
          <AttachmentNames attachments={inquiry.attachments} inquiryId={inquiry.id} />
        </MantineDialogSection>

        {replies.length === 0 && inquiry.reply_count > 0 ? (
          <MantineDialogSection title={t('detail_replies')}>
            <Alert color="yellow" variant="light">{t('reply_history_load_failed')}</Alert>
          </MantineDialogSection>
        ) : replies.length > 0 ? (
          <MantineDialogSection title={t('detail_replies')}>
            <Stack gap="sm">
              {replies.map(r => (
                <Paper key={r.id} withBorder p="md" radius="md">
                  <Stack gap="xs">
                    <Group justify="space-between" gap="xs">
                      {r.direction === 'inbound' ? (
                        <MantineBadge variant="tone" tone="neutral">{t('customer_message')}</MantineBadge>
                      ) : (
                        <Text size="xs" fw={500}>{r.replier?.name ?? t('from_label')}</Text>
                      )}
                      <Text size="xs" c="dimmed">{formatDate(r.created_at, locale)}</Text>
                    </Group>
                    {r.direction === 'inbound' && <Text size="xs" fw={500}>{r.from_email}</Text>}
                    <Text size="sm">{renderLines(r.body)}</Text>
                    <AttachmentNames attachments={r.attachments} inquiryId={inquiry.id} replyId={r.id} />
                  </Stack>
                </Paper>
              ))}
            </Stack>
          </MantineDialogSection>
        ) : null}

        <MantineDialogSection title={t('reply_label')}>
          <Textarea
            aria-label={t('reply_label')}
            placeholder={t('reply_placeholder')}
            value={replyBody}
            onChange={e => onReplyBodyChange(e.currentTarget.value)}
            disabled={isPending}
            autosize
            minRows={4}
          />
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
    {canDelete && (
      <MantineDeleteConfirmModal
        opened={showDeleteConfirm}
        onClose={() => onCancelDelete?.()}
        title={t('delete_confirm_title')}
        message={t('delete_confirm_body')}
        confirmLabel={tc('delete')}
        cancelLabel={tc('cancel')}
        loading={deleting}
        onConfirm={() => onConfirmDelete?.()}
      />
    )}
    </>
  )
}
