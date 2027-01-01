// @vitest-environment node
/**
 * Task 988 R6-3 (F13): the locale layout is the language of every page under the slug, the site's and the admin's: it gives the slug's locale and the messages
 * to the provider around the children, and an unknown slug is not found. The layout's element tree is read, nothing is rendered.
 * Task 1200 AC1: it is also the ROOT layout: `<html lang>` is the slug's language, taken from the address and from no request header, for each of the four languages;
 * an unknown slug is not found before any render; no layout of `src/app` outside `api` imports `next/headers` (a request-time API in a root layout would make every
 * page dynamic). Revision 2 R2-1: the document itself (`<html>`, `<head>`, `<body>`) is `RootDocument` (`src/app/RootDocument.tsx`, tested by `src/app/__tests__/rootLayouts.test.ts`),
 * shared with `src/app/auth/layout.tsx`; this layout renders `<RootDocument lang={locale}>` around the next-intl provider, and the cases below read the document it gives.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextIntlClientProvider } from 'next-intl'

// Task 1002 AC3: the catalogue holds `storybook` and `admin`, which the public pick cuts
const intl = vi.hoisted(() => ({
  messages: { hello: 'world', storybook: { story: 'S' }, admin: { users: { avatar_x: 'A', users_new_btn: 'N' }, settings: { title: 'T' } } } as Record<string, unknown>,
  setRequestLocale: (() => {}) as (locale: string) => void,
}))
vi.mock('next-intl/server', () => ({
  getMessages: async () => intl.messages,
  setRequestLocale: (locale: string) => intl.setRequestLocale(locale),
  // the word it returns names what was asked for: the language, the namespace and the key
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => (key: string) => `${locale}:${namespace}.${key}`,
}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('next/font/google', () => ({ Open_Sans: () => ({ variable: 'font-open-sans' }) }))

import LocaleLayout from '../layout'
import { RootDocument } from '../../RootDocument'
import { publicClientMessages } from '@/i18n/clientMessages'

type El = { type: unknown; props: { children?: unknown; [key: string]: unknown } }

beforeEach(() => {
  intl.setRequestLocale = vi.fn()
})

/** the layout gives `<RootDocument lang>` around the next-intl provider (R2-1); `html` is the document that component renders: `<html>` → `<body>` → the Mantine provider → the provider */
async function render(locale: string, child: React.ReactNode = <p>child</p>) {
  const root = (await LocaleLayout({ children: child, params: Promise.resolve({ locale }) })) as unknown as El
  const html = (root.type as (props: unknown) => El)(root.props)
  const [head, body] = html.props.children as El[]
  const [mantine, analytics, speedInsights] = body.props.children as El[]
  return { root, html, head, body, mantine, analytics, speedInsights, provider: root.props.children as El }
}

describe('LocaleLayout — the language of the slug (Task 988)', () => {
  it('gives the slug\'s locale, the messages and the children to the provider', async () => {
    const child = <p>child</p>
    const { provider } = await render('en', child)
    expect(provider.type).toBe(NextIntlClientProvider)
    expect(provider.props.locale).toBe('en')
    // Task 1002 AC3: the provider gets the public pick of the catalogue, not the catalogue
    expect(provider.props.messages).toEqual(publicClientMessages(intl.messages as never))
    expect(provider.props.messages).not.toBe(intl.messages)
    expect(provider.props.messages).toEqual({ hello: 'world', admin: { users: { avatar_x: 'A' } } })
    expect(provider.props.children).toBe(child)
    expect(intl.setRequestLocale).toHaveBeenCalledWith('en')
  })

  it('the layout renders RootDocument with the slug\'s language, and the provider is its child', async () => {
    const { root, provider } = await render('it')
    expect(root.type).toBe(RootDocument)
    expect(root.props.lang).toBe('it')
    expect(provider.type).toBe(NextIntlClientProvider)
  })

  // Task 1269 R3-1: the pop-up messages stand above the translations, so the document hands their close button its word, in the slug's language
  it.each([['sq'], ['en'], ['uk'], ['it']])('gives the document the word of the close button in %s, and the document hands it to the Mantine provider', async (locale) => {
    const { root, mantine } = await render(locale)
    expect(root.props.closeLabel).toBe(`${locale}:common.close`)
    expect(mantine.props.closeLabel).toBe(`${locale}:common.close`)
  })

  it('an unknown slug is not found, before any locale is set', async () => {
    await expect(LocaleLayout({ children: <p>child</p>, params: Promise.resolve({ locale: 'xx' }) })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(intl.setRequestLocale).not.toHaveBeenCalled()
  })
})

describe('LocaleLayout — the root layout (Task 1200 AC1)', () => {
  it.each([['sq'], ['en'], ['uk'], ['it']])('<html lang> is the slug\'s language: %s', async (locale) => {
    const { html } = await render(locale)
    expect(html.type).toBe('html')
    expect(html.props.lang).toBe(locale)
  })

  it('keeps the attributes, the head and the body of the root layout of main', async () => {
    const { html, head, body, mantine, analytics, speedInsights } = await render('sq')
    expect(html.props.className).toBe('font-open-sans')
    expect(html.props['data-scroll-behavior']).toBe('smooth')
    expect(head.type).toBe('head')
    expect((head.props.children as El[]).filter(Boolean).map((e) => e.props.href ?? 'ColorSchemeScript')).toEqual(['ColorSchemeScript', 'https://res.cloudinary.com', 'https://res.cloudinary.com'])
    expect(body.type).toBe('body')
    expect(mantine.type).toHaveProperty('name', 'MantineRootProvider')
    expect(analytics.type).toHaveProperty('name')
    expect(speedInsights.type).toHaveProperty('name')
  })

  it('an unknown slug renders nothing: not found comes before the html', async () => {
    await expect(render('xx')).rejects.toThrow('NEXT_NOT_FOUND')
  })
})

// ── source scan: no layout reads the request ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const ROOT = process.cwd()
const APP = join(ROOT, 'src', 'app')
function layouts(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (p === join(APP, 'api') || name === '__tests__' || name === 'node_modules') continue
      layouts(p, acc)
    } else if (/^(layout|RootDocument)\.(tsx?|jsx?)$/.test(name)) acc.push(p)
  }
  return acc
}

describe('no layout of src/app, nor the document they render, reads the request (Task 1200 AC1)', () => {
  it('walks the layouts and the document: the locale layout is among them (a walk that finds none proves nothing)', () => {
    const found = layouts(APP).map((p) => relative(ROOT, p).split('\\').join('/'))
    expect(found).toContain('src/app/[locale]/layout.tsx')
    expect(found).toContain('src/app/[locale]/(site)/layout.tsx')
    expect(found).toContain('src/app/auth/layout.tsx')
    expect(found).toContain('src/app/RootDocument.tsx')
    expect(found).not.toContain('src/app/layout.tsx')
  })

  it('no layout and no RootDocument imports next/headers', () => {
    const offenders = layouts(APP).filter((p) => /from\s+['"]next\/headers['"]|import\(\s*['"]next\/headers['"]\s*\)|require\(\s*['"]next\/headers['"]\s*\)/.test(readFileSync(p, 'utf8')))
    expect(offenders.map((p) => relative(ROOT, p).split('\\').join('/'))).toEqual([])
  })
})
