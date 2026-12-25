/**
 * Task 989, owner decision 2026-11-27: the "Default SEO" section of the settings holds one tab per language, and each tab holds the title and the description of
 * that language only (the eight fields one under another made the section too long). Switching the tab shows that language's values; a tab whose title is filled
 * carries a check; saving the SEO tab still sends every language. The real form is rendered with the real `en` messages.
 */
import React from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../messages/en.json'
import { FIXTURE_SETTINGS } from '@/stories/fixtures/admin.fixtures'
import { AdminSettings } from '../AdminSettings'

const mockSave = vi.fn()
vi.mock('@/modules/admin/actions', () => ({ saveSettings: (...args: unknown[]) => mockSave(...args) }))

const t = messages.admin.settings
const lang = messages.nav

function renderSeo() {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider theme={theme} env="test">
        <AdminSettings initialSettings={FIXTURE_SETTINGS} />
      </MantineProvider>
    </NextIntlClientProvider>,
  )
  fireEvent.click(screen.getByRole('tab', { name: t.tab_seo }))
}
const seoTabs = () => within(screen.getAllByRole('tablist')[1]).getAllByRole('tab')

beforeAll(() => setViewport(1280))
beforeEach(() => mockSave.mockReset().mockResolvedValue({}))
afterEach(cleanup)

// Owner, 2026-12-23: the form saved a logo address the site does not show and said "Saved"; the field now says which addresses the site shows.
describe('an image address the site does not show', () => {
  const REFUSED = 'https://example.com/logo.png'
  const BRAND = 'https://media.lero.al/general-media/logotype/logo.png'

  it.each([
    [t.tab_brand, t.field_logo_url],
    [t.tab_brand, t.field_favicon_url],
    [t.tab_seo, t.field_og_image],
  ])('%s: the field "%s" names the error, and an accepted or empty address clears it', (tab, label) => {
    renderSeo()
    fireEvent.click(screen.getByRole('tab', { name: tab }))
    const field = screen.getByLabelText(label)
    for (const accepted of [BRAND, '']) {
      fireEvent.change(field, { target: { value: REFUSED } })
      expect(field).toHaveAccessibleDescription(t.error_image_url)
      expect(field).toBeInvalid()
      fireEvent.change(field, { target: { value: accepted } })
      expect(field).not.toBeInvalid()
      expect(screen.queryByText(t.error_image_url)).toBeNull()
    }
  })
})

// Owner, 2026-12-25: the timer that takes "Saved" off the button was not cancelled when the page was left, so it fired on a page that was gone.
describe('"Saved" on the button', () => {
  const RESET_MS = 3000
  const press = async () => {
    fireEvent.click(screen.getByRole('button', { name: t.save_btn }))
    await act(async () => {})
  }
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('stays for three seconds', async () => {
    vi.useFakeTimers()
    renderSeo()
    await press()
    await act(() => vi.advanceTimersByTimeAsync(RESET_MS - 1))
    expect(screen.getByRole('button', { name: t.saved_btn })).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByRole('button', { name: t.save_btn })).toBeInTheDocument()
  })

  it.each([
    ['the page is left while it shows', false],
    ['the answer comes after the page is left', true],
  ])('no timer is left behind: %s', async (_case, late) => {
    let answer: (result: object) => void = () => {}
    mockSave.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const started = vi.spyOn(globalThis, 'setTimeout')
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    renderSeo()
    await press()
    if (late) cleanup()
    await act(async () => answer({}))
    if (!late) cleanup()
    const timers = started.mock.calls.flatMap(([, ms], call) => (ms === RESET_MS ? [started.mock.results[call].value] : []))
    expect(timers).toHaveLength(late ? 0 : 1)
    for (const timer of timers) expect(cleared).toHaveBeenCalledWith(timer)
  })
})

describe('Task 989 — the SEO section has a tab per language', () => {
  it('shows four language tabs and only the title and description of the chosen one', () => {
    renderSeo()
    expect(seoTabs().map((tab) => tab.textContent)).toEqual([lang.lang_sq, lang.lang_en, lang.lang_uk, lang.lang_it])
    expect(screen.getAllByLabelText(t.field_meta_title)).toHaveLength(1)
    expect((screen.getByLabelText(t.field_meta_title) as HTMLInputElement).value).toBe(FIXTURE_SETTINGS.meta_title_sq)
    expect((screen.getByLabelText(t.field_meta_desc) as HTMLTextAreaElement).value).toBe(FIXTURE_SETTINGS.meta_desc_sq)
    fireEvent.click(seoTabs()[1])
    expect((screen.getByLabelText(t.field_meta_title) as HTMLInputElement).value).toBe(FIXTURE_SETTINGS.meta_title_en)
    expect(screen.getByLabelText(t.field_og_image)).toBeInTheDocument()
  })

  it('a language whose title is filled carries a check on its tab', () => {
    renderSeo()
    const withCheck = seoTabs().map((tab) => tab.querySelector('svg') !== null)
    expect(withCheck).toEqual([true, true, false, false])
  })

  it('a value typed in one language stays when the tab changes, and saving sends every language', async () => {
    renderSeo()
    fireEvent.click(seoTabs()[2])
    fireEvent.change(screen.getByLabelText(t.field_meta_title), { target: { value: 'Нерухомість в Албанії' } })
    fireEvent.click(seoTabs()[0])
    fireEvent.click(seoTabs()[2])
    expect((screen.getByLabelText(t.field_meta_title) as HTMLInputElement).value).toBe('Нерухомість в Албанії')
    fireEvent.click(screen.getByRole('button', { name: t.save_btn }))
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    const [entries] = mockSave.mock.calls[0] as [Record<string, string>]
    expect(entries).toMatchObject({ meta_title_uk: 'Нерухомість в Албанії', meta_title_sq: FIXTURE_SETTINGS.meta_title_sq, meta_desc_it: '' })
    expect(Object.keys(entries).filter((key) => /^meta_(title|desc)_/.test(key)).sort()).toHaveLength(8)
  })
})
