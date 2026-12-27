'use client'

import { useTranslations } from 'next-intl'
import { Alert, Button, Textarea } from '@mantine/core'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineDialogSection, MantineDialogSections } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import type { ArbitrationError } from '../actions/startArbitration'

/** the longest reason; the table's check `char_length(reason) between 1 and 2000` and `startArbitration` say the same */
const MAX_REASON = 2000

export interface StartArbitrationDialogViewProps {
  opened: boolean
  reason: string
  onReasonChange: (value: string) => void
  onSubmit: () => void
  onClose: () => void
  sending: boolean
  /** why the last send was refused; the typed reason stays */
  error: ArbitrationError | null
}

/** The dialog that asks for the reason of an arbitration (Task 1238): a structured `MantineModal` (the bottom sheet below 640px), a labelled field with its count, Cancel and the send button. */
export function StartArbitrationDialogView({ opened, reason, onReasonChange, onSubmit, onClose, sending, error }: StartArbitrationDialogViewProps) {
  const t = useTranslations('chats')
  const tCommon = useTranslations('common')
  return (
    <MantineModal
      structured
      opened={opened}
      onClose={onClose}
      title={t('arbitration_dialog_title')}
      footer={
        <MantineDialogFooter
          secondary={<Button type="button" variant="default" onClick={onClose} disabled={sending}>{tCommon('cancel')}</Button>}
          primary={<Button type="button" onClick={onSubmit} disabled={reason.trim() === ''} loading={sending}>{t('arbitration_submit')}</Button>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          {error && <Alert color="red" variant="light" role="alert" mb="sm">{t(`arbitration_error_${error}`)}</Alert>}
          <Textarea
            label={t('arbitration_reason_label')}
            description={`${reason.length}/${MAX_REASON}`}
            inputWrapperOrder={['label', 'input', 'description']}
            value={reason}
            onChange={(event) => onReasonChange(event.currentTarget.value)}
            rows={4}
            maxLength={MAX_REASON}
          />
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}
