// @vitest-environment node
/**
 * Security (Task 1235 AC4): `/<locale>/messages` and `/<locale>/messages/archive` show a person only their own chats.
 *  - SEC-1235-PAGE-GUEST-DENY: a guest is sent to sign-in with `next` and `session=lost` before anything is read (T3; OWASP Unvalidated_Redirects: the address is built from the locale and a fixed path);
 *  - a failed lookup of the account renders the error state and reads nothing (fail closed);
 *  - a language outside the four is a 404 before any identity or database access;
 *  - the loader gets the box of the page and the raw search parameters, and the signed-in person's id, nothing else; the answer goes to the client component as it is.
 * The REAL pages run; the identity, the loader, the translations and the client component are doubles. Every id is synthetic.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'

const state = vi.hoisted(() => ({
  viewer: { ok: true, userId: 'viewer-1', role: 'user' } as { ok: true; userId: string; role: string | null } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
  loaded: [] as Record<string, unknown>[],
  loadResult: { failed: false, chats: [], total: 0, page: 1, perPage: 30, search: '', chatGiven: false, selected: null } as Record<string, unknown>,
  redirected: null as string | null,
  clientProps: null as Record<string, unknown> | null,
}))

vi.mock('next/navigation', () => ({
  redirect: (to: string) => { state.redirected = to; throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => state.viewer }))
vi.mock('@/modules/chats/lib/messagesPage', () => ({
  loadMessagesPage: async (input: Record<string, unknown>) => { state.loaded.push(input); return state.loadResult },
}))
vi.mock('@/modules/chats/components/MessagesPageClient', () => ({
  MessagesPageClient: (props: Record<string, unknown>) => { state.clientProps = props; return <div data-testid="client" /> },
}))

// the view reads its texts from the browser's provider, which no page double gives; what matters here is that the page asks for its error state
vi.mock('@/modules/chats/components/MessagesPageView', () => ({
  MessagesPageView: (props: { failed: boolean; chats: unknown[] }) => <div>{`view:${props.failed && props.chats.length === 0 ? 'failed' : 'list'}`}</div>,
}))

import MessagesPage, { generateMetadata as messagesMetadata } from '../page'
import ArchivePage, { generateMetadata as archiveMetadata } from '../archive/page'

const PAGES = [
  ['messages', MessagesPage, 'active', '/messages'],
  ['archive', ArchivePage, 'archive', '/messages/archive'],
] as const

async function render(Page: typeof MessagesPage, search: Record<string, string | string[] | undefined> = {}, locale = 'uk') {
  const page = await Page({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(search) })
  return renderToStaticMarkup(<MantineProvider theme={theme} env="test">{page}</MantineProvider>)
}

beforeEach(() => {
  state.viewer = { ok: true, userId: 'viewer-1', role: 'user' }
  state.loaded = []
  state.loadResult = { failed: false, chats: [], total: 0, page: 1, perPage: 30, search: '', chatGiven: false, selected: null }
  state.redirected = null
  state.clientProps = null
})

describe.each(PAGES)('the %s page', (_name, Page, box, path) => {
  it('[SEC-1235-PAGE-GUEST-DENY] a guest is sent to sign-in with `next` and `session=lost`, and nothing is read', async () => {
    state.viewer = { ok: false, reason: 'unauthenticated' }
    await expect(render(Page)).rejects.toThrow('NEXT_REDIRECT')
    expect(state.redirected).toBe(`/uk/auth/login?next=${encodeURIComponent(`/uk${path}`)}&session=lost`)
    expect(state.loaded).toEqual([])
    expect(state.clientProps).toBeNull()
  })

  it('a failed lookup of the account renders the error state and reads nothing (fail closed)', async () => {
    state.viewer = { ok: false, reason: 'lookup_failed' }
    const html = await render(Page)
    expect(html).toContain('view:failed')
    expect(html).not.toContain('data-testid="client"')
    expect(state.loaded).toEqual([])
  })

  it('a language outside the four is a 404 before any identity or database access', async () => {
    await expect(render(Page, {}, 'xx')).rejects.toThrow('NEXT_NOT_FOUND')
    expect(state.loaded).toEqual([])
  })

  it('reads with the box of the page, the raw search parameters and the viewer\'s id, then hands the answer to the client component', async () => {
    state.loadResult = { ...state.loadResult, search: 'ab' }
    const html = await render(Page, { chat: 'c1', q: 'ab', page: '2' })
    expect(html).toContain('data-testid="client"')
    expect(state.loaded).toEqual([{ box, chat: 'c1', q: 'ab', page: '2', viewerId: 'viewer-1' }])
    expect(state.clientProps).toMatchObject({ box, locale: 'uk', viewerId: 'viewer-1', data: state.loadResult })
  })

  it('a page past the last one goes back to the first page of the same box, keeping the search', async () => {
    state.loadResult = { ...state.loadResult, page: 3, chats: [], total: 0, search: 'ab' }
    await expect(render(Page, { page: '3', q: 'ab' })).rejects.toThrow('NEXT_REDIRECT')
    expect(state.redirected).toBe(`/uk${path}?q=ab`)
  })

  it('an error of the read is the error state in the client component', async () => {
    state.loadResult = { failed: true }
    await render(Page)
    expect(state.clientProps).toMatchObject({ data: { failed: true } })
  })
})

describe('the titles of the pages', () => {
  it('come from the translations', async () => {
    expect(await messagesMetadata({ params: Promise.resolve({ locale: 'uk' }) })).toEqual({ title: 'title | Lero.al' })
    expect(await archiveMetadata({ params: Promise.resolve({ locale: 'uk' }) })).toEqual({ title: 'archive_title | Lero.al' })
  })
})
