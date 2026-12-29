import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { PopularLocationDialogView } from '@/components/admin/PopularLocationDialogView'
import { FIXTURE_LOCATIONS } from '@/stories/fixtures/admin.fixtures'

// Task 1269 — presentational View of the popular-locations add and edit dialog. It opens by prop on mount: centred `MantineModal` from
// 640px, bottom sheet below. Values come from labelled fixture data (`FIXTURE_LOCATIONS`); the callbacks keep local state. Viewport and
// locale come from the Storybook toolbar.
const meta: Meta<typeof PopularLocationDialogView> = {
  title: 'Patterns/Mantine/PopularLocationDialogView',
  component: PopularLocationDialogView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Popular-location add and edit form in `MantineModal`: the city (`MantineCombobox`, fixed when editing), the display order, the photo in its frame and the file field; Save and, when editing, Remove in the place of Cancel in the footer. Fully controlled — the container owns state, checks, upload and the server actions.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof PopularLocationDialogView>

const cities = FIXTURE_LOCATIONS.filter(l => l.type === 'city')

function DialogDemo({ isEdit = false, photoUrl, saving = false }: { isEdit?: boolean; photoUrl?: string | null; saving?: boolean }) {
  const [cityId, setCityId] = useState(isEdit ? String(cities[0].id) : '')
  const [displayOrder, setDisplayOrder] = useState(1)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  return (
    <PopularLocationDialogView
      opened
      isEdit={isEdit}
      cityOptions={cities.map(c => ({ value: String(c.id), label: c.name_al }))}
      cityId={cityId}
      onCityChange={setCityId}
      displayOrder={displayOrder}
      onDisplayOrderChange={setDisplayOrder}
      photoUrl={photoUrl}
      photoFile={photoFile}
      onPhotoSelect={setPhotoFile}
      saving={saving}
      onSave={() => {}}
      onClose={() => {}}
      onRemove={() => {}}
    />
  )
}

export const Add: Story = { render: () => <DialogDemo /> }

export const EditWithPhoto: Story = { render: () => <DialogDemo isEdit photoUrl={cities[0].image_url} /> }

export const EditWithoutPhoto: Story = { render: () => <DialogDemo isEdit /> }

export const Saving: Story = { render: () => <DialogDemo isEdit photoUrl={cities[0].image_url} saving /> }
