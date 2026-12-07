'use client'

import { useTranslations } from 'next-intl'
import { Button, Card, Input, NumberInput, SimpleGrid, TextInput, useMantineTheme } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineSelect } from '@/design-system/mantine/patterns/MantineSelect'
import { MantineCombobox, type MantineComboboxOption } from '@/design-system/mantine/patterns/MantineCombobox'
import { AppImage } from '@/design-system/media/AppImage'

export interface LocationFormValues {
  nameAl: string
  nameEn: string
  nameUk: string
  nameIt: string
  type: string
  slug: string
  /** The parent's id as a string; `''` is no parent. */
  parentId: string
  imageUrl: string
  displayOrder: number
}

/** What `createLocation` and `updateLocation` receive from the form. */
export interface LocationSaveData {
  name_al: string
  name_en?: string
  name_uk: string | null
  name_it: string | null
  type: string
  slug: string
  parent_id: number | null
  image_url?: string | null
  display_order?: number
}

export function toSlug(str: string) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/**
 * The form's values as the location actions take them (the save of `main`): the AL name trimmed, the EN name trimmed or left out, the slug written from the AL
 * name when empty, the parent as a number or `null`, the image URL and display order only for a city. Task 1152: the UK and IT names trimmed, and `null` when
 * empty, so a name can be cleared.
 */
export function toLocationData(values: LocationFormValues): LocationSaveData {
  return {
    name_al: values.nameAl.trim(),
    name_en: values.nameEn.trim() || undefined,
    name_uk: values.nameUk.trim() || null,
    name_it: values.nameIt.trim() || null,
    type: values.type,
    slug: values.slug.trim() || toSlug(values.nameAl),
    parent_id: values.parentId ? Number(values.parentId) : null,
    ...(values.type === 'city' && { image_url: values.imageUrl.trim() || null, display_order: values.displayOrder }),
  }
}

export interface LocationFormDialogViewProps {
  opened: boolean
  isEdit: boolean
  values: LocationFormValues
  onFieldChange: <K extends keyof LocationFormValues>(field: K, value: LocationFormValues[K]) => void
  /** The regions and cities a location may belong to, without the location itself. */
  parentOptions: MantineComboboxOption[]
  saving: boolean
  onSubmit: () => void
  onClose: () => void
  /** Edit only: opens the delete confirmation. */
  onDelete?: () => void
}

/**
 * Presentational View of the location create/edit dialog (Task 1152, Container/Presentational split of the legacy `LocationModal` of
 * `AdminLocationsManager`, as `CurrencyFormDialogView`). A structured `MantineModal` (centred from 640px, bottom sheet below): the four names, then type,
 * slug and parent, then for a city the image URL with its preview and the display order. The footer pair: Save (disabled with an empty AL name) and, when
 * editing, the resting Delete, which opens the confirmation, in Cancel's place (owner, 2026-12-07: the footer holds two buttons; the dialog closes by its close
 * button, Esc or the backdrop), else Cancel. No server action, no `toast`: the container owns every value and the submit.
 */
export function LocationFormDialogView({
  opened,
  isEdit,
  values,
  onFieldChange,
  parentOptions,
  saving,
  onSubmit,
  onClose,
  onDelete,
}: LocationFormDialogViewProps) {
  const t = useTranslations('admin.locations')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const isCity = values.type === 'city'
  // Review 1 F2: the slug and the image URL keep `main`'s monospace face. Mantine routes the `ff` style prop to the input wrapper, while the input reads its
  // own font family, so the face goes through `styles.input` with the theme token, as `PageEditorDialogView`.
  const monospaceInput = { input: { fontFamily: theme.fontFamilyMonospace } }

  const typeOptions = [
    { value: 'region', label: t('type_region') },
    { value: 'city', label: t('type_city') },
    { value: 'village', label: t('type_village') },
    { value: 'district', label: t('type_district') },
  ]

  return (
    <MantineModal
      opened={opened}
      onClose={onClose}
      structured
      title={isEdit ? t('edit_title') : t('add_title')}
      footer={
        <MantineDialogFooter
          secondary={
            isEdit && onDelete
              ? <Button type="button" variant="default" c="red.7" onClick={onDelete}>{tc('delete')}</Button>
              : <Button type="button" variant="default" onClick={onClose}>{t('cancel')}</Button>
          }
          primary={<Button type="button" loading={saving} disabled={!values.nameAl.trim()} onClick={onSubmit}>{t('save')}</Button>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <TextInput required label={t('name_al_label')} value={values.nameAl} onChange={e => onFieldChange('nameAl', e.target.value)} />
            <TextInput label={t('name_en_optional_label')} value={values.nameEn} onChange={e => onFieldChange('nameEn', e.target.value)} />
            <TextInput label={t('name_uk_label')} value={values.nameUk} onChange={e => onFieldChange('nameUk', e.target.value)} />
            <TextInput label={t('name_it_label')} value={values.nameIt} onChange={e => onFieldChange('nameIt', e.target.value)} />
          </SimpleGrid>
        </MantineDialogSection>
        <MantineDialogSection>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <MantineSelect
              label={t('type_label')}
              data={typeOptions}
              value={values.type}
              allowDeselect={false}
              onChange={v => { if (v) onFieldChange('type', v) }}
            />
            <TextInput label={t('slug_label')} styles={monospaceInput} value={values.slug} onChange={e => onFieldChange('slug', e.target.value)} />
          </SimpleGrid>
          <Input.Wrapper label={t('parent_optional_label')}>
            <MantineCombobox
              options={parentOptions}
              value={values.parentId}
              onChange={v => onFieldChange('parentId', v)}
              placeholder={t('no_parent')}
              noResultsLabel={tc('no_results')}
              triggerAriaLabel={t('parent_optional_label')}
              sheetTitle={t('parent_label')}
              triggerWidth="100%"
            />
          </Input.Wrapper>
        </MantineDialogSection>
        {isCity && (
          <MantineDialogSection>
            <TextInput
              label={t('image_url_label')}
              styles={monospaceInput}
              placeholder="https://res.cloudinary.com/..."
              value={values.imageUrl}
              onChange={e => onFieldChange('imageUrl', e.target.value)}
            />
            {values.imageUrl && (
              <Card padding={0} radius="xl" h={theme.other.boxSize.thumbnail}>
                <AppImage variant="listing-thumb" src={values.imageUrl} alt="" />
              </Card>
            )}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              <NumberInput
                label={t('display_order_label')}
                min={1}
                max={999}
                value={values.displayOrder}
                onChange={v => onFieldChange('displayOrder', Number(v))}
              />
            </SimpleGrid>
          </MantineDialogSection>
        )}
      </MantineDialogSections>
    </MantineModal>
  )
}
