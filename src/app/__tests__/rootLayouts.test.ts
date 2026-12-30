// @vitest-environment node
/**
 * Task 1200 Revision 2 R2-1 (Review 1 F1): the root layout of a route is the first `layout.tsx` above its page (Next.js: "Any layout without a `layout.js` above it is a
 * root layout", and it "must define `<html>` and `<body>`"; `layout.md`). Task 1200 deleted `src/app/layout.tsx`, the one layout above `/auth/google/callback`, so `next build`
 * refused that page. Every `page.tsx` of `src/app` must therefore have a layout above it, and the first one must render the document: `<html>` itself or `RootDocument`
 * (`src/app/RootDocument.tsx`), which holds `<html lang>`, `<head>` and `<body>` once for the language layout and the `/auth/*` pages.
 * `auth/layout.tsx` is the root layout of the `/auth/*` pages: `lang="sq"` (`/auth` is outside the proxy's matcher, so no language header ever reached them: `main` gave `sq`).
 * Every value is a synthetic placeholder.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/font/google', () => ({ Open_Sans: () => ({ variable: 'font-open-sans' }) }))
// the word it returns names what was asked for: the language, the namespace and the key
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => (key: string) => `${locale}:${namespace}.${key}`,
  getMessages: async () => ({}),
  setRequestLocale: () => {},
}))

const ROOT = process.cwd()
const APP = join(ROOT, 'src', 'app')
const posix = (p: string) => relative(ROOT, p).split(sep).join('/')

/** every page file of `src/app` outside `api` and the tests */
function pages(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (p === join(APP, 'api') || name === '__tests__' || name === 'node_modules') continue
      pages(p, acc)
    } else if (/^page\.(tsx?|jsx?)$/.test(name)) acc.push(p)
  }
  return acc
}

/** the layouts above a page, the root layout first: one `layout.*` per directory from `src/app` down to the page's own */
function layoutsAbove(page: string): string[] {
  const dirs = relative(APP, join(page, '..')).split(sep).filter(Boolean)
  const found: string[] = []
  let dir = APP
  for (const next of ['', ...dirs]) {
    dir = next ? join(dir, next) : dir
    const layout = readdirSync(dir).find((n) => /^layout\.(tsx?|jsx?)$/.test(n))
    if (layout) found.push(join(dir, layout))
  }
  return found
}

describe('every page of src/app has a root layout that renders the document (Task 1200 R2-1)', () => {
  it('walks the pages: the home, the language tree, the guest tree and the Google callback are among them (a walk that finds none proves nothing)', () => {
    const found = pages(APP).map(posix)
    expect(found.length).toBeGreaterThan(10)
    expect(found).toContain('src/app/(root)/page.tsx')
    expect(found).toContain('src/app/[locale]/guest/page.tsx')
    expect(found).toContain('src/app/[locale]/(site)/page.tsx')
    expect(found).toContain('src/app/auth/google/callback/page.tsx')
  })

  it('the layout walk lists the layouts above a page, the root one first', () => {
    expect(layoutsAbove(join(APP, '(root)', 'page.tsx')).map(posix)).toEqual(['src/app/(root)/layout.tsx'])
    expect(layoutsAbove(join(APP, '[locale]', 'guest', 'page.tsx')).map(posix)).toEqual(['src/app/[locale]/layout.tsx', 'src/app/[locale]/guest/layout.tsx'])
  })

  it('the first layout above each page renders <html> or <RootDocument>', () => {
    const offenders: string[] = []
    for (const page of pages(APP)) {
      const [root] = layoutsAbove(page)
      if (!root) { offenders.push(`${posix(page)}: no layout above it`); continue }
      if (!/<html[\s>]|<RootDocument[\s>]/.test(readFileSync(root, 'utf8'))) offenders.push(`${posix(page)}: its root layout ${posix(root)} renders no document`)
    }
    expect(offenders).toEqual([])
  })

  it('RootDocument.tsx holds <html lang>, <head> and <body> once, and no request API', () => {
    const file = join(APP, 'RootDocument.tsx')
    expect(existsSync(file)).toBe(true)
    const source = readFileSync(file, 'utf8')
    // the JSX element opens its own line (a comment that names a tag does not)
    expect(source.match(/^\s*<html[\s>]/gm)).toHaveLength(1)
    expect(source.match(/^\s*<head>/gm)).toHaveLength(1)
    expect(source.match(/^\s*<body>/gm)).toHaveLength(1)
    expect(source).not.toMatch(/next\/headers/)
  })
})

type El = { type: unknown; props: { children?: unknown; [key: string]: unknown } }

describe('RootDocument — the document of main\'s root layout (Task 1200 R2-1)', () => {
  it('<html lang> is the given language; the attributes, the head and the body are those of the root layout of main', async () => {
    const { RootDocument } = await import('../RootDocument')
    const html = RootDocument({ lang: 'uk', closeLabel: 'Закрити', children: 'child' }) as unknown as El
    expect(html.type).toBe('html')
    expect(html.props.lang).toBe('uk')
    // lang, className, data-scroll-behavior, children and the one hydration attribute of main (its name is not written here: `scripts/governance/scan-ssr.mjs` reads every line)
    expect(Object.keys(html.props)).toHaveLength(5)
    expect(html.props.className).toBe('font-open-sans')
    expect(html.props['data-scroll-behavior']).toBe('smooth')
    const [head, body] = html.props.children as El[]
    expect(head.type).toBe('head')
    expect((head.props.children as El[]).filter(Boolean).map((e) => e.props.href ?? 'ColorSchemeScript')).toEqual(['ColorSchemeScript', 'https://res.cloudinary.com', 'https://res.cloudinary.com'])
    expect(body.type).toBe('body')
    const [mantine, analytics, speedInsights] = body.props.children as El[]
    expect(mantine.type).toHaveProperty('name', 'MantineRootProvider')
    expect(mantine.props.children).toBe('child')
    expect(mantine.props.closeLabel).toBe('Закрити')
    expect(analytics.type).toHaveProperty('name')
    expect(speedInsights.type).toHaveProperty('name')
  })

  it('the viewport is the one of main', async () => {
    const { viewport } = await import('../RootDocument')
    expect(viewport).toEqual({ width: 'device-width', initialScale: 1, viewportFit: 'cover' })
  })
})

describe('auth/layout.tsx — the root layout of the /auth/* pages (Task 1200 R2-1)', () => {
  it('renders RootDocument with lang="sq" around the children, and re-exports the viewport', async () => {
    const { RootDocument, viewport } = await import('../RootDocument')
    const auth = await import('../auth/layout')
    const child = 'child'
    const el = (await auth.default({ children: child })) as unknown as El
    expect(el.type).toBe(RootDocument)
    expect(el.props.lang).toBe('sq')
    // Task 1269 R3-1: the word of the pop-up messages' close button, asked for in the document's own language
    expect(el.props.closeLabel).toBe('sq:common.close')
    expect(el.props.children).toBe(child)
    expect(auth.viewport).toBe(viewport)
  })

  it('the language layout re-exports the same viewport', async () => {
    const { viewport } = await import('../RootDocument')
    const locale = await import('../[locale]/layout')
    expect(locale.viewport).toBe(viewport)
  })
})
