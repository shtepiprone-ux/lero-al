/**
 * Task 1214, AC1 [T1214-1] — every link to a user's profile in the users table and in the support tickets renders with
 * prefetching off.
 *
 * A link to a route with no `loading.js` prefetches the entire page when it enters the viewport (Next.js docs,
 * `guides/prefetching.md`), and the profile page runs `requireStaffPage` and a read of the user for each request. So a
 * table page of 25 to 100 users made one server render per user before any click. `prefetch={false}` stops it.
 *
 * The test mocks `next/link` with an element that writes the `prefetch` prop into `data-prefetch`, renders the real
 * views and collects every link to `/admin/users/<id>`.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../messages/en.json'
import { AdminUsersTableView, type AdminUser, type VerifiedAgent } from '../AdminUsersTableView'
import { AdminSupportView } from '../AdminSupportView'
import type { SupportTicketRow } from '../AdminSupportManager'
import { DEFAULT_SUPPORT_FILTERS } from '../supportFilters'

vi.mock('next/link', () => ({
  default: React.forwardRef<HTMLAnchorElement, React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean | null }>(
    function LinkStub({ href, prefetch, children, ...rest }, ref) {
      return <a ref={ref} href={href} data-prefetch={String(prefetch)} {...rest}>{children}</a>
    },
  ),
}))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
      <MantineProvider theme={theme} forceColorScheme="light">{children}</MantineProvider>
    </NextIntlClientProvider>
  )
}

const USER: AdminUser = {
  id: 'u-list-1', public_id: 101, name: 'Arta', last_name: 'Hoxha', phone: '+355690000001', role: 'user', user_type: 'buyer',
  is_verified: false, company_name: null, status: 'active', location_request: null, created_at: '2026-11-01T10:00:00Z',
}

const AGENT: VerifiedAgent = { id: 'a-ver-1', name: 'Besnik Agent', company_name: 'Besnik Homes', created_at: '2026-11-02T10:00:00Z', role: 'agent' }

const COMPLAINT: SupportTicketRow = {
  id: 'tk-1', subject: 'A complaint about a user', status: 'open', ticket_type: 'user_complaint', complaint_type: 'other', reason: 'rude messages', assigned_to: null,
  created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z',
  reporter: { id: 'u-reporter-1', name: 'Reporter One' }, reported: { id: 'u-reported-1', name: 'Reported One' }, created_by_admin: null,
}

function usersView(activeTab: 'all' | 'verified') {
  return (
    <Providers>
      <AdminUsersTableView
        users={activeTab === 'all' ? [USER] : []}
        total={1}
        page={1}
        perPage={25}
        activeRole=""
        activeTab={activeTab}
        verifiedAgents={activeTab === 'verified' ? [AGENT] : []}
        hasVerifyKey
        viewerRole="admin"
        searchValue=""
        loadingId={null}
        onNavigate={vi.fn()}
        onSearchChange={vi.fn()}
        onToggleVerified={vi.fn()}
      />
    </Providers>
  )
}

function supportView() {
  return (
    <Providers>
      <AdminSupportView
        tickets={[COMPLAINT]}
        counts={{ open: 1, in_progress: 0, resolved: 0 }}
        filters={DEFAULT_SUPPORT_FILTERS}
        onFiltersChange={vi.fn()}
        onSelect={vi.fn()}
        onNew={vi.fn()}
      />
    </Providers>
  )
}

function profileLinks(container: HTMLElement): HTMLAnchorElement[] {
  return Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href*="/admin/users/"]'))
}

describe('Task 1214 AC1 — no link to a user profile prefetches [T1214-1]', () => {
  // The counts are the empty-input guard: a view that renders fewer links than counted (or none) fails.
  it('the list tab: the card arrow, the name and the row arrow (3 links)', () => {
    const { container } = render(usersView('all'))
    const links = profileLinks(container)
    // the card arrow and the row arrow carry `user-detail-link`; the name in the list has no test id
    expect(container.querySelectorAll('a[data-testid="user-detail-link"]').length).toBe(2)
    expect(links.length).toBe(3)
    expect(links.map(a => a.getAttribute('href'))).toEqual(Array(3).fill('/en/admin/users/u-list-1'))
    expect(links.map(a => a.getAttribute('data-prefetch'))).toEqual(Array(3).fill('false'))
  })

  it('the verified tab: the row name and the card name (2 links)', () => {
    const { container } = render(usersView('verified'))
    const links = profileLinks(container)
    expect(container.querySelectorAll('a[data-testid="agent-detail-link"]').length).toBe(2)
    expect(links.length).toBe(2)
    expect(links.map(a => a.getAttribute('href'))).toEqual(Array(2).fill('/en/admin/users/a-ver-1'))
    expect(links.map(a => a.getAttribute('data-prefetch'))).toEqual(Array(2).fill('false'))
  })

  it('a complaint: the reporter and the reported user', () => {
    const { container } = render(supportView())
    const links = profileLinks(container)
    const reporter = links.filter(a => a.getAttribute('href') === '/en/admin/users/u-reporter-1')
    const reported = links.filter(a => a.getAttribute('href') === '/en/admin/users/u-reported-1')
    expect(reporter.length).toBeGreaterThanOrEqual(1)
    expect(reported.length).toBeGreaterThanOrEqual(1)
    expect(links.length).toBe(reporter.length + reported.length)
    expect(links.map(a => a.getAttribute('data-prefetch'))).toEqual(Array(links.length).fill('false'))
  })
})
