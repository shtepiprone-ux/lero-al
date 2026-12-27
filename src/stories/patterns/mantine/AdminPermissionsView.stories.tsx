import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminPermissionsView } from '@/components/admin/AdminPermissionsView'
import { PERMISSION_KEYS } from '@/lib/auth/permissionKeys'
import { ADMIN_PAGE_KEYS, type AccessKey } from '@/lib/auth/adminPages'
import type { PermissionData, PermissionEvent } from '@/modules/admin/actions/permissions'
import { AdminPageFrame } from '@/components/admin/AdminPageFrame'
import { withAdminShell } from '@/stories/_StoryAdminShell'

/**
 * Task 892 — the Story moved here from `Admin/AdminPermissionsManager` (legacy component, pinned viewport). It renders
 * the real `AdminPermissionsView`; the container `AdminPermissionsManager` owns only state, the server action and toasts
 * and is proven by this Story (GR-1 container exemption). Viewport and locale come from the Storybook toolbar.
 *
 * GR-3b (Task 857): every export renders inside the real `AdminShell` and the route's `AdminPageFrame`
 * (full width, O1007-2, `src/app/[locale]/admin/permissions/page.tsx`); GR-3d: the frame is the page gutter.
 * Task 1007: the "Admin panel pages" section (one switch per admin page) is under the action keys in every export;
 * `WithPagesSection` shows some pages on, some off, and one page saving.
 */
const ACCESS_KEYS: readonly AccessKey[] = [...PERMISSION_KEYS, ...ADMIN_PAGE_KEYS]

const NONE_ALLOWED = Object.fromEntries(
  ACCESS_KEYS.map(k => [k, { allowed: false, updated_at: null, updated_by_name: null }]),
) as Record<AccessKey, PermissionData>

const ALL_ALLOWED = Object.fromEntries(
  ACCESS_KEYS.map(k => [k, { allowed: true, updated_at: '2026-06-18T10:00:00Z', updated_by_name: 'Admin User' }]),
) as Record<AccessKey, PermissionData>

const FIXTURE_PERMISSIONS: Record<AccessKey, PermissionData> = {
  ...NONE_ALLOWED,
  'reports.manage': { allowed: true, updated_at: '2026-06-18T10:00:00Z', updated_by_name: 'Admin User' },
  'listings.delete': { allowed: true, updated_at: '2026-06-17T08:00:00Z', updated_by_name: 'Admin User' },
}

/** some pages on, some off (the release switches every page on; the administrator then turns some off) */
const PAGES_PERMISSIONS: Record<AccessKey, PermissionData> = {
  ...FIXTURE_PERMISSIONS,
  'page.dashboard': { allowed: true, updated_at: '2026-06-18T10:00:00Z', updated_by_name: 'Admin User' },
  'page.listings': { allowed: true, updated_at: '2026-06-18T10:00:00Z', updated_by_name: 'Admin User' },
  'page.reports': { allowed: true, updated_at: '2026-06-17T08:00:00Z', updated_by_name: 'Admin User' },
  'page.arbitration': { allowed: true, updated_at: '2026-06-17T08:00:00Z', updated_by_name: 'Admin User' },
  'page.inquiries_support': { allowed: true, updated_at: null, updated_by_name: null },
}

/** the count the container passes (`AdminPermissionsManager`), read from the fixture, so a page added to a fixture moves its count (Task 1238 R1-3) */
const allowedPagesIn = (permissions: Record<AccessKey, PermissionData>) => ADMIN_PAGE_KEYS.filter(k => permissions[k].allowed).length

const FIXTURE_EVENTS: PermissionEvent[] = [
  {
    id: 'ev-1',
    role: 'moderator',
    permission_key: 'reports.manage',
    old_allowed: false,
    new_allowed: true,
    actor_user_id: 'admin-1',
    actor_name: 'Admin User',
    created_at: '2026-06-18T10:00:00Z',
  },
]

/** the audit log names a page key by its sidebar label (Task 1007) */
const PAGE_EVENT: PermissionEvent = {
  id: 'ev-2',
  role: 'moderator',
  permission_key: 'page.reports',
  old_allowed: false,
  new_allowed: true,
  actor_user_id: 'admin-1',
  actor_name: 'Admin User',
  created_at: '2026-06-17T08:00:00Z',
}

/** Task 988 R5-1: the page formats the dates on the server; these are Node's `en` texts at `timeZone: 'UTC'` for the fixture dates */
const DATE_TEXT: Record<string, string> = {
  '2026-06-18T10:00:00Z': 'Jun 18, 2026',
  '2026-06-17T08:00:00Z': 'Jun 17, 2026',
}

const updatedDatesOf = (permissions: Record<AccessKey, PermissionData>): Partial<Record<AccessKey, string>> =>
  Object.fromEntries(
    (Object.entries(permissions) as [AccessKey, PermissionData][])
      .filter(([, p]) => p.updated_at)
      .map(([key, p]) => [key, DATE_TEXT[p.updated_at as string]]),
  )

const EVENT_DATES: Record<string, string> = {
  'ev-1': 'Jun 18, 2026, 10:00 AM',
  'ev-2': 'Jun 17, 2026, 8:00 AM',
}

const meta: Meta<typeof AdminPermissionsView> = {
  title: 'Patterns/Mantine/AdminPermissionsView',
  component: AdminPermissionsView,
  decorators: [withAdminShell],
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    nextjs: { navigation: { pathname: '/en/admin/permissions' } },
    docs: {
      description: {
        component:
          'Admin moderator-permissions body on Mantine: count badge, administrator note, permission matrix with switches, audit log. Viewport and locale via toolbar.',
      },
    },
  },
  args: {
    permissions: FIXTURE_PERMISSIONS,
    events: FIXTURE_EVENTS,
    updatedDates: updatedDatesOf(FIXTURE_PERMISSIONS),
    eventDates: EVENT_DATES,
    allowedCount: 2,
    allowedPagesCount: allowedPagesIn(FIXTURE_PERMISSIONS),
    savingKey: null,
    onToggle: () => {},
  },
}
export default meta
type Story = StoryObj<typeof AdminPermissionsView>

const render: Story['render'] = (args) => (
  <AdminPageFrame>
    <AdminPermissionsView {...args} />
  </AdminPageFrame>
)

export const Default: Story = { render }

export const AllAllowed: Story = {
  args: { permissions: ALL_ALLOWED, updatedDates: updatedDatesOf(ALL_ALLOWED), allowedCount: PERMISSION_KEYS.length, allowedPagesCount: allowedPagesIn(ALL_ALLOWED) },
  render,
}

/** The "Admin panel pages" section: some pages on, some off, one page saving. */
export const WithPagesSection: Story = {
  args: { permissions: PAGES_PERMISSIONS, updatedDates: updatedDatesOf(PAGES_PERMISSIONS), events: [...FIXTURE_EVENTS, PAGE_EVENT], allowedCount: 2, allowedPagesCount: allowedPagesIn(PAGES_PERMISSIONS), savingKey: 'page.users' },
  render,
}

export const Saving: Story = { args: { savingKey: 'reports.manage' }, render }

export const AuditEmpty: Story = { args: { events: [] }, render }

export const AuditUnavailable: Story = { args: { events: null }, render }
