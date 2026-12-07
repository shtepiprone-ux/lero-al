import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { AdminLocationsView } from '@/components/admin/AdminLocationsView'
import type { Location } from '@/components/admin/AdminLocationsManager'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { FIXTURE_LOCATIONS } from '@/stories/fixtures/admin.fixtures'

// Task 1152 — presentational View of `/admin/locations` (Container/Presentational split of `AdminLocationsManager`). GR-3a: CREATE — no
// Story rendered this surface. The type tabs on Mantine `Tabs`, the add button, the list on the shared `AdminTable` (cards below its
// breakpoint) and the delete confirmation in `MantineDeleteConfirmModal`. `FIXTURE_LOCATIONS` is labelled fixture data; the tab, the featured
// star and the delete are local state. Viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof AdminLocationsView> = {
  title: 'Patterns/Mantine/AdminLocationsView',
  component: AdminLocationsView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    nextjs: { navigation: { pathname: '/en/admin/locations' } },
    docs: {
      description: {
        component:
          'Location list: type `Tabs` (All / Region / City / Village / District), the add button, the `AdminTable` (ID, name AL as the edit button, name EN from `md`, type badge, the featured star of a city from `sm`) and the delete confirmation. The create/edit dialog is the separate `LocationFormDialogView`.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof AdminLocationsView>

function ViewDemo({
  initialLocations = FIXTURE_LOCATIONS,
  initialDeleteTarget = null,
  deletingId = null,
  togglingId = null,
}: {
  initialLocations?: Location[]
  initialDeleteTarget?: Location | null
  deletingId?: number | null
  togglingId?: number | null
}) {
  const [locations, setLocations] = useState(initialLocations)
  const [activeType, setActiveType] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Location | null>(initialDeleteTarget)
  const shown = activeType ? locations.filter(l => l.type === activeType) : locations
  return (
    <StoryPageGutter>
      <AdminLocationsView
        locations={shown}
        activeType={activeType}
        onTypeChange={setActiveType}
        onAdd={() => {}}
        onEdit={() => {}}
        onToggleFeatured={loc => setLocations(prev => prev.map(l => (l.id === loc.id ? { ...l, is_featured: !l.is_featured } : l)))}
        togglingId={togglingId}
        deletingId={deletingId}
        deleteTarget={deleteTarget}
        onCancelDelete={() => setDeleteTarget(null)}
        onConfirmDelete={() => {
          setLocations(prev => prev.filter(l => l.id !== deleteTarget?.id))
          setDeleteTarget(null)
        }}
      />
    </StoryPageGutter>
  )
}

export const Default: Story = { render: () => <ViewDemo /> }

export const Empty: Story = { render: () => <ViewDemo initialLocations={[]} /> }

export const Toggling: Story = { render: () => <ViewDemo togglingId={FIXTURE_LOCATIONS[1].id} /> }

export const DeleteConfirm: Story = { render: () => <ViewDemo initialDeleteTarget={FIXTURE_LOCATIONS[2]} /> }

export const Deleting: Story = {
  render: () => <ViewDemo initialDeleteTarget={FIXTURE_LOCATIONS[2]} deletingId={FIXTURE_LOCATIONS[2].id} />,
}
