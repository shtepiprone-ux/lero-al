import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { withAdminShell } from '@/stories/_StoryAdminShell'
import { AdminPageFrame } from '@/components/admin/AdminPageFrame'
import { AdminDashboardView, type AdminDashboardViewProps } from '@/modules/admin/dashboard/components/AdminDashboardView'
import { DASHBOARD_PERIOD_NOW } from '@/stories/fixtures/dashboardPeriod.fixture'
import {
  adminDashboardAllOk,
  adminDashboardAdm02Error,
  adminDashboardAllQueuesZero,
  adminDashboardAdm09Zero,
  adminDashboardNoLocationRequests,
  adminTrendsAllOk,
  adminTrendsError,
  adminCitiesAllOk,
  adminCitiesOnlyOther,
} from '@/stories/fixtures/adminDashboard.fixtures'
import {
  activitySeriesCurrentAllOk,
  activitySeriesAllZero,
  activitySeriesFailed,
  freshnessFresh,
  freshnessStale,
  freshnessFailed,
} from '@/stories/fixtures/agentStatistics.fixtures'

// Task 853 — canonical Mantine story for the `/admin` operations dashboard (16c/GR-3a: no prior
// canonical Story renders this production component; CREATE per the kickoff's GR-3a receipt).
// Task 890, Task 1258 (GR-3a: EXTEND this same Story, no new file) — every export below composes the
// same fixtures explicitly: 847's `AdminDashboardData`, the
// platform activity series (849; the agent dashboard's own fixtures, since both read the same
// aggregate shape), the trend/city reads of `trends.ts`, and a frozen `now`.
// `AdminDashboardView` calls `useRouter()`/`usePathname()` for its own retry and period callbacks
// (791 boundary — the view owns the callbacks), so the Next.js navigation mock is required here, the
// same way `AdminShell.stories.tsx` needs it. Viewport and locale are switched via the Storybook
// toolbar (Task 799 caveat).
// GR-3b (review 1, F1): in production `/admin` renders inside `AdminShell` (`src/app/[locale]/admin/layout.tsx:7`), whose
// `MantineAppShellFoundation` has `navbarBreakpoint="lg"` (`src/components/admin/AdminShell.tsx:23`) and a fixed
// 240px navbar from 1024px. Every export therefore renders inside the real `AdminShell` (one meta decorator),
// the same way `AdminShell.stories.tsx` does — no Box, width, padding or viewport pin of this Story's own.
// GR-3d: no `StoryPageGutter` — Task 1007 (owner decision O1007-2): in production `src/app/[locale]/admin/page.tsx` renders the view inside `AdminPageFrame` (full width, the breakpoint
// gutter) and the view's root `MantineDashboardGrid` is `framed={false}` (no cap, no padding of its own), so every export renders inside the same `AdminPageFrame`.
const meta: Meta<typeof AdminDashboardView> = {
  title: 'Patterns/Mantine/AdminDashboardView',
  component: AdminDashboardView,
  tags: ['autodocs'],
  decorators: [withAdminShell],
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    nextjs: { navigation: { pathname: '/en/admin' } },
    docs: {
      description: {
        component:
          "Task 853/1258 — the `/admin` operations dashboard, compact: four statistics tiles, one metric panel (views, WhatsApp clicks, new listings, new users), the listing status and the cities as ranked lists, the work lists and the recent listings. Composes canonical patterns over 847's `AdminDashboardData`, 849's platform activity series and `trends.ts`; `src/app/[locale]/admin/page.tsx` fetches every block server-side and passes them here unchanged (the 791 server→client boundary — this component owns every callback itself).",
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof AdminDashboardView>

/** The all-ok baseline every export overrides one piece of. */
function baseProps(locale: string): AdminDashboardViewProps {
  return {
    data: adminDashboardAllOk(locale),
    activity: activitySeriesCurrentAllOk(30),
    freshness: freshnessFresh(),
    trends: adminTrendsAllOk(30),
    cities: adminCitiesAllOk(),
    locale,
    now: DASHBOARD_PERIOD_NOW,
    period: { kind: '30d' },
    periodDays: 30,
  }
}

export const Default: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} /></AdminPageFrame>
  },
}
/** R7 state — the ADM-02 query fails; every other block still renders its own data. */
export const Adm02Error: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} data={adminDashboardAdm02Error(locale)} /></AdminPageFrame>
  },
}

/** R7 state — ADM-01/02/06 are all genuinely empty (the positive empty texts, never a bare 0). */
export const AllQueuesZero: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} data={adminDashboardAllQueuesZero(locale)} /></AdminPageFrame>
  },
}

/** ADM-09 is all zero. The view has shown no visibility-check tile since Task 1258 (owner, 2026-12-27), so this
 *  renders as `Default` does; it stays while `scripts/rendered-interaction-states.json` names it. */
export const Adm09Zero: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} data={adminDashboardAdm09Zero(locale)} /></AdminPageFrame>
  },
}

/** R7 state — no location requests: the work-list row's fourth card does not render at all. */
export const NoLocationRequests: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} data={adminDashboardNoLocationRequests(locale)} /></AdminPageFrame>
  },
}

/** Task 890 R8 — the activity aggregate is stale: the chart and totals still show their data, with
 *  the stale caption, and the header's updated-at reads the last refresh (never "now"). */
export const ActivityStale: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} freshness={freshnessStale()} /></AdminPageFrame>
  },
}

/** Task 890 R8 — the series and freshness reads fail: the activity card errors with Retry and shows
 *  neither a chart of zeros nor zero totals; every other block is unaffected. */
export const ActivityError: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} activity={activitySeriesFailed()} freshness={freshnessFailed()} /></AdminPageFrame>
  },
}

/** Task 890 — the whole period has no recorded activity: the chart's empty state, and both activity totals read 0. */
export const ActivityEmptyPeriod: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} activity={activitySeriesAllZero(30)} /></AdminPageFrame>
  },
}

/** Task 890 R2 — every trend read failed (or hit the row limit): the new-listings and new-users tabs of
 *  the panel error and the three queue sparklines are left out; the queue counts themselves are unaffected. */
export const TrendsError: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} trends={adminTrendsError()} /></AdminPageFrame>
  },
}

/** Task 890 R3 — no visible listing resolves to a city: the city card shows a single "Other" row. */
export const CitiesOnlyOther: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return <AdminPageFrame><AdminDashboardView {...baseProps(locale)} cities={adminCitiesOnlyOther()} /></AdminPageFrame>
  },
}
