// @vitest-environment node
/**
 * Task 1002 AC3: the admin layout gives the browser the admin's own catalogue, the whole one without `storybook`, in a provider with the slug's locale around `AdminShell`
 * (the locale layout above it gives the public pick, and next-intl treats a provider's props as atomic, so this provider carries the whole set). It keeps its checks:
 * a viewer who is no staff is redirected before any messages are read. The layout's element tree is read, nothing is rendered; the identity, the settings and the shell are doubles.
 */
import React from 'react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  viewer: { ok: true, role: 'admin' } as { ok: boolean; role?: string; reason?: string },
  calls: [] as string[],
  messages: { hello: 'world', storybook: { story: 'S' }, admin: { users: { users_new_btn: 'N' }, settings: { title: 'T' } } } as Record<string, unknown>,
}))

vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
vi.mock('next-intl/server', () => ({
  setRequestLocale: (locale: string) => { state.calls.push(`setRequestLocale ${locale}`) },
  getMessages: async () => { state.calls.push('getMessages'); return state.messages },
}))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => { state.calls.push('requireViewer'); return state.viewer } }))
vi.mock('@/lib/auth/permissions', () => ({ allowedAdminPageKeys: async () => ['page.users'] }))
vi.mock('@/modules/admin/lib/settings', () => ({
  getAllSettings: async () => ({ site_name: 'Site Name' }),
  getSettings: async () => ({}),
}))
vi.mock('@/components/admin/AdminShell', () => ({ AdminShell: () => null }))

import AdminLayout from '../layout'
import { AdminShell } from '@/components/admin/AdminShell'
import { adminClientMessages } from '@/i18n/clientMessages'

type El = { type: unknown; props: { children?: unknown; [key: string]: unknown } }

beforeEach(() => {
  state.viewer = { ok: true, role: 'admin' }
  state.calls = []
})

async function render(locale = 'uk', child: React.ReactNode = <p>child</p>) {
  return (await AdminLayout({ children: child, params: Promise.resolve({ locale }) })) as unknown as El
}

describe('AdminLayout — the admin catalogue (Task 1002 AC3)', () => {
  it.each(['admin', 'moderator'])('a %s gets the admin pick in a provider with the slug\'s locale around the shell', async (role) => {
    state.viewer = { ok: true, role }
    const child = <p>child</p>
    const provider = await render('it', child)
    expect(provider.type).toBe(NextIntlClientProvider)
    expect(provider.props.locale).toBe('it')
    expect(provider.props.messages).toEqual(adminClientMessages(state.messages as never))
    expect(provider.props.messages).toEqual({ hello: 'world', admin: state.messages.admin })
    expect(provider.props.messages).not.toBe(state.messages)
    const shell = provider.props.children as El
    expect(shell.type).toBe(AdminShell)
    expect(shell.props.locale).toBe('it')
    expect(shell.props.siteName).toBe('Site Name')
    expect(Array.isArray(shell.props.allowedPaths)).toBe(true)
    expect(shell.props.children).toBe(child)
  })

  it('the messages are read after the viewer check, and the locale is set first', async () => {
    await render('sq')
    expect(state.calls).toEqual(['setRequestLocale sq', 'requireViewer', 'getMessages'])
  })

  it('a visitor who is not signed in is redirected to the login before any messages are read', async () => {
    state.viewer = { ok: false, reason: 'unauthenticated' }
    await expect(render('uk')).rejects.toThrow('NEXT_REDIRECT /uk/auth/login?next=%2Fuk%2Fadmin&session=lost')
    expect(state.calls).not.toContain('getMessages')
  })

  it.each([
    [{ ok: true, role: 'user' }],
    [{ ok: true, role: 'agent' }],
    [{ ok: false, reason: 'blocked' }],
  ])('a viewer who is no staff (%j) is redirected to the site before any messages are read', async (viewer) => {
    state.viewer = viewer
    await expect(render('en')).rejects.toThrow('NEXT_REDIRECT /en')
    expect(state.calls).not.toContain('getMessages')
  })

  it('an unknown slug is not found before the viewer or the messages are read', async () => {
    await expect(render('xx')).rejects.toThrow('NEXT_NOT_FOUND')
    expect(state.calls).toEqual([])
  })
})
