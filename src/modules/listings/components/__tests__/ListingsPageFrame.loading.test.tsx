/**
 * Task 1004 AC3 — `ListingsPageFrame` changes only while loading: with `loading` there is no `nav` and no link and the
 * children render; without it the `nav`, its name, its links and the current crumb are as on `main`.
 */
import React from 'react'
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { ListingsPageFrame } from '../ListingsPageFrame'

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

describe('ListingsPageFrame — AC3', () => {
  it('while loading: no nav, no link, one hidden skeleton line in the band, the children are rendered', () => {
    const { container } = render(
      inTheme(
        <ListingsPageFrame loading>
          <p>body</p>
        </ListingsPageFrame>,
      ),
    )
    expect(container.querySelector('nav')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    const hidden = container.querySelector('[aria-hidden="true"] .mantine-Skeleton-root')
    expect(hidden).not.toBeNull()
    expect(screen.getByText('body')).toBeTruthy()
  })

  it('without loading: the nav, its name, its links and the current crumb are as on main', () => {
    const { container } = render(
      inTheme(
        <ListingsPageFrame
          homeHref="/en"
          homeLabel="Home"
          intermediate={[{ label: 'All listings', href: '/en/listings' }]}
          currentLabel="Flat in Tirana"
          breadcrumbAriaLabel="Breadcrumb"
        >
          <p>body</p>
        </ListingsPageFrame>,
      ),
    )
    const nav = container.querySelector('nav')
    expect(nav).not.toBeNull()
    expect(nav!.getAttribute('aria-label')).toBe('Breadcrumb')
    const links = Array.from(nav!.querySelectorAll('a'))
    expect(links.map((a) => a.textContent)).toEqual(['Home', 'All listings'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/en', '/en/listings'])
    expect(screen.getByText('Flat in Tirana').closest('a')).toBeNull()
    expect(container.querySelector('.mantine-Skeleton-root')).toBeNull()
    expect(screen.getByText('body')).toBeTruthy()
  })
})
