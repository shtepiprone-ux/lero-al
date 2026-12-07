import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { LocationFormDialogView, toSlug, type LocationFormValues } from '@/components/admin/LocationFormDialogView'
import type { Location } from '@/components/admin/AdminLocationsManager'
import { FIXTURE_LOCATIONS } from '@/stories/fixtures/admin.fixtures'

// Task 1152 — presentational View of the location create/edit dialog (Container/Presentational split of the legacy `LocationModal`).
// GR-3a: CREATE — no Story rendered this dialog. The dialog opens by prop on mount: centred `MantineModal` from 640px, bottom sheet below.
// Values come from labelled fixture data (`FIXTURE_LOCATIONS`); callbacks are local state (the slug follows the AL name on create, as the
// container does). Viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof LocationFormDialogView> = {
  title: 'Patterns/Mantine/LocationFormDialogView',
  component: LocationFormDialogView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Location create/edit form in `MantineModal`: the four names (AL required, EN, UK, IT), type (`MantineSelect`), slug, parent (`MantineCombobox`), and for a city the image URL with its preview and the display order; Save and, when editing, Delete in the place of Cancel in the footer. Fully controlled — the container owns state and the server actions.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof LocationFormDialogView>

const EMPTY_VALUES: LocationFormValues = {
  nameAl: '', nameEn: '', nameUk: '', nameIt: '', type: 'city', slug: '', parentId: '', imageUrl: '', displayOrder: 99,
}

function valuesOf(l: Location): LocationFormValues {
  return {
    nameAl: l.name_al,
    nameEn: l.name_en ?? '',
    nameUk: l.name_uk ?? '',
    nameIt: l.name_it ?? '',
    type: l.type,
    slug: l.slug ?? '',
    parentId: l.parent_id ? String(l.parent_id) : '',
    imageUrl: l.image_url ?? '',
    displayOrder: l.display_order ?? 99,
  }
}

function FormDemo({ location, saving = false }: { location?: Location; saving?: boolean }) {
  const t = useTranslations('admin.locations')
  // the regions and cities a location may belong to, without the location itself, as the container builds them
  const parentOptions = FIXTURE_LOCATIONS
    .filter(l => (l.type === 'region' || l.type === 'city') && l.id !== location?.id)
    .map(l => ({ value: String(l.id), label: l.name_al, description: l.type === 'region' ? t('type_region') : t('type_city') }))
  const [values, setValues] = useState<LocationFormValues>(location ? valuesOf(location) : EMPTY_VALUES)
  return (
    <LocationFormDialogView
      opened
      isEdit={!!location}
      values={values}
      onFieldChange={(field, value) =>
        setValues(prev => ({ ...prev, [field]: value, ...(field === 'nameAl' && !location && { slug: toSlug(String(value)) }) }))
      }
      parentOptions={parentOptions}
      saving={saving}
      onSubmit={() => {}}
      onClose={() => {}}
      onDelete={location ? () => {} : undefined}
    />
  )
}

export const New: Story = { render: () => <FormDemo /> }

export const EditCity: Story = { render: () => <FormDemo location={FIXTURE_LOCATIONS[1]} /> }

export const EditRegion: Story = { render: () => <FormDemo location={FIXTURE_LOCATIONS[0]} /> }

export const LongestNames: Story = { render: () => <FormDemo location={FIXTURE_LOCATIONS[3]} /> }

export const Saving: Story = { render: () => <FormDemo location={FIXTURE_LOCATIONS[1]} saving /> }
