// @vitest-environment node
/**
 * Task 988 R6-3 (F13): the locale layout is the language of every page under the slug, the site's and the admin's: it gives the slug's locale and the messages
 * to the provider around the children, and an unknown slug is not found. The layout's element tree is read, nothing is rendered.
 * Task 1200 AC1: it is also the ROOT layout: `<html lang>` is the slug's language, taken from the address and from no request header, for each of the four languages;
 * an unknown slug is not found before any render; no layout of `src/app` outside `api` imports `next/headers` (a request-time API in a root layout would make every
 * page dynamic).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextIntlClientProvider } from 'next-intl'

const intl = vi.hoisted(() => ({ messages: { hello: 'world' }, setRequestLocale: (() => {}) as (locale: string) => void }))
vi.mock('next-intl/server', () => ({
  getMessages: async () => intl.messages,
  setRequestLocale: (locale: string) => intl.setRequestLocale(locale),
}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('next/font/google', () => ({ Open_Sans: () => ({ variable: 'font-open-sans' }) }))

import LocaleLayout from '../layout'

type El = { type: unknown; props: { children?: unknown; [key: string]: unknown } }

beforeEach(() => {
  intl.setRequestLocale = vi.fn()
})

/** `<html>` → its `<body>` → the Mantine provider → the next-intl provider: the root layout's own frame, as the root layout of `main` built it */
async function render(locale: string, child: React.ReactNode = <p>child</p>) {
  const html = (await LocaleLayout({ children: child, params: Promise.resolve({ locale }) })) as unknown as El
  const [head, body] = html.props.children as El[]
  const [mantine, analytics, speedInsights] = body.props.children as El[]
  return { html, head, body, mantine, analytics, speedInsights, provider: mantine.props.children as El }
}

describe('LocaleLayout — the language of the slug (Task 988)', () => {
  it('gives the slug\'s locale, the messages and the children to the provider', async () => {
    const child = <p>child</p>
    const { provider } = await render('en', child)
    expect(provider.type).toBe(NextIntlClientProvider)
    expect(provider.props.locale).toBe('en')
    expect(provider.props.messages).toBe(intl.messages)
    expect(provider.props.children).toBe(child)
    expect(intl.setRequestLocale).toHaveBeenCalledWith('en')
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
    } else if (/^layout\.(tsx?|jsx?)$/.test(name)) acc.push(p)
  }
  return acc
}

describe('no layout of src/app reads the request (Task 1200 AC1)', () => {
  it('walks the layouts: the locale layout is among them (a walk that finds none proves nothing)', () => {
    const found = layouts(APP).map((p) => relative(ROOT, p).split('\\').join('/'))
    expect(found).toContain('src/app/[locale]/layout.tsx')
    expect(found).toContain('src/app/[locale]/(site)/layout.tsx')
    expect(found).not.toContain('src/app/layout.tsx')
  })

  it('no layout imports next/headers', () => {
    const offenders = layouts(APP).filter((p) => /from\s+['"]next\/headers['"]|import\(\s*['"]next\/headers['"]\s*\)|require\(\s*['"]next\/headers['"]\s*\)/.test(readFileSync(p, 'utf8')))
    expect(offenders.map((p) => relative(ROOT, p).split('\\').join('/'))).toEqual([])
  })
})
