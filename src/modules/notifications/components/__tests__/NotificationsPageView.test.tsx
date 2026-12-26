/**
 * NotificationsPageView (Task 993 AC3) — the list and the reading pane of `/<locale>/notifications`.
 *  - showing an unread item calls `markNotificationRead` once, then refreshes the page; a read item never does;
 *  - the pane and the list row show the full text (no line clamp);
 *  - "Open" uses `notificationHref` (the reader's language, a path of this site) and is absent for a link of `null` or a foreign one;
 *  - titles and bodies render as text nodes, never as markup;
 *  - the server's markup and the browser count the age from the same time (Task 1237 AC7).
 */
import React, { act } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import type { Notification } from '@/types/database'
import messages from '../../../../../messages/en.json'

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
const mutations = vi.hoisted(() => ({ markNotificationRead: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }) }))
vi.mock('@/modules/notifications/lib/mutations', () => ({ markNotificationRead: mutations.markNotificationRead, markAllNotificationsRead: vi.fn() }))

import { NotificationsPageView, type NotificationsPageViewProps } from '../NotificationsPageView'

/**
 * The `display` below 640px of the column that holds `element`: Mantine writes a responsive style prop as `.<class>{below 640px}@media(min-width: 40em){.<class>{from 640px}}`
 * in a `<style data-mantine-styles="inline">` next to the column, and jsdom has no layout to measure.
 */
function belowGateDisplay(element: HTMLElement): string | undefined {
  const column = element.closest('[class*="__m__-"]')
  const cls = Array.from(column?.classList ?? []).find((name) => name.startsWith('__m__-')) ?? ''
  const css = Array.from(document.querySelectorAll('style[data-mantine-styles="inline"]')).map((style) => style.textContent ?? '').join('')
  const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const base = new RegExp(`\\.${escaped}\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  return /display:(\w+)/.exec(base)?.[1]
}

const LONG_BODY =`${'Administratori ka hapur një ankesë lidhur me llogarinë tuaj. '.repeat(12)}FINAL-SENTENCE-OF-THE-REPORT`

function make(overrides: Partial<Notification> = {}): Notification {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: 'u1',
    type: 'support_reply',
    title: 'A report on your account',
    body: LONG_BODY,
    link: '/sq/cabinet?tab=listings',
    is_read: false,
    created_at: '2026-06-15T12:00:00.000Z',
    template_id: null,
    template_params: null,
    ...overrides,
  }
}

function view(overrides: Partial<NotificationsPageViewProps> = {}) {
  const row = make()
  const props: NotificationsPageViewProps = {
    failed: false,
    notifications: [row, make({ id: '22222222-2222-4222-8222-222222222222', title: 'Second notification', body: 'second body', is_read: true })],
    total: 2,
    page: 1,
    perPage: 20,
    idGiven: true,
    selected: row,
    now: '2026-06-15T15:00:00.000Z',
    ...overrides,
  }
  return <NotificationsPageView {...props} />
}

beforeEach(() => {
  nav.push.mockReset()
  nav.refresh.mockReset()
  mutations.markNotificationRead.mockReset()
  mutations.markNotificationRead.mockResolvedValue(undefined)
  setViewport(1024)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('NotificationsPageView — reading marks read', () => {
  it('an unread item shown in the pane calls markNotificationRead once with its id, then refreshes', async () => {
    renderApp(view())
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1))
    expect(mutations.markNotificationRead).toHaveBeenCalledTimes(1)
    expect(mutations.markNotificationRead).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111')
    expect(mutations.markNotificationRead.mock.invocationCallOrder[0]).toBeLessThan(nav.refresh.mock.invocationCallOrder[0])
  })

  it('a re-render of the same unread item does not mark it a second time', async () => {
    // the parent renders again with a fresh object for the same unread row (what a refresh that did not reach the database delivers)
    function Harness() {
      const [ticks, setTicks] = React.useState(0)
      return <><button type="button" onClick={() => setTicks(ticks + 1)}>tick</button>{view()}</>
    }
    renderApp(<Harness />)
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'tick' }))
    fireEvent.click(screen.getByRole('button', { name: 'tick' }))
    expect(mutations.markNotificationRead).toHaveBeenCalledTimes(1)
  })

  it('a read item never calls markNotificationRead and never refreshes', async () => {
    const read = make({ is_read: true })
    renderApp(view({ notifications: [read], total: 1, selected: read }))
    expect(within(await screen.findByTestId('notification-pane')).getByText(LONG_BODY)).toBeInTheDocument()
    expect(mutations.markNotificationRead).not.toHaveBeenCalled()
    expect(nav.refresh).not.toHaveBeenCalled()
  })

  it('no item selected: nothing is marked read, the list rows are links to the pane', () => {
    renderApp(view({ idGiven: false, selected: null }))
    expect(mutations.markNotificationRead).not.toHaveBeenCalled()
    const row = screen.getByRole('link', { name: /A report on your account/ })
    expect(row.getAttribute('href')).toBe('/en/notifications?id=11111111-1111-4111-8111-111111111111')
  })

  it('an unknown or foreign id (idGiven, no row): the "not found" pane and nothing marked read', () => {
    renderApp(view({ selected: null }))
    expect(screen.getByText('This notification was not found.')).toBeInTheDocument()
    expect(mutations.markNotificationRead).not.toHaveBeenCalled()
    expect(nav.refresh).not.toHaveBeenCalled()
  })
})

describe('NotificationsPageView — the full text', () => {
  // Task 993 Revision 1 (owner, 2026-12-02): `check:mobile-adaptation-contract` refuses any added `lineClamp`, so a list row shows its body in full too; no text is cut.
  it('the pane and the list row both render the full body with no clamp', () => {
    renderApp(view())
    const pane = screen.getByTestId('notification-pane')
    const full = within(pane).getByText(LONG_BODY)
    expect(full).toBeInTheDocument()
    expect(full.getAttribute('data-line-clamp')).toBeNull()
    expect(full.closest('[data-line-clamp]')).toBeNull()
    const list = screen.getByTestId('notification-list')
    const row = within(list).getAllByText(LONG_BODY)[0]
    expect(row).toBeInTheDocument()
    expect(row.getAttribute('data-line-clamp')).toBeNull()
    expect(row.closest('[data-line-clamp]')).toBeNull()
  })

  it('the pane carries the title and the date next to the body', () => {
    renderApp(view())
    const pane = screen.getByTestId('notification-pane')
    expect(within(pane).getByText('A report on your account')).toBeInTheDocument()
    expect(within(pane).getByText(/ago$/)).toBeInTheDocument()
  })

  it('text renders as text: markup in a title or body is shown, never created', () => {
    const hostile = make({ title: '<b>bold</b> title', body: '<img src=x onerror=alert(1)> body', is_read: true })
    const { container } = renderApp(view({ notifications: [hostile], total: 1, selected: hostile }))
    expect(within(screen.getByTestId('notification-pane')).getByText('<img src=x onerror=alert(1)> body')).toBeInTheDocument()
    expect(within(screen.getByTestId('notification-pane')).getByText('<b>bold</b> title')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })
})

describe('NotificationsPageView — "Open" uses notificationHref', () => {
  it('a stored path opens in the reader\'s language', () => {
    renderApp(view())
    const open = within(screen.getByTestId('notification-pane')).getByRole('link', { name: 'Open' })
    expect(open.getAttribute('href')).toBe('/en/cabinet?tab=listings')
  })

  it('a link of null: no Open', () => {
    const none = make({ link: null, is_read: true })
    renderApp(view({ notifications: [none], total: 1, selected: none }))
    expect(within(screen.getByTestId('notification-pane')).queryByRole('link', { name: 'Open' })).toBeNull()
  })

  it.each(['https://evil.com/x', 'javascript:alert(1)', '//evil.com', 'data:text/html,x'])('a foreign or script link %s: no Open', (link) => {
    const bad = make({ link, is_read: true })
    renderApp(view({ notifications: [bad], total: 1, selected: bad }))
    expect(within(screen.getByTestId('notification-pane')).queryByRole('link', { name: 'Open' })).toBeNull()
  })
})

describe('NotificationsPageView — a link to a deleted listing (Task 1108 AC5)', () => {
  const ofListing = () => make({ link: '/sq/listings/test1-mqidv5is', is_read: true })

  it('[AC5] with selectedLinkGone the pane has no Open link and says the listing was deleted', () => {
    const row = ofListing()
    renderApp(view({ notifications: [row], total: 1, selected: row, selectedLinkGone: true }))
    const pane = screen.getByTestId('notification-pane')
    expect(within(pane).queryByRole('link', { name: 'Open' })).toBeNull()
    expect(within(pane).getByText('This listing has been deleted.')).toBeInTheDocument()
  })

  it('[AC5] without it, Open renders as on main and the line is absent', () => {
    const row = ofListing()
    renderApp(view({ notifications: [row], total: 1, selected: row }))
    const pane = screen.getByTestId('notification-pane')
    expect(within(pane).getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/en/listings/test1-mqidv5is')
    expect(within(pane).queryByText('This listing has been deleted.')).toBeNull()
  })

  it('[AC5] selectedLinkGone false keeps Open', () => {
    const row = ofListing()
    renderApp(view({ notifications: [row], total: 1, selected: row, selectedLinkGone: false }))
    expect(within(screen.getByTestId('notification-pane')).getByRole('link', { name: 'Open' })).toBeInTheDocument()
  })

  it('[AC5] the key exists in the four bundles', async () => {
    for (const locale of ['sq', 'en', 'uk', 'it']) {
      const bundle = (await import(`../../../../../messages/${locale}.json`)).default as { notifications: Record<string, string> }
      expect(typeof bundle.notifications.page_listing_removed, locale).toBe('string')
      expect(bundle.notifications.page_listing_removed.length, locale).toBeGreaterThan(0)
    }
  })
})

describe('NotificationsPageView — one time for the server and the browser (Task 1237 AC7)', () => {
  afterEach(() => vi.useRealTimers())

  it('[AC7] the server markup hydrates under a clock two minutes later with the same age in the row and the pane, and React recovers from nothing', async () => {
    const serverNow = '2026-06-15T12:00:20.000Z'
    vi.setSystemTime(serverNow)
    const row = make({ is_read: true })
    const tree = (
      <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
        <MantineProvider theme={theme} env="test">{view({ notifications: [row], total: 1, selected: row, now: serverNow })}</MantineProvider>
      </NextIntlClientProvider>
    )
    const container = document.createElement('div')
    container.innerHTML = renderToString(tree)
    document.body.appendChild(container)
    const ages = () => within(container).getAllByText(/ago$/).map((element) => element.textContent)
    const recoverable: string[] = []
    let root: Root | undefined
    try {
      const serverAges = ages()
      vi.setSystemTime('2026-06-15T12:02:20.000Z')
      await act(async () => {
        root = hydrateRoot(container, tree, { onRecoverableError: (error) => { recoverable.push(String((error as Error).message)) } })
      })
      expect(recoverable).toEqual([])
      // the row of the list and the reading pane, before and after hydration
      expect(serverAges).toEqual(['less than a minute ago', 'less than a minute ago'])
      expect(ages()).toEqual(serverAges)
    } finally {
      await act(async () => root?.unmount())
      container.remove()
    }
  })
})

describe('NotificationsPageView — states and navigation', () => {
  it('failed: the error state and no list', () => {
    renderApp(view({ failed: true, notifications: [], total: 0, idGiven: false, selected: null }))
    expect(screen.getByText('Notifications could not be loaded. Try again later.')).toBeInTheDocument()
    expect(screen.queryByTestId('notification-list')).toBeNull()
  })

  it('no notifications at all: the empty state', () => {
    renderApp(view({ notifications: [], total: 0, idGiven: false, selected: null }))
    expect(screen.getByText('No notifications')).toBeInTheDocument()
  })

  it('below 640px with an item selected: the pane under Back; Back returns to the list of the same page', () => {
    setViewport(390)
    renderApp(view({ page: 2, total: 45 }))
    // Task 993 Revision 1 F6: the list is hidden below 640px by a CSS media query of its column (`display: none`), not taken out of the DOM; jsdom has no layout,
    // so the rule Mantine writes next to the column is what is read.
    expect(belowGateDisplay(screen.getByTestId('notification-list'))).toBe('none')
    expect(belowGateDisplay(screen.getByTestId('notification-pane'))).toBe('block')
    expect(screen.getByRole('button', { name: 'Back to notifications' })).toHaveClass('mantine-hidden-from-sm')
    fireEvent.click(screen.getByRole('button', { name: 'Back to notifications' }))
    expect(nav.push).toHaveBeenCalledWith('/en/notifications?page=2')
  })

  it('below 640px with nothing selected: the list alone', () => {
    setViewport(390)
    renderApp(view({ idGiven: false, selected: null }))
    expect(screen.getByTestId('notification-list')).toBeInTheDocument()
    expect(belowGateDisplay(screen.getByTestId('notification-list'))).toBe('block')
    expect(screen.queryByRole('button', { name: 'Back to notifications' })).toBeNull()
  })

  it('more than one page: the pagination goes to the chosen page', () => {
    renderApp(view({ total: 45, idGiven: false, selected: null }))
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(nav.push).toHaveBeenCalledWith('/en/notifications?page=2')
  })

  it('a unread row shows the labelled unread mark; a read row does not', () => {
    renderApp(view({ idGiven: false, selected: null }))
    const list = screen.getByTestId('notification-list')
    expect(within(list).getAllByLabelText('1 unread')).toHaveLength(1)
  })
})
