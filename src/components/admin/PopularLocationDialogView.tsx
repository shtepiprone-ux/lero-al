'use client'

import { useTranslations } from 'next-intl'
import { Button, Card, FileInput, Input, NumberInput, useMantineTheme } from '@mantine/core'
import { ImagePlus } from 'lucide-react'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineCombobox, type MantineComboboxOption } from '@/design-system/mantine/patterns/MantineCombobox'
import { AppImage } from '@/design-system/media/AppImage'

export interface PopularLocationDialogViewProps {
  opened: boolean
  /** Editing a city that is already popular: the city is fixed and the footer's first button removes it */
  isEdit: boolean
  cityOptions: MantineComboboxOption[]
  /** The chosen city's id as a string; `''` is none */
  cityId: string
  onCityChange: (cityId: string) => void
  displayOrder: number
  onDisplayOrderChange: (displayOrder: number) => void
  /** The address of the photo to show: the city's own, or the preview of a chosen file */
  photoUrl?: string | null
  photoFile: File | null
  /** A file was chosen; the container checks it */
  onPhotoSelect: (file: File) => void
  saving: boolean
  onSave: () => void
  onClose: () => void
  /** Edit only: opens the confirmation */
  onRemove: () => void
}

/**
 * Presentational View of the popular-locations add and edit dialog (Task 1269, Container/Presentational split of `AdminPopularLocationsManager`, as
 * `LocationFormDialogView`). A structured `MantineModal` (centred from 640px, bottom sheet below): the city and the display order, then the photo in
 * the frame a city's photo has in that dialog, and the file field. The footer pair: Save, and Remove when editing (it opens the confirmation) in
 * Cancel's place, else Cancel. No server action, no `toast`, no upload: the container owns every value and check.
 */
export function PopularLocationDialogView({
  opened,
  isEdit,
  cityOptions,
  cityId,
  onCityChange,
  displayOrder,
  onDisplayOrderChange,
  photoUrl,
  photoFile,
  onPhotoSelect,
  saving,
  onSave,
  onClose,
  onRemove,
}: PopularLocationDialogViewProps) {
  const t = useTranslations('admin.popular_locations')
  const tc = useTranslations('common')
  const theme = useMantineTheme()

  return (
    <MantineModal
      structured
      opened={opened}
      onClose={onClose}
      title={isEdit ? t('edit_dialog_title') : t('add_dialog_title')}
      footer={
        <MantineDialogFooter
          secondary={
            isEdit
              ? <Button type="button" variant="default" c="red.7" disabled={saving} onClick={onRemove}>{t('remove')}</Button>
              : <Button type="button" variant="default" disabled={saving} onClick={onClose}>{tc('cancel')}</Button>
          }
          primary={<Button type="button" loading={saving} onClick={onSave}>{tc('save')}</Button>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <Input.Wrapper label={t('pick_location')}>
            <MantineCombobox
              options={cityOptions}
              value={cityId}
              onChange={onCityChange}
              placeholder={t('pick_location')}
              noResultsLabel={tc('no_results')}
              triggerAriaLabel={t('pick_location')}
              sheetTitle={t('pick_location')}
              triggerWidth="100%"
              disabled={isEdit}
            />
          </Input.Wrapper>
          <NumberInput label={t('display_order')} min={1} value={displayOrder} onChange={v => onDisplayOrderChange(Number(v))} />
        </MantineDialogSection>
        <MantineDialogSection>
          {photoUrl && (
            <Card padding={0} radius="xl" h={theme.other.boxSize.thumbnail}>
              <AppImage variant="listing-thumb" src={photoUrl} alt="" />
            </Card>
          )}
          {/* A field, not a button: a dialog's buttons stand only in its footer (check:dialog-canonical) */}
          <FileInput
            label={t('photo')}
            placeholder={t('upload_photo')}
            leftSection={<ImagePlus size={theme.other.iconSize.compact} />}
            accept="image/jpeg,image/png,image/webp"
            value={photoFile}
            onChange={file => { if (file) onPhotoSelect(file) }}
          />
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}
