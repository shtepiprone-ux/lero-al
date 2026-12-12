'use client'

import { useId, useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { Flag } from 'lucide-react'
import { Button, Textarea, useMantineTheme } from '@mantine/core'
import { toast } from '@/lib/toast'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineRadioCardGroup, MantineRadioCardOption } from '@/design-system/mantine/patterns/MantineRadioCardOption'
import { reportListingAction } from '@/modules/listings/actions/reportListing'
import type { ReportReason } from '@/types/database'

const REASONS: ReportReason[] = [
  'spam', 'fraud', 'duplicate', 'wrong_category', 'offensive', 'other',
]

const REASON_KEY: Record<ReportReason, string> = {
  spam:           'report_reason_spam',
  fraud:          'report_reason_fraud',
  duplicate:      'report_reason_duplicate',
  wrong_category: 'report_reason_wrong_category',
  offensive:      'report_reason_offensive',
  other:          'report_reason_other',
}

interface Props {
  listingId: string
}

/**
 * The report dialog of a listing (Task 795), on the canonical dialog anatomy (§23.7): a quiet gray text trigger, a structured `MantineModal` (the bottom sheet below 640px) whose sections
 * are the reason (six `MantineRadioCardOption`s, the group named by its heading) and the optional comment, and a `MantineDialogFooter` pair, Cancel and Submit. The listing page renders
 * it once, in the contact card's `reportTrigger` slot.
 */
export function ListingReportDialog({ listingId }: Props) {
  const t = useTranslations('listing')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const reasonLabelId = useId()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [comment, setComment] = useState('')
  const [isPending, startTransition] = useTransition()

  function handleOpen() {
    setReason(null)
    setComment('')
    setOpen(true)
  }

  function handleSubmit() {
    if (!reason) return
    startTransition(async () => {
      let result: { error?: string }
      try {
        result = await reportListingAction(listingId, reason, comment)
      } catch {
        toast.error(t('report_err_connection'))
        return
      }
      if (result.error === 'already_reported') {
        toast.info(t('report_already_reported'))
        setOpen(false)
        return
      }
      if (result.error === 'unauthorized') {
        toast.error(t('report_err_unauthorized'))
        return
      }
      if (result.error === 'account_blocked') {
        toast.error(t('report_err_restricted'))
        return
      }
      if (result.error === 'account_suspended') {
        toast.error(t('report_err_suspended'))
        return
      }
      if (result.error) {
        toast.error(t('report_err_server'))
        return
      }
      toast.success(t('report_success'))
      setOpen(false)
    })
  }

  return (
    <>
      <Button
        type="button"
        variant="subtle"
        color="gray"
        size="xs"
        mih={theme.other.touchTarget}
        leftSection={<Flag size={theme.other.iconSize.compact} />}
        onClick={handleOpen}
      >
        {t('report_listing')}
      </Button>

      <MantineModal
        structured
        opened={open}
        onClose={() => setOpen(false)}
        title={t('report_dialog_title')}
        footer={
          <MantineDialogFooter
            secondary={
              <Button type="button" variant="default" onClick={() => setOpen(false)} disabled={isPending}>
                {tc('cancel')}
              </Button>
            }
            primary={
              <Button type="button" onClick={handleSubmit} disabled={!reason || isPending} loading={isPending}>
                {t('report_submit')}
              </Button>
            }
          />
        }
      >
        <MantineDialogSections>
          {/* Reason selector */}
          <MantineDialogSection title={t('report_reason_label')} titleId={reasonLabelId}>
            <MantineRadioCardGroup value={reason ?? ''} onChange={value => setReason(value as ReportReason)} labelledBy={reasonLabelId}>
              {REASONS.map(r => (
                <MantineRadioCardOption key={r} value={r} label={t(REASON_KEY[r] as Parameters<typeof t>[0])} />
              ))}
            </MantineRadioCardGroup>
          </MantineDialogSection>

          {/* Optional comment, its count after the input */}
          <MantineDialogSection>
            <Textarea
              label={t('report_comment_label')}
              placeholder={t('report_comment_placeholder')}
              description={`${comment.length}/500`}
              inputWrapperOrder={['label', 'input', 'description']}
              value={comment}
              onChange={e => setComment(e.currentTarget.value)}
              rows={3}
              maxLength={500}
            />
          </MantineDialogSection>
        </MantineDialogSections>
      </MantineModal>
    </>
  )
}
