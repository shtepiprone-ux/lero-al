/**
 * MantineListingGalleryPattern — the photo counter keeps `main`'s solid badge (Task 1152 Revision 2).
 *
 * Owner decision O1152-17 (2026-12-07, translated: "On a photo the dark one stays"): the gallery counter sits over the
 * main photo, so it is the solid gray badge (D78-26), not the light neutral chip of rows and dialogs.
 */

import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { MantineListingGalleryPattern } from '../MantineListingGalleryPattern'

beforeAll(() => {
  // The mobile track measures its frame (`useSwipeTrackSync`); jsdom has no ResizeObserver.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  )
})

const labels = {
  close: 'Close',
  prev: 'Previous',
  next: 'Next',
  counter: (index: number, total: number) => `${index} / ${total}`,
}

describe('MantineListingGalleryPattern — the photo counter (Task 1152 O1152-17)', () => {
  it('renders the counter as the solid badge, data-variant="filled"', () => {
    const { getByText } = render(
      <MantineProvider theme={theme}>
        <MantineListingGalleryPattern
          images={[{ url: 'https://example.com/1.jpg' }, { url: 'https://example.com/2.jpg' }, { url: 'https://example.com/3.jpg' }]}
          title="Modern Apartment"
          labels={labels}
        />
      </MantineProvider>,
    )
    const badge = getByText('1 / 3').closest('.mantine-Badge-root')
    expect(badge).not.toBeNull()
    expect(badge?.getAttribute('data-variant')).toBe('filled')
  })
})

// Task 1152 Revision 4 (owner decision O1152-22, 2026-12-07, translated: "Everything in Revision 4"): the empty gallery
// takes the photo frame's 12px corners (`xl`, the frame's `bdrs="xl"`) and shows the canonical photo placeholder,
// the glyph a card without a photo shows, instead of an "expand" icon.
describe('MantineListingGalleryPattern — the empty gallery (Task 1152 Revision 4, O1152-22)', () => {
  function renderEmpty() {
    return render(
      <MantineProvider theme={theme}>
        <MantineListingGalleryPattern images={[]} title="Modern Apartment" labels={labels} />
      </MantineProvider>,
    )
  }

  it('renders the canonical media placeholder and no other icon', () => {
    const { container, getByTestId } = renderEmpty()
    const placeholder = getByTestId('media-placeholder')
    const icons = [...container.querySelectorAll('svg')]
    expect(icons).toHaveLength(1)
    expect(placeholder.contains(icons[0])).toBe(true)
  })

  it('rounds its frame with the photo frame radius, xl', () => {
    const { container } = renderEmpty()
    const frame = container.querySelector<HTMLElement>('.mantine-Paper-root')
    expect(frame).not.toBeNull()
    expect(frame?.style.getPropertyValue('--paper-radius')).toBe('var(--mantine-radius-xl)')
  })
})

// Task 1152 Revision 2 (owner decision 2026-12-07, translated: "Migrate in Revision 2"; checklist U2): the file the
// revision changes leaves Tailwind. These are the utilities `scripts/enrolled-tailwind-baseline.json` held for it.
const FORMER_UTILITIES = [
  'absolute', 'bg-muted', 'block', 'flex', 'h-10', 'h-full', 'inset-0', 'items-center', 'justify-center',
  'overflow-hidden', 'relative', 'rounded-lg', 'shrink-0', 'text-muted-foreground', 'w-10', 'w-full',
  'h-[var(--listing-gallery-h-mobile)]', 'sm:h-[var(--listing-gallery-h-tablet)]', 'md:h-[var(--listing-gallery-h-desktop)]',
]

function classTokens(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[class]')].flatMap(el => (el.getAttribute('class') ?? '').split(/\s+/))
}

describe('MantineListingGalleryPattern — no Tailwind utility (Task 1152 Revision 2, U2)', () => {
  const photos = [{ url: 'https://example.com/1.jpg' }, { url: 'https://example.com/2.jpg' }]
  it.each([
    ['the gallery with photos below sm (the swipe track)', photos, false],
    ['the gallery with photos from sm (the static photo button)', photos, true],
    ['the empty gallery', [], false],
  ])('%s renders none of the former utilities', (_name, images, fromSm) => {
    // `useMatches({ base: true, sm: false })`: every media query matching selects the `sm` branch.
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: fromSm, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })))
    const { container } = render(
      <MantineProvider theme={theme}>
        <MantineListingGalleryPattern images={images} title="Modern Apartment" labels={labels} />
      </MantineProvider>,
    )
    const tokens = classTokens(container)
    expect(tokens.length).toBeGreaterThan(0)
    for (const utility of FORMER_UTILITIES) expect(tokens, utility).not.toContain(utility)
  })
})
