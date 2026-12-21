'use client'

import { useTranslations } from 'next-intl'
import { Alert, Button, Input, Stack, TextInput } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { CompanyLogoField } from '@/modules/cabinet/components/CompanyLogoField'
import { LocationCombobox } from '@/components/shared/LocationCombobox'
import type { LocationOption } from '@/components/shared/LocationCombobox'

/** the three required fields of a new company, in the order the modal shows them (name, logo, city) */
export interface AddCompanyValues {
  name: string
  logo: File | null
  locationId: number | null
}

/** the error text of each field, already translated; the route's code of the failed request lands under the field it names */
export type AddCompanyErrors = Partial<Record<'name' | 'logo' | 'locationId', string>>

export interface AddCompanyModalViewProps {
  opened: boolean
  values: AddCompanyValues
  errors: AddCompanyErrors
  /** a refusal that belongs to no one field (rate limit, no permission, a failed request) */
  formError: string | null
  cities: LocationOption[]
  /** the preview of a logo already chosen, for the Story of that state; the modal in production opens with none */
  logoPreviewUrl?: string | null
  submitting: boolean
  onFieldChange: <K extends keyof AddCompanyValues>(field: K, value: AddCompanyValues[K]) => void
  onSubmit: () => void
  onClose: () => void
}

/**
 * Presentational View of the "Add a company" modal (Task 994). One object (the company), one action (Add); the fields in the order name, logo, city, all required,
 * each error under its own field. A structured `MantineModal` (centred from 640px, a bottom sheet below) with the canonical two-button footer. It calls no action and
 * keeps no value: the container owns the values and the request. The logo is `CompanyLogoField` (pick, crop to a square PNG in `AvatarCropModal`, preview, replace,
 * remove): a rounded-square tile with its button and help beside it, not the round avatar column; the cropped file is the value.
 */
export function AddCompanyModalView({ opened, values, errors, formError, cities, logoPreviewUrl = null, submitting, onFieldChange, onSubmit, onClose }: AddCompanyModalViewProps) {
  const t = useTranslations('cabinet')

  return (
    <MantineModal
      opened={opened}
      onClose={onClose}
      structured
      title={t('company_add_title')}
      footer={
        <MantineDialogFooter
          secondary={<Button type="button" variant="default" disabled={submitting} onClick={onClose}>{t('company_add_cancel')}</Button>}
          primary={<Button type="button" loading={submitting} onClick={onSubmit}>{t('company_add_submit')}</Button>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <Stack gap="md">
            {formError && <Alert color="red" role="alert">{formError}</Alert>}
            <TextInput
              label={t('company_add_name')}
              maxLength={120}
              value={values.name}
              onChange={e => onFieldChange('name', e.target.value)}
              error={errors.name}
              disabled={submitting}
            />
            <CompanyLogoField
              previewUrl={logoPreviewUrl}
              error={errors.logo}
              disabled={submitting}
              onLogoChange={blob => onFieldChange('logo', blob ? new File([blob], 'logo.png', { type: 'image/png' }) : null)}
            />
            {/* the theme's label (`InputWrapper`, weight 600, gray-7, no asterisk); the control's accessible name is the same text, passed as the placeholder (`triggerAriaLabel`),
                as in `ListingFormShellView` */}
            <Input.Wrapper labelElement="div" label={t('company_add_city')}>
              <LocationCombobox
                locations={cities}
                value={values.locationId ? String(values.locationId) : ''}
                onChange={id => onFieldChange('locationId', id ? Number(id) : null)}
                placeholder={t('company_add_city')}
                error={errors.locationId}
                disabled={submitting}
                portal
              />
            </Input.Wrapper>
          </Stack>
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}
