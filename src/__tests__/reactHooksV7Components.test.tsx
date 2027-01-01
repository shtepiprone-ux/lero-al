/**
 * Task 953 (AC3), components and hooks of the findings list that had no test of their own: the behaviour the React Compiler rules touched, pinned BEFORE the
 * findings were fixed and kept green after. The real component renders with the real `en` messages; only the server actions, the router, the toast and the
 * network are doubles. Assertions are on what a person sees or a caller receives.
 */
import React from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { toast } from '@/lib/toast'
import messages from '../../messages/en.json'
import ukMessages from '../../messages/uk.json'

const state = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  searchParams: new URLSearchParams(),
  searchUsers: vi.fn(),
  submitContact: vi.fn(),
  updateLastViewed: vi.fn(),
  updateFrequency: vi.fn(),
  updateNotify: vi.fn(),
  deleteSearch: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.push, refresh: state.refresh, replace: vi.fn() }),
  usePathname: () => '/en/test',
  useSearchParams: () => state.searchParams,
}))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/modules/admin/actions', () => ({
  createPage: vi.fn(), updatePage: vi.fn(), deletePage: vi.fn(),
  createLocation: vi.fn(), updateLocation: vi.fn(), deleteLocation: vi.fn(), toggleLocationFeatured: vi.fn(),
  searchUsersForPicker: (...args: unknown[]) => state.searchUsers(...args),
}))
vi.mock('@/modules/contacts/actions', () => ({ submitContactInquiry: (...args: unknown[]) => state.submitContact(...args) }))
vi.mock('@/modules/cabinet/actions', () => ({
  updateLastViewed: (...args: unknown[]) => state.updateLastViewed(...args),
  deleteSavedSearch: (...args: unknown[]) => state.deleteSearch(...args), updateSavedSearchNotify: (...args: unknown[]) => state.updateNotify(...args), updateSavedSearchFrequency: (...args: unknown[]) => state.updateFrequency(...args), deleteAllSavedSearches: vi.fn(),
}))

vi.mock('@/hooks/useExchangeRate', () => ({ useExchangeRate: () => ({ rates: null, rate: null, loading: false }) }))
vi.mock('@/hooks/usePropertyTypes', () => ({ usePropertyTypes: () => ({ propertyTypes: [], loading: false }) }))
vi.mock('@/modules/currency/hooks/useCurrencies', () => ({ useCurrencies: () => ({ currencies: [], loading: false }) }))

import { AdminLegalManager } from '@/components/admin/AdminLegalManager'
import { AdminLocationsManager, type Location } from '@/components/admin/AdminLocationsManager'
import { UserPickerField } from '@/components/admin/UserPickerField'
import { SavedSearchesTab } from '@/modules/cabinet/components/SavedSearchesTab'
import { ListingBackButton } from '@/modules/listings/components/ListingBackButton'
import { ContactForm } from '@/modules/contacts/components/ContactForm'
import { useHomepageFilters } from '@/components/shared/useHomepageFilters'
import type { SavedSearch } from '@/types/database'

beforeEach(() => {
  state.searchParams = new URLSearchParams()
  state.push.mockReset()
  state.searchUsers.mockReset()
  state.submitContact.mockReset()
  state.updateLastViewed.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
  Element.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  window.sessionStorage.clear()
})
// setup.ts installs the guarded `fetch` with vi.stubGlobal; unstubbing my own stubs would drop it too, so it is put back.
const guardedFetch = global.fetch
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('fetch', guardedFetch)
})

const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <MantineProvider theme={theme} env="test">{node}</MantineProvider>
  </NextIntlClientProvider>
)

// ── src/components/admin/AdminLegalManager.tsx (set-state-in-effect) ─────────────────────────────────────────────────────────────

describe('AdminLegalManager', () => {
  const page = (id: number, title: string) => ({ id, title, slug: `slug-${id}`, is_published: true, content: {}, updated_at: '2026-09-27T14:30:00.000Z' })

  it('shows the pages it was given and replaces them when the server sends a new list', () => {
    const view = render(wrap(<AdminLegalManager pages={[page(1, 'Terms of use'), page(2, 'Privacy policy')]} />))
    expect(screen.getByText('Terms of use')).toBeInTheDocument()
    expect(screen.getByText('Privacy policy')).toBeInTheDocument()
    view.rerender(wrap(<AdminLegalManager pages={[page(2, 'Privacy policy')]} />))
    expect(screen.queryByText('Terms of use')).toBeNull()
    expect(screen.getByText('Privacy policy')).toBeInTheDocument()
  })

  it('shows the empty state when the server sends no pages', () => {
    const view = render(wrap(<AdminLegalManager pages={[page(1, 'Terms of use')]} />))
    view.rerender(wrap(<AdminLegalManager pages={[]} />))
    expect(screen.getByText(messages.admin.legal.empty_text)).toBeInTheDocument()
  })
})

// ── src/components/admin/AdminLocationsManager.tsx (set-state-in-effect) ─────────────────────────────────────────────────────────

describe('AdminLocationsManager', () => {
  const loc = (id: number, name: string): Location => ({ id, name_al: name, name_en: null, type: 'city', slug: `l-${id}` })

  it('shows the locations it was given and replaces them when the server sends a new list', () => {
    // Task 1152 (owner, 2026-12-07): the list is the shared AdminTable, which renders the table and the cards together and shows one by CSS, so a name is found in both
    const view = render(wrap(<AdminLocationsManager locations={[loc(1, 'Tirana'), loc(2, 'Durres')]} parents={[]} activeType="" />))
    expect(screen.getAllByText('Tirana').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Durres').length).toBeGreaterThan(0)
    view.rerender(wrap(<AdminLocationsManager locations={[loc(2, 'Durres'), loc(3, 'Vlore')]} parents={[]} activeType="" />))
    expect(screen.queryAllByText('Tirana')).toHaveLength(0)
    expect(screen.getAllByText('Vlore').length).toBeGreaterThan(0)
  })

  it('shows "nothing found" when the server sends no locations', () => {
    const view = render(wrap(<AdminLocationsManager locations={[loc(1, 'Tirana')]} parents={[]} activeType="" />))
    view.rerender(wrap(<AdminLocationsManager locations={[]} parents={[]} activeType="" />))
    expect(screen.getByText(messages.admin.locations.nothing_found)).toBeInTheDocument()
  })
})

// ── src/components/admin/UserPickerField.tsx (set-state-in-effect) ───────────────────────────────────────────────────────────────

describe('UserPickerField', () => {
  const USER = { id: 'a1', name: 'Agim', last_name: 'Krasniqi', phone: null, role: 'agent', status: 'active', company_name: null }

  function mountPicker(onChange = vi.fn()) {
    render(wrap(<UserPickerField label="Reporter" icon="user" value={null} onChange={onChange} placeholder="Search a user" />))
    return { onChange, input: () => screen.getByPlaceholderText('Search a user') }
  }

  it('searches after 300 ms for two or more characters and lists the answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    state.searchUsers.mockResolvedValue([USER])
    const { input } = mountPicker()
    fireEvent.change(input(), { target: { value: 'a' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(state.searchUsers).not.toHaveBeenCalled()
    fireEvent.change(input(), { target: { value: 'ag' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    expect(state.searchUsers).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    expect(state.searchUsers).toHaveBeenCalledWith('ag')
    expect(await screen.findByRole('option', { name: /Agim Krasniqi/ })).toBeInTheDocument()
  })

  it('selects a result and clears the list', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    state.searchUsers.mockResolvedValue([USER])
    const { input, onChange } = mountPicker()
    fireEvent.change(input(), { target: { value: 'ag' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    fireEvent.click(await screen.findByRole('option', { name: /Agim Krasniqi/ }))
    expect(onChange).toHaveBeenCalledWith(USER)
    expect(screen.queryByRole('option', { name: /Agim Krasniqi/ })).toBeNull()
  })

  it('drops the list when the query is shortened below two characters', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    state.searchUsers.mockResolvedValue([USER])
    const { input } = mountPicker()
    fireEvent.change(input(), { target: { value: 'ag' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(await screen.findByRole('option', { name: /Agim Krasniqi/ })).toBeInTheDocument()
    fireEvent.change(input(), { target: { value: 'a' } })
    expect(screen.queryByRole('option', { name: /Agim Krasniqi/ })).toBeNull()
  })
})

// ── src/modules/cabinet/components/SavedSearchesTab.tsx (set-state-in-effect) ────────────────────────────────────────────────────

describe('SavedSearchesTab', () => {
  const search = (id: string, name: string, newCount = 0): SavedSearch => ({
    id, user_id: 'u1', name, filters: {}, filters_hash: null, notify_email: false, notify_frequency: 'daily', last_checked_at: null, last_viewed_at: null,
    email_checked_at: '2026-09-27T14:30:00.000Z', new_count: newCount, updated_at: '2026-09-27T14:30:00.000Z', created_at: '2026-09-27T14:30:00.000Z',
  })

  it('shows the searches it was given and replaces them when the server sends a new list', () => {
    const view = render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana'), search('s2', 'Houses in Durres')]} />))
    expect(screen.getByText('Flats in Tirana')).toBeInTheDocument()
    view.rerender(wrap(<SavedSearchesTab savedSearches={[search('s2', 'Houses in Durres')]} />))
    expect(screen.queryByText('Flats in Tirana')).toBeNull()
    expect(screen.getByText('Houses in Durres')).toBeInTheDocument()
    view.rerender(wrap(<SavedSearchesTab savedSearches={[]} />))
    expect(screen.getByText(messages.saved_search.empty_state)).toBeInTheDocument()
  })

  // The card's actions button (owner, 2026-12-28): e-mail switch, frequency and delete live behind it.
  const openActions = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: messages.saved_search.actions_label.replace('{name}', name) })) })
  }

  it('opening a search goes to its listings, clears its "new" badge at once and keeps it cleared while the server list is the same one', async () => {
    const searches = [{ ...search('s1', 'Flats in Tirana', 3), filters: { listingType: 'sale' } }]
    const view = render(wrap(<SavedSearchesTab savedSearches={searches} />))
    expect(screen.getByText(/3/, { selector: 'span' })).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Flats in Tirana' })
    expect(link).toHaveAttribute('href', '/en/listings?type=sale')
    link.addEventListener('click', event => event.preventDefault())
    await act(async () => { fireEvent.click(link) })
    expect(state.updateLastViewed).toHaveBeenCalledWith('s1')
    view.rerender(wrap(<SavedSearchesTab savedSearches={searches} />))
    expect(screen.queryByText(/3 new/i)).toBeNull()
  })

  it('the card has one link for the whole of it and no other "open" or "delete" button on it', () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /open search/i })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: messages.saved_search.delete_search })).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  // The actions menu: one choice for the e-mails, the current one marked, and delete under it
  const choose = async (label: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: label })) })
  }
  const choices = () => [
    messages.saved_search.email_off, messages.saved_search.frequency_instant, messages.saved_search.frequency_daily, messages.saved_search.frequency_weekly,
  ]
  const current = () => choices().filter(label => screen.getByRole('menuitem', { name: label }).getAttribute('aria-current') === 'true')

  it('the actions button opens one choice of e-mails with the current one marked, and does not open the search', async () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    expect(state.updateLastViewed).not.toHaveBeenCalled()
    expect(screen.getByText(messages.cabinet.notify_on_email)).toBeInTheDocument()
    expect(current()).toEqual([messages.saved_search.email_off])
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('choosing a frequency while e-mails are off turns them on with that frequency', async () => {
    state.updateNotify.mockResolvedValue({})
    state.updateFrequency.mockResolvedValue({})
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.frequency_weekly)
    expect(state.updateNotify).toHaveBeenCalledWith('s1', true)
    expect(state.updateFrequency).toHaveBeenCalledWith('s1', 'weekly')
    await openActions('Flats in Tirana')
    expect(current()).toEqual([messages.saved_search.frequency_weekly])
  })

  it('choosing "off" turns the e-mails off and leaves the frequency', async () => {
    state.updateNotify.mockResolvedValue({})
    state.updateFrequency.mockClear()
    render(wrap(<SavedSearchesTab savedSearches={[{ ...search('s1', 'Flats in Tirana'), notify_email: true }]} />))
    await openActions('Flats in Tirana')
    expect(current()).toEqual([messages.saved_search.frequency_daily])
    await choose(messages.saved_search.email_off)
    expect(state.updateNotify).toHaveBeenCalledWith('s1', false)
    expect(state.updateFrequency).not.toHaveBeenCalled()
    await openActions('Flats in Tirana')
    expect(current()).toEqual([messages.saved_search.email_off])
  })

  it('a refused change keeps the old choice marked', async () => {
    state.updateNotify.mockResolvedValue({ error: 'refused' })
    state.updateFrequency.mockClear()
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.frequency_instant)
    expect(state.updateFrequency).not.toHaveBeenCalled()
    await openActions('Flats in Tirana')
    expect(current()).toEqual([messages.saved_search.email_off])
  })

  // Owner, 2026-12-28: one search is deleted only after a confirmation
  const confirmDialog = () => screen.findByRole('dialog', { name: 'Delete the search "Flats in Tirana"?' })

  it('delete in the menu asks first, and the confirmation removes the search', async () => {
    state.deleteSearch.mockClear()
    state.deleteSearch.mockResolvedValue({})
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.delete_search)
    const dialog = await confirmDialog()
    expect(state.deleteSearch).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: messages.cabinet.delete })) })
    expect(state.deleteSearch).toHaveBeenCalledWith('s1')
    expect(screen.getByText(messages.saved_search.empty_state)).toBeInTheDocument()
  })

  it('cancelling the confirmation keeps the search', async () => {
    state.deleteSearch.mockClear()
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.delete_search)
    const dialog = await confirmDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: messages.saved_search.cancel })) })
    expect(state.deleteSearch).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: 'Flats in Tirana' })).toBeInTheDocument()
  })

  // Task 1269 R2-3: red.6, the shade `red` resolves to, is under 4.5:1 on the light red hover (WCAG 1.4.3)
  it('the words of delete in the menu have the darker red', async () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    expect(screen.getByRole('menuitem', { name: messages.saved_search.delete_search }).style.color).toBe('var(--mantine-color-red-7)')
  })

  // Owner, 2026-12-28: a search whose e-mails are on says so on its card
  const cardsText = () => [...document.querySelectorAll('article')]

  it('shows an envelope and how often on a search with e-mails on, and neither on one with them off', () => {
    render(wrap(<SavedSearchesTab savedSearches={[{ ...search('s1', 'Flats in Tirana'), notify_email: true, notify_frequency: 'weekly' } as unknown as SavedSearch, search('s2', 'Houses in Durres')]} />))
    const [on, off] = cardsText()
    expect(on).toHaveTextContent(`${messages.cabinet.notify_on_email}: ${messages.saved_search.frequency_weekly}`)
    expect(on.querySelector('svg.lucide-mail')).toHaveAttribute('aria-hidden', 'true')
    expect(off.querySelector('svg.lucide-mail')).toBeNull()
  })

  it('the envelope follows the choice made in the menu', async () => {
    state.updateNotify.mockResolvedValue({})
    state.updateFrequency.mockResolvedValue({})
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.frequency_instant)
    expect(cardsText()[0]).toHaveTextContent(`${messages.cabinet.notify_on_email}: ${messages.saved_search.frequency_instant}`)
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.email_off)
    expect(cardsText()[0].querySelector('svg.lucide-mail')).toBeNull()
  })

  // APG, dialog: focus returns to what opened the dialog, or to another logical element when that no longer exists
  const actionsOf = (name: string) => screen.getByRole('button', { name: `Actions for ${name}` })

  it('cancelling gives the focus back to the actions button of that card', async () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana'), search('s2', 'Houses in Durres')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.delete_search)
    const dialog = await confirmDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: messages.saved_search.cancel })) })
    await waitFor(() => expect(document.activeElement).toBe(actionsOf('Flats in Tirana')))
  })

  it('after a deletion the focus goes to the actions button of the next card', async () => {
    state.deleteSearch.mockResolvedValue({})
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana'), search('s2', 'Houses in Durres')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.delete_search)
    const dialog = await confirmDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: messages.cabinet.delete })) })
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Flats in Tirana' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(actionsOf('Houses in Durres')))
  })

  it('after the last search is deleted the focus goes to the empty state, not to the page body', async () => {
    state.deleteSearch.mockResolvedValue({})
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.delete_search)
    const dialog = await confirmDialog()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: messages.cabinet.delete })) })
    await waitFor(() => expect(document.activeElement).toHaveClass('saved-searches-tab'))
    expect(document.activeElement).toHaveTextContent(messages.saved_search.empty_state)
  })

  // Cases a card has to hold: many filters, no filters, and a choice that changes nothing visible on the card
  const searchWith = (filters: Record<string, unknown>) => ({ ...search('s1', 'Flats in Tirana'), filters }) as unknown as SavedSearch

  const places = [{ id: 38, name_al: 'Berat' }]
  const line = (...parts: string[]) => parts.join(' · ')

  it('writes the three main criteria and counts the other filters after them, with words for a screen reader', () => {
    render(wrap(<SavedSearchesTab locations={places} savedSearches={[searchWith({
      listingType: 'sale', propertyType: 'apartment', locationId: 38, priceMax: 90000, rooms: [2], areaMin: 40, floorMin: 2, condition: ['new', 'good'],
    })]} />))
    // price, rooms, area, floor and condition: one for each control, however many values it holds
    const count = screen.getByText('+5')
    expect(count.parentElement).toHaveTextContent(line(messages.listing.sale, messages.listing.property_type_apartment, 'Berat'))
    expect(count).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('5 more filters')).toBeInTheDocument()
  })

  it('gives a free place among the three to the next criterion', () => {
    render(wrap(<SavedSearchesTab savedSearches={[searchWith({ listingType: 'sale', priceMax: 90000, rooms: [2], areaMin: 40 })]} />))
    expect(screen.getByText('+1').parentElement).toHaveTextContent(line(messages.listing.sale, '<90,000', `${messages.common.rooms_label}: 2`))
  })

  it('writes no count when there is nothing more', () => {
    render(wrap(<SavedSearchesTab savedSearches={[searchWith({ listingType: 'sale', priceMax: 90000 })]} />))
    expect(screen.queryByText(/more filter|^\+\d/)).toBeNull()
  })

  it('names the number of filters when none of them has words on the card, a place that is gone among them', () => {
    render(wrap(<SavedSearchesTab savedSearches={[searchWith({ floorMin: 2, floorsTotalMax: 9, yearBuiltMin: 2000, heating: ['central'], offerType: 'owner', layoutFeatures: [], locationId: 77 })]} />))
    expect(screen.getByText('6 more filters')).toBeInTheDocument()
    expect(screen.queryByText('+6')).toBeNull()
  })

  // Task 1272: a floor bound of 0 is a filter of its own, so the card counts it
  it.each([[{ floorMin: 0 }], [{ floorMax: 0 }]])('counts the floor bound of %j', (floor) => {
    render(wrap(<SavedSearchesTab savedSearches={[searchWith(floor)]} />))
    expect(screen.getByText('1 more filter')).toBeInTheDocument()
  })

  // Task 1272: the question of "delete all" names how many searches it takes, and one is one
  it('counts the searches in the question of delete all', async () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: messages.saved_search.delete_all })) })
    expect(screen.getByText('1 Saved Search')).toBeInTheDocument()
  })

  // Owner, 2026-12-28: the day a search was saved is not on the card
  it('writes no date, and no empty foot on a search with nothing new', () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana'), search('s2', 'Houses in Durres', 2)]} />))
    expect(document.querySelector('article time')).toBeNull()
    const [quiet, fresh] = [...document.querySelectorAll('article')]
    expect(quiet.querySelector('.mantine-Badge-root')).toBeNull()
    expect(fresh.querySelector('.mantine-Badge-root')).not.toBeNull()
  })

  it('says that a search with no filter takes every listing', () => {
    render(wrap(<SavedSearchesTab savedSearches={[searchWith({})]} />))
    expect(screen.getByText(messages.saved_search.all_listings)).toBeInTheDocument()
  })

  // Task 1269 Revision 1 (F8): the card writes its name and its three criteria in full and grows with them
  it('cuts neither a long name nor three long criteria to a number of lines', () => {
    const name = 'Apartamentemeballkonepamjengadetineqenderteqytetitmetedrejtaparkimiperdyvetura'
    const longPlace = [{ id: 38, name_al: 'Fshati turistik i ri pranë bregdetit të Jonit në jug të Sarandës' }]
    render(wrap(<SavedSearchesTab locations={longPlace} savedSearches={[{ ...searchWith({ propertyType: 'apartment', locationId: 38, priceMin: 1000000, priceMax: 999999999 }), name }]} />))
    expect(screen.getByRole('link', { name })).not.toHaveAttribute('data-line-clamp')
    expect(document.querySelector('article [data-line-clamp]')).toBeNull()
  })

  it('confirms a choice of e-mails, which the card itself does not show', async () => {
    state.updateNotify.mockResolvedValue({})
    vi.mocked(toast.success).mockClear()
    render(wrap(<SavedSearchesTab savedSearches={[{ ...search('s1', 'Flats in Tirana'), notify_email: true }]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.email_off)
    expect(toast.success).toHaveBeenCalledWith(messages.saved_search.email_updated)
  })

  it('says when a choice of e-mails was not saved', async () => {
    state.updateNotify.mockResolvedValue({ error: 'refused' })
    vi.mocked(toast.error).mockClear()
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await openActions('Flats in Tirana')
    await choose(messages.saved_search.frequency_daily)
    expect(toast.error).toHaveBeenCalledWith(messages.cabinet.error_saving)
  })

  it('shows a searched location by its name, never by its number', () => {
    render(wrap(<SavedSearchesTab locations={[{ id: 38, name_al: 'Berat' }]} savedSearches={[{ ...search('s1', 'My search'), filters: { locationId: 38 } }]} />))
    expect(screen.getByText('Berat')).toBeInTheDocument()
    expect(screen.queryByText(/#38/)).toBeNull()
  })

  it('counts new listings in the grammar of the language', () => {
    render(
      <NextIntlClientProvider locale="uk" messages={ukMessages}>
        <MantineProvider theme={theme} env="test"><SavedSearchesTab savedSearches={[search('s1', 'Пошук', 1), search('s2', 'Інший', 2), search('s3', 'Третій', 5)]} /></MantineProvider>
      </NextIntlClientProvider>,
    )
    expect(screen.getByText('1 нове')).toBeInTheDocument()
    expect(screen.getByText('2 нові')).toBeInTheDocument()
    expect(screen.getByText('5 нових')).toBeInTheDocument()
  })

  it('the button that deletes every search is named as an action and asks before it does', async () => {
    render(wrap(<SavedSearchesTab savedSearches={[search('s1', 'Flats in Tirana')]} />))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: messages.saved_search.delete_all })) })
    expect(screen.getByText(messages.saved_search.delete_all_confirm)).toBeInTheDocument()
  })
})

// ── src/modules/listings/components/ListingBackButton.tsx (set-state-in-effect) ──────────────────────────────────────────────────

describe('ListingBackButton', () => {
  it('goes back to the listings page of the locale when nothing was saved', () => {
    render(wrap(<ListingBackButton locale="en" label="Back" />))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(state.push).toHaveBeenCalledWith('/en/listings')
  })

  it('goes back to the saved URL of the search the person came from', () => {
    sessionStorage.setItem('listings_restore', JSON.stringify({ returnUrl: '/en/listings?page=3', slug: 'flat', extraPage: 0 }))
    render(wrap(<ListingBackButton locale="en" label="Back" />))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(state.push).toHaveBeenCalledWith('/en/listings?page=3')
  })

  it('ignores a saved value that is not JSON, and scrolls to the top on mount', () => {
    sessionStorage.setItem('listings_restore', 'not json')
    render(wrap(<ListingBackButton locale="sq" label="Back" />))
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(state.push).toHaveBeenCalledWith('/sq/listings')
  })

  it('does not consume the saved value (the listings page reads and removes it)', () => {
    sessionStorage.setItem('listings_restore', JSON.stringify({ returnUrl: '/en/listings', slug: 'x', extraPage: 0 }))
    render(wrap(<ListingBackButton locale="en" label="Back" />))
    expect(sessionStorage.getItem('listings_restore')).not.toBeNull()
  })
})

// ── src/modules/contacts/components/ContactForm.tsx (incompatible-library: react-hook-form watch) ────────────────────────────────

describe('ContactForm', () => {
  const c = messages.contact

  async function chooseTopic(label: string) {
    fireEvent.click(screen.getByRole('combobox', { name: c.topic_label }))
    fireEvent.click(await screen.findByRole('option', { name: label }))
  }

  it('shows the custom subject field only while the topic is "Other"', async () => {
    render(wrap(<ContactForm />))
    expect(screen.queryByLabelText(c.custom_subject_label)).toBeNull()
    await chooseTopic(c.topics.other)
    expect(await screen.findByLabelText(c.custom_subject_label)).toBeInTheDocument()
    await chooseTopic(c.topics.general)
    await waitFor(() => expect(screen.queryByLabelText(c.custom_subject_label)).toBeNull())
  })

  it('the topic field and its list are named by the field label, and a second choice of the same topic keeps it', async () => {
    render(wrap(<ContactForm />))
    const field = screen.getByRole('combobox', { name: c.topic_label })
    fireEvent.click(field)
    expect(screen.getByRole('listbox', { name: c.topic_label })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: c.topics.sales }))
    await chooseTopic(c.topics.sales)
    expect(field).toHaveValue(c.topics.sales)
  })

  it('refuses to send "Other" without a custom subject, and sends the typed values otherwise', async () => {
    state.submitContact.mockResolvedValue({})
    render(wrap(<ContactForm />))
    await chooseTopic(c.topics.other)
    fireEvent.change(screen.getByLabelText(c.name_label), { target: { value: 'Blerina' } })
    fireEvent.change(screen.getByLabelText(c.email_label), { target: { value: 'blerina@example.com' } })
    fireEvent.change(screen.getByLabelText(c.message_label), { target: { value: 'A long enough message for the form to accept it.' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: c.submit })) })
    expect(await screen.findByText(c.validation_custom_subject_required)).toBeInTheDocument()
    expect(state.submitContact).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(c.custom_subject_label), { target: { value: 'Invoice question' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: c.submit })) })
    await waitFor(() => expect(state.submitContact).toHaveBeenCalledTimes(1))
    expect(state.submitContact).toHaveBeenCalledWith({
      topic: 'other', customSubject: 'Invoice question', name: 'Blerina', email: 'blerina@example.com', message: 'A long enough message for the form to accept it.',
    })
  })
})

// ── src/components/shared/useHomepageFilters.ts (set-state-in-effect) ────────────────────────────────────────────────────────────

describe('useHomepageFilters', () => {
  const setup = (values: Record<string, unknown>) =>
    renderHook(({ v }) => useHomepageFilters({ values: v as never, onChange: vi.fn(), onApply: vi.fn(), onClose: vi.fn(), locations: [] }), { initialProps: { v: values } })

  it('starts from the values of the parent, and takes new values the parent applies', () => {
    const view = setup({ property_type: 'apartment' })
    expect(view.result.current.local).toMatchObject({ property_type: 'apartment' })
    view.rerender({ v: { property_type: 'house' } })
    expect(view.result.current.local).toMatchObject({ property_type: 'house' })
  })

  it('keeps a draft edit while the parent values stay the same object', () => {
    const values = { property_type: 'apartment' }
    const view = setup(values)
    act(() => view.result.current.update({ property_type: 'land' }))
    expect(view.result.current.local).toMatchObject({ property_type: 'land' })
    view.rerender({ v: values })
    expect(view.result.current.local).toMatchObject({ property_type: 'land' })
  })
})

