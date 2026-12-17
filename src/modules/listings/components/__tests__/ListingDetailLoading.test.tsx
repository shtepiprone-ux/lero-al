/**
 * Task 1004 — the listing page's loading shell is the page's own layout, on Mantine.
 * AC1: the shell and `MantineListingDetailPattern sidebarFrom="lg"` get the same column rules and the same gallery height rules.
 * AC2: the shell is the canonical frame with no text and nothing to focus; the route renders it and no file holds a `className`.
 */
import React from 'react'
import type { ReactElement } from 'react'
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { readFileSync } from 'fs'
import { join } from 'path'
import { theme } from '@/design-system/mantine/theme'
import { MantineListingDetailPattern } from '@/design-system/mantine/patterns/MantineListingDetailPattern'
import ListingLoading from '@/app/[locale]/(site)/listings/[slug]/loading'
import { ListingDetailLoading } from '../ListingDetailLoading'

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})

afterEach(() => cleanup())

function inTheme(node: React.ReactNode) {
  return <MantineProvider theme={theme} env="test">{node}</MantineProvider>
}

/**
 * The responsive rules Mantine writes for an element: every `<style data-mantine-styles="inline">` tag of the container that
 * names one of the element's generated classes (`__m__-…`), with that class name taken out, so two elements of two renders compare.
 */
function rulesOf(container: HTMLElement, el: Element): string[] {
  const generated = Array.from(el.classList).filter((c) => c.startsWith('__m__-'))
  const rules: string[] = []
  for (const tag of Array.from(container.querySelectorAll('style[data-mantine-styles="inline"]'))) {
    const css = tag.textContent ?? ''
    for (const c of generated) {
      if (css.includes(`.${c}`)) rules.push(css.split(`.${c}`).join('.GENERATED'))
    }
  }
  return rules.sort()
}

/** Every inline rule of the container that sets a height from the gallery frame's height variables, class name taken out. */
function galleryHeightRules(container: HTMLElement): string[] {
  const rules: string[] = []
  for (const tag of Array.from(container.querySelectorAll('style[data-mantine-styles="inline"]'))) {
    const css = tag.textContent ?? ''
    if (!css.includes('--listing-gallery-h-')) continue
    const generated = css.match(/\.__m__-[^{\s,]+/g) ?? []
    let normalized = css
    for (const g of new Set(generated)) normalized = normalized.split(g).join('.GENERATED')
    rules.push(normalized)
  }
  return rules.sort()
}

function renderPattern() {
  return render(
    inTheme(
      <MantineListingDetailPattern
        sidebarFrom="lg"
        data={{ title: 't', price: 'p', views: 0, viewsLabel: 'v', date: 'd', publicId: '1' }}
        images={[]}
        galleryLabels={{ close: 'c', prev: 'p', next: 'n', counter: () => '' }}
        features={[]}
        descriptionTitle="d"
        amenitiesTitle="a"
        contactSlot={<div />}
      />,
    ),
  )
}

describe('ListingDetailLoading — AC1: the page\'s columns and gallery height', () => {
  it('the first and the second Grid.Col get the rules the pattern gives its columns', () => {
    const shell = render(inTheme(<ListingDetailLoading />))
    const shellCols = Array.from(shell.container.querySelectorAll('.mantine-Grid-col'))
    expect(shellCols).toHaveLength(2)
    const shellRules = shellCols.map((col) => rulesOf(shell.container, col))
    cleanup()

    const page = renderPattern()
    const pageCols = Array.from(page.container.querySelectorAll('.mantine-Grid-col'))
    expect(pageCols).toHaveLength(2)
    const pageRules = pageCols.map((col) => rulesOf(page.container, col))

    // the case fails when a rule list is empty: an empty list on both sides would compare equal and prove nothing
    expect(shellRules[0].length).toBeGreaterThan(0)
    expect(shellRules[1].length).toBeGreaterThan(0)
    expect(pageRules[0].length).toBeGreaterThan(0)
    expect(pageRules[1].length).toBeGreaterThan(0)

    expect(shellRules[0]).toEqual(pageRules[0])
    expect(shellRules[1]).toEqual(pageRules[1])
  })

  it('the gallery frame gets the height rules of the page\'s gallery frame', () => {
    const shell = render(inTheme(<ListingDetailLoading />))
    const shellHeights = galleryHeightRules(shell.container)
    cleanup()

    const page = renderPattern()
    const pageHeights = galleryHeightRules(page.container)

    expect(shellHeights.length).toBeGreaterThan(0)
    expect(pageHeights.length).toBeGreaterThan(0)
    expect(shellHeights).toEqual(pageHeights)
  })
})

describe('ListingDetailLoading — AC2: the canonical frame, no text, nothing to focus', () => {
  it('holds the frame\'s loading band, no link, button, input or tabindex, and an aria-hidden body', () => {
    const { container } = render(inTheme(<ListingDetailLoading />))
    expect(container.querySelector('nav')).toBeNull()
    expect(container.querySelector('a, button, input, select, textarea, [tabindex], [contenteditable]')).toBeNull()
    // the band of the frame (page background, bottom rule) holds one hidden skeleton line in place of the breadcrumbs
    const band = container.querySelector('[aria-hidden="true"] .mantine-Skeleton-root')
    expect(band).not.toBeNull()
    // the body: the stack that holds the grid is hidden from assistive technology
    const grid = container.querySelector('.mantine-Grid-root')
    expect(grid).not.toBeNull()
    expect(grid!.parentElement!.getAttribute('aria-hidden')).toBe('true')
  })

  it('holds no text but non-breaking spaces', () => {
    const { container } = render(inTheme(<ListingDetailLoading />))
    // the text the page shows: the container without the `<style>` tags Mantine writes into it
    const shown = container.cloneNode(true) as HTMLElement
    shown.querySelectorAll('style').forEach((style) => style.remove())
    const text = (shown.textContent ?? '').split(String.fromCharCode(160)).join('').trim()
    expect(text).toBe('')
    // the placeholders exist: the shell is not empty
    expect(container.querySelectorAll('.mantine-Skeleton-root').length).toBeGreaterThan(10)
  })

  it('the route renders exactly ListingDetailLoading', () => {
    const element = ListingLoading() as ReactElement
    expect(element.type).toBe(ListingDetailLoading)
    expect(Object.keys(element.props as object)).toEqual([])
  })

  it('neither the shell nor the route file holds a className or an HTML sink', () => {
    const root = process.cwd()
    const files = [
      join(root, 'src/modules/listings/components/ListingDetailLoading.tsx'),
      join(root, 'src/app/[locale]/(site)/listings/[slug]/loading.tsx'),
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(source.includes('className'), file).toBe(false)
      expect(source.includes('dangerouslySetInnerHTML'), file).toBe(false)
    }
  })
})
