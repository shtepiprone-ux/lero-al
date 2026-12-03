/**
 * NotificationCenter layout (Task 993 AC4, owner list items 14 and 8):
 *  - "Mark all as read" is a centred canonical `Button` right after the title and before the first item, and absent without unread items;
 *  - "Show all notifications" is the last element of the drawer and links to `/<locale>/notifications`;
 *  - every item is a link to `/<locale>/notifications?id=<id>`; its click calls `onClose` and marks nothing;
 *  - the seven new message keys exist in the four bundles.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import type { Notification } from '@/types/database'

const mutations = vi.hoisted(() => ({ markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn() }))
vi.mock('@/modules/notifications/lib/mutations', () => mutations)

import { NotificationCenter } from '../NotificationCenter'

function make(id: string, overrides: Partial<Notification> = {}): Notification {
  return {
    id,
    user_id: 'u1',
    type: 'marketing',
    title: `title ${id}`,
    body: `body ${id}`,
    link: '/sq/listings/flat-1',
    is_read: false,
    created_at: '2026-06-15T12:00:00.000Z',
    template_id: null,
    template_params: null,
    ...overrides,
  }
}

const UNREAD = [make('a1'), make('a2', { is_read: true })]
const ALL_READ = UNREAD.map(row => ({ ...row, is_read: true }))

beforeEach(() => {
  mutations.markNotificationRead.mockReset()
  mutations.markAllNotificationsRead.mockReset()
  mutations.markAllNotificationsRead.mockResolvedValue(undefined)
  setViewport(1024)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('NotificationCenter — "Mark all as read" (owner list item 14)', () => {
  it('a centred default Button, after the title and before the first item', () => {
    renderApp(<NotificationCenter notifications={UNREAD} onRead={() => {}} onClose={() => {}} />)
    const title = screen.getByText('Notifications')
    const button = screen.getByRole('button', { name: 'Mark all as read' })
    const firstItem = screen.getByRole('link', { name: /title a1/ })
    expect(button.getAttribute('data-variant')).toBe('default')
    // document order: title, then the button, then the first item
    expect(title.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(button.compareDocumentPosition(firstItem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // centred: its wrapper centres its content on the main axis
    const wrapper = button.parentElement as HTMLElement
    expect(wrapper.style.getPropertyValue('--group-justify')).toBe('center')
  })

  it('absent when every item is read', () => {
    renderApp(<NotificationCenter notifications={ALL_READ} onRead={() => {}} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull()
  })

  it('click marks every item read and tells the owner of the list', async () => {
    const onRead = vi.fn()
    renderApp(<NotificationCenter notifications={UNREAD} onRead={onRead} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }))
    await vi.waitFor(() => expect(onRead).toHaveBeenCalledTimes(1))
    expect(mutations.markAllNotificationsRead).toHaveBeenCalledTimes(1)
  })
})

describe('NotificationCenter — "Show all notifications" (owner list item 14)', () => {
  it('is the last element of the drawer and links to the notifications page of the language', () => {
    renderApp(<NotificationCenter notifications={UNREAD} onRead={() => {}} onClose={() => {}} />)
    const root = screen.getByTestId('notification-center')
    const link = screen.getByRole('link', { name: 'Show all notifications' })
    expect(link.getAttribute('href')).toBe('/en/notifications')
    expect(root.lastElementChild?.contains(link)).toBe(true)
    // nothing focusable follows it
    const focusable = Array.from(root.querySelectorAll('a[href], button'))
    expect(focusable[focusable.length - 1]).toBe(link)
  })

  it('is also the last element when the list is empty and nothing is unread', () => {
    renderApp(<NotificationCenter notifications={[]} onRead={() => {}} onClose={() => {}} />)
    const root = screen.getByTestId('notification-center')
    expect(screen.getByText('No notifications')).toBeInTheDocument()
    expect(root.lastElementChild?.contains(screen.getByRole('link', { name: 'Show all notifications' }))).toBe(true)
  })

  it('its click closes the drawer', () => {
    const onClose = vi.fn()
    renderApp(<NotificationCenter notifications={UNREAD} onRead={() => {}} onClose={onClose} />)
    fireEvent.click(screen.getByRole('link', { name: 'Show all notifications' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('NotificationCenter — an item opens the page on that item (owner list item 8)', () => {
  it('every item is a link to /<locale>/notifications?id=<id>, also one with no stored link', () => {
    renderApp(<NotificationCenter notifications={[...UNREAD, make('a3', { link: null })]} onRead={() => {}} onClose={() => {}} />)
    const list = screen.getByTestId('notification-center')
    for (const id of ['a1', 'a2', 'a3']) {
      expect(within(list).getByRole('link', { name: new RegExp(`title ${id}`) }).getAttribute('href')).toBe(`/en/notifications?id=${id}`)
    }
  })

  it('an unread item\'s click closes the drawer and marks nothing', () => {
    const onClose = vi.fn()
    const onRead = vi.fn()
    renderApp(<NotificationCenter notifications={UNREAD} onRead={onRead} onClose={onClose} />)
    fireEvent.click(screen.getByRole('link', { name: /title a1/ }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mutations.markNotificationRead).not.toHaveBeenCalled()
    expect(onRead).not.toHaveBeenCalled()
  })

  it('an item is a link only: no role="button" and no tab stop of its own on the row', () => {
    const { container } = renderApp(<NotificationCenter notifications={UNREAD} onRead={() => {}} onClose={() => {}} />)
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(0)
    expect(container.querySelectorAll('[tabindex="0"]')).toHaveLength(0)
  })
})

describe('the seven new message keys exist in the four bundles', () => {
  const KEYS = ['page_title', 'page_empty', 'page_not_found', 'page_error', 'page_back', 'page_open', 'show_all'] as const
  for (const locale of ['sq', 'en', 'uk', 'it']) {
    it(`${locale}: notifications.<key> is a non-empty string for each of the seven`, () => {
      const messages = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8'))
      for (const key of KEYS) {
        expect(typeof messages.notifications[key], `${locale} notifications.${key}`).toBe('string')
        expect(messages.notifications[key].trim().length, `${locale} notifications.${key}`).toBeGreaterThan(0)
      }
    })
  }
})
