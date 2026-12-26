import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { NotificationsPageView } from '@/modules/notifications/components/NotificationsPageView'
import { longReportRow, notificationRows, PAGE_NOW } from '../../fixtures/notifications.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 993 — canonical Mantine story for the real production `NotificationsPageView` (the body of `/<locale>/notifications`: the list column, the reading pane,
 * the pagination and the page's states). Statically imports the real component. Fixtures are labelled data (`notifications.fixture.ts`) — no Supabase, no hook mock.
 * The selected rows are read ones, so a Story never calls the server action that marks a notification read. Locale and viewport come from the Storybook toolbar:
 * ≥640 the list and the pane stand side by side, <640 one pane at a time (the pane under a Back button). One export per state, each the view alone inside the
 * Story shell, so from 640 the list column and the pane take the widths of the page (`storybook-proof.md`: states as exports).
 */
const meta: Meta<typeof NotificationsPageView> = {
  title: 'Mantine/Primitives/NotificationsPageView',
  component: NotificationsPageView,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof NotificationsPageView>

const rowsFor = (locale: string) => [longReportRow(locale), ...notificationRows(locale)]
const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

export const List: Story = {
  parameters: {
    docs: {
      description: {
        story:
          'List — nothing selected; unread rows tinted with a dot, bodies in full, pagination under the list (45 notifications, 20 per page); below 640px the list alone.',
      },
    },
  },
  render: (_args, context) => (
    <MantineStoryShell>
      <NotificationsPageView failed={false} notifications={rowsFor(localeOf(context?.globals))} total={45} page={1} perPage={20} idGiven={false} selected={null} now={PAGE_NOW} />
    </MantineStoryShell>
  ),
}

export const Selected: Story = {
  parameters: {
    docs: {
      description: {
        story: 'Selected — the full title, body and date of a read notification in the pane, an Open button for the stored link; below 640px the pane under a Back button.',
      },
    },
  },
  render: (_args, context) => {
    const rows = rowsFor(localeOf(context?.globals))
    const readRow = rows.find(row => row.is_read && row.id !== '14') ?? rows[0]
    return (
      <MantineStoryShell>
        <NotificationsPageView failed={false} notifications={rows} total={rows.length} page={1} perPage={20} idGiven selected={readRow} now={PAGE_NOW} />
      </MantineStoryShell>
    )
  },
}

export const ListingRemoved: Story = {
  parameters: {
    docs: {
      description: {
        story: 'Listing removed — the Selected pane for a notification whose listing no longer exists: the "deleted" line takes the place of the Open button; below 640px the pane under a Back button.',
      },
    },
  },
  render: (_args, context) => {
    const rows = rowsFor(localeOf(context?.globals))
    const readRow = rows.find(row => row.is_read && row.id !== '14') ?? rows[0]
    return (
      <MantineStoryShell>
        <NotificationsPageView failed={false} notifications={rows} total={rows.length} page={1} perPage={20} idGiven selected={readRow} selectedLinkGone now={PAGE_NOW} />
      </MantineStoryShell>
    )
  },
}

export const LongBody: Story = {
  parameters: {
    docs: {
      description: {
        story: 'Long body — the longest report text, shown in full in the pane (no clamp), wrapping with no horizontal scroll at 320px; the pane scrolls on its own from 640px.',
      },
    },
  },
  render: (_args, context) => {
    const rows = rowsFor(localeOf(context?.globals))
    return (
      <MantineStoryShell>
        <NotificationsPageView failed={false} notifications={rows} total={rows.length} page={1} perPage={20} idGiven selected={rows[0]} now={PAGE_NOW} />
      </MantineStoryShell>
    )
  },
}

export const NotFound: Story = {
  parameters: {
    docs: { description: { story: 'Not found — an unknown or foreign id: the pane says so, nothing is shown or marked.' } },
  },
  render: (_args, context) => {
    const rows = rowsFor(localeOf(context?.globals))
    return (
      <MantineStoryShell>
        <NotificationsPageView failed={false} notifications={rows} total={rows.length} page={1} perPage={20} idGiven selected={null} now={PAGE_NOW} />
      </MantineStoryShell>
    )
  },
}

export const Empty: Story = {
  parameters: { docs: { description: { story: 'Empty — no notifications.' } } },
  render: () => (
    <MantineStoryShell>
      <NotificationsPageView failed={false} notifications={[]} total={0} page={1} perPage={20} idGiven={false} selected={null} now={PAGE_NOW} />
    </MantineStoryShell>
  ),
}

export const Error: Story = {
  parameters: { docs: { description: { story: 'Error — the list could not be loaded.' } } },
  render: () => (
    <MantineStoryShell>
      <NotificationsPageView failed notifications={[]} total={0} page={1} perPage={20} idGiven={false} selected={null} now={PAGE_NOW} />
    </MantineStoryShell>
  ),
}
