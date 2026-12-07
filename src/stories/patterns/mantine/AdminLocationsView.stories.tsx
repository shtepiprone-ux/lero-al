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
// Revision 1 (owner O1152-16, O1152-15 c): the search and the pages are local state too (the page reads 200 a page; `Paged` shows two a page so the
// pagination renders on five fixture rows), and an empty list is the canonical empty state with the Add action.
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
          'Location list: type `Tabs` (All / Region / City / Village / District), the search and the add button, the `AdminTable` (ID, name AL as the edit button in the link colour, name EN from `md`, type badge, the featured star of a city from `sm`; in the card the star is a 44px action), the pages (`MantinePagination`), the empty state with the Add action and the delete confirmation. The create/edit dialog is the separate `LocationFormDialogView`.',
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
  perPage = 200,
}: {
  initialLocations?: Location[]
  initialDeleteTarget?: Location | null
  deletingId?: number | null
  togglingId?: number | null
  perPage?: number
}) {
  const [locations, setLocations] = useState(initialLocations)
  const [activeType, setActiveType] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [deleteTarget, setDeleteTarget] = useState<Location | null>(initialDeleteTarget)
  // as the page: the type filter, then the search over the four names, then one page of the matches
  const term = query.trim().toLowerCase()
  const matching = locations
    .filter(l => !activeType || l.type === activeType)
    .filter(l => !term || [l.name_al, l.name_en, l.name_uk, l.name_it].some(n => n?.toLowerCase().includes(term)))
  const shown = matching.slice((page - 1) * perPage, page * perPage)
  return (
    <StoryPageGutter>
      <AdminLocationsView
        locations={shown}
        activeType={activeType}
        onTypeChange={type => { setActiveType(type); setPage(1) }}
        search={{ value: query, onChange: e => { setQuery(e.target.value); setPage(1) } }}
        page={page}
        totalPages={Math.max(1, Math.ceil(matching.length / perPage))}
        onPageChange={setPage}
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

export const Paged: Story = { render: () => <ViewDemo perPage={2} /> }

export const Toggling: Story = { render: () => <ViewDemo togglingId={FIXTURE_LOCATIONS[1].id} /> }

export const DeleteConfirm: Story = { render: () => <ViewDemo initialDeleteTarget={FIXTURE_LOCATIONS[2]} /> }

export const Deleting: Story = {
  render: () => <ViewDemo initialDeleteTarget={FIXTURE_LOCATIONS[2]} deletingId={FIXTURE_LOCATIONS[2].id} />,
}
