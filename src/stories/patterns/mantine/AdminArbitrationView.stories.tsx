import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { AdminArbitrationView } from '@/components/admin/AdminArbitrationView'
import type { ArbitrationRow } from '@/components/admin/AdminArbitrationManager'
import { AdminPageFrame } from '@/components/admin/AdminPageFrame'
import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'
import { withAdminShell } from '@/stories/_StoryAdminShell'

// Task 1238 — presentational View of the `/admin/arbitration` list: status tabs with counts, the chat ID field and the shared `AdminTable` (cards below 768px). The chat of a row is the
// separate `ArbitrationDetailDialogView`. The rows are labelled fixture data; the tab and the typed ID are local state. Viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof AdminArbitrationView> = {
  title: 'Patterns/Mantine/AdminArbitrationView',
  component: AdminArbitrationView,
  decorators: [withAdminShell],
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    nextjs: { navigation: { pathname: '/en/admin/arbitration' } },
  },
}
export default meta
type Story = StoryObj<typeof AdminArbitrationView>

// Fixture data (labelled): two open, one under review, one finished.
const BASE: ArbitrationRow = {
  id: 'a-1',
  chatId: '33333333-3333-4333-8333-333333333331',
  status: 'open',
  listingTitle: 'Apartament 2+1 në Tiranë',
  visitorName: 'Blerina Hoxha',
  ownerName: 'Agim Krasniqi',
  startedBy: 'visitor',
  createdAt: '2026-07-28T10:30:00Z',
}
const FIXTURE_ROWS: ArbitrationRow[] = [
  BASE,
  { ...BASE, id: 'a-2', chatId: '33333333-3333-4333-8333-333333333332', listingTitle: 'Vila me pishinë në Durrës — përballë plazhit, me kopsht të madh dhe garazh për dy makina', ownerName: null, createdAt: '2026-07-27T08:00:00Z' },
  { ...BASE, id: 'a-3', status: 'in_review', listingTitle: 'Studio në Vlorë', startedBy: 'owner', createdAt: '2026-07-25T16:10:00Z' },
  { ...BASE, id: 'a-4', status: 'done', listingTitle: 'Tokë / Truall Vlorë', createdAt: '2026-07-20T12:00:00Z' },
]

function ViewDemo({ initialFilter = 'open', rows = FIXTURE_ROWS, initialSearch = '', searching = false, notFound = false }: { initialFilter?: ArbitrationStatusValue; rows?: ArbitrationRow[]; initialSearch?: string; searching?: boolean; notFound?: boolean }) {
  const [filter, setFilter] = useState<ArbitrationStatusValue>(initialFilter)
  const [search, setSearch] = useState(initialSearch)
  const counts: Record<ArbitrationStatusValue, number> = { open: 0, in_review: 0, done: 0 }
  for (const row of rows) counts[row.status] += 1
  return (
    <AdminPageFrame>
      <AdminArbitrationView
        rows={rows.filter((row) => row.status === filter)}
        filter={filter}
        counts={counts}
        onFilterChange={setFilter}
        onSelect={() => {}}
        searchValue={search}
        onSearchChange={setSearch}
        onSearch={() => {}}
        searching={searching}
        notFound={notFound}
        now="2026-07-30T00:00:00.000Z"
      />
    </AdminPageFrame>
  )
}

export const Default: Story = { render: () => <ViewDemo /> }
export const UnderReview: Story = { render: () => <ViewDemo initialFilter="in_review" /> }
export const Empty: Story = { render: () => <ViewDemo rows={[]} /> }
export const Searching: Story = { render: () => <ViewDemo initialSearch={BASE.chatId} searching /> }
/** the typed ID found no chat: the field says so and keeps the text */
export const NotFound: Story = { render: () => <ViewDemo initialSearch="3333-unknown" notFound /> }
