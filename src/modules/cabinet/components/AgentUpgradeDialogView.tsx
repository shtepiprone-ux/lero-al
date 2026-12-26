'use client'

import { useTranslations } from 'next-intl'
import { Alert, Button, Stack, Text } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineSelect } from '@/design-system/mantine/patterns/MantineSelect'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'

export interface AgentUpgradeCompanyOption {
  id: string
  name: string
}

export interface AgentUpgradeDialogViewProps {
  opened: boolean
  /** the listed (Active or Verified) companies the person may join; empty while loading or when none is listed */
  companies: AgentUpgradeCompanyOption[]
  loadingCompanies: boolean
  companyId: string | null
  onCompanyChange: (companyId: string | null) => void
  submitting: boolean
  /** the translated refusal of the action, shown in an alert */
  error: string | null
  onConfirm: () => void
  onClose: () => void
}

/**
 * Presentational View of the "Become an agent" dialog (Task 994; owner, 2026-11-19: "the upgrade is one way"). It says so, offers the optional company of the list
 * (S9: a Select "allows capturing user input based on suggestions from a list"), and has the canonical Cancel / Confirm footer. No state and no action: the container
 * owns the company and the call of `upgradeToAgent`.
 */
export function AgentUpgradeDialogView({
  opened, companies, loadingCompanies, companyId, onCompanyChange, submitting, error, onConfirm, onClose,
}: AgentUpgradeDialogViewProps) {
  const t = useTranslations('cabinet')

  return (
    <MantineModal
      opened={opened}
      onClose={onClose}
      structured
      title={t('agent_upgrade_title')}
      footer={
        <MantineDialogFooter
          secondary={<Button type="button" variant="default" disabled={submitting} onClick={onClose}>{t('agent_upgrade_cancel')}</Button>}
          primary={<Button type="button" loading={submitting} onClick={onConfirm}>{t('agent_upgrade_confirm')}</Button>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <Stack gap="md">
            <Text size="sm">{t('agent_upgrade_body')}</Text>
            {error && <Alert color="red" role="alert">{error}</Alert>}
            <MantineSelect
              label={t('agent_upgrade_company_label')}
              placeholder={t('agent_upgrade_company_placeholder')}
              nothingFoundMessage={loadingCompanies ? undefined : t('agent_upgrade_company_nothing')}
              data={companies.map(c => ({ value: c.id, label: c.name }))}
              value={companyId}
              onChange={value => onCompanyChange(value)}
              searchable
              clearable
              disabled={submitting}
            />
          </Stack>
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}
