/**
 * Task 1269 (owner "fix now"): the popular-locations dialog is a `MantineModal` and picks the city with `MantineCombobox`, the legacy shared `Combobox` being
 * removed. The real component renders with the real `en` messages; only the server actions and the toast are doubles.
 */
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../messages/en.json'
import type { Location } from '@/types/database'

const state = vi.hoisted(() => ({ feature: vi.fn(), unfeature: vi.fn() }))

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/modules/locations/actions/popularLocationActions', () => ({
  setLocationFeatured: (...args: unknown[]) => state.feature(...args),
  setLocationUnfeatured: (...args: unknown[]) => state.unfeature(...args),
}))

import { AdminPopularLocationsManager } from '../AdminPopularLocationsManager'

const t = messages.admin.popular_locations
const city = (id: number, name: string, featured = false) => ({ id, name_al: name, name_en: null, is_featured: featured, display_order: id, image_url: null }) as unknown as Location
const TIRANA = city(1, 'Tirana', true)
const DURRES = city(2, 'Durres')
const VLORE = city(3, 'Vlore')

beforeEach(() => {
  state.feature.mockReset().mockResolvedValue({ error: 'stop-before-reload' })
  state.unfeature.mockReset().mockResolvedValue({ error: 'stop-before-reload' })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
  Element.prototype.scrollIntoView = vi.fn()
})
const guardedFetch = global.fetch
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.stubGlobal('fetch', guardedFetch)
})

const open = () => render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <MantineProvider theme={theme} env="test">
      <AdminPopularLocationsManager featured={[TIRANA]} allCities={[TIRANA, DURRES, VLORE]} />
    </MantineProvider>
  </NextIntlClientProvider>,
)

describe('AdminPopularLocationsManager', () => {
  it('the city list of the add dialog is named by the field, is filtered by typing, and the chosen city is saved', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: t.add }))
    const field = await screen.findByLabelText(t.pick_location, { selector: 'input' })
    fireEvent.click(field)
    // jsdom has no layout, so the dropdown's position middleware takes the field for detached and keeps the list invisible, and a hidden node has no computed
    // name: the list is read with `hidden` and its name from the attribute
    expect(screen.getByRole('listbox', { hidden: true })).toHaveAttribute('aria-label', t.pick_location)
    fireEvent.change(field, { target: { value: 'dur' } })
    const options = screen.getAllByRole('option', { hidden: true })
    expect(options.map(option => option.textContent)).toEqual(['Durres'])
    fireEvent.click(options[0])
    expect(field).toHaveValue('Durres')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: messages.common.save })) })
    expect(state.feature).toHaveBeenCalledWith(2, 1)
  })

  it('a file that is not a photo is refused; a chosen photo is sent to the upload route after the city is saved', async () => {
    state.feature.mockResolvedValue({})
    const send = vi.fn().mockResolvedValue({ json: async () => ({ url: 'https://res.cloudinary.com/demo/photo.webp' }) })
    vi.stubGlobal('fetch', send)
    URL.createObjectURL = vi.fn(() => 'blob:photo')
    URL.revokeObjectURL = vi.fn()
    open()
    fireEvent.click(screen.getByRole('button', { name: /Tirana/ }))
    await screen.findByText(t.photo)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } })
    expect(screen.queryByText('notes.txt')).toBeNull()
    fireEvent.change(input, { target: { files: [new File(['x'], 'square.png', { type: 'image/png' })] } })
    expect(screen.getByText('square.png')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: messages.common.save })) })
    expect(send).toHaveBeenCalledWith('/api/upload-popular-location-photo', expect.objectContaining({ method: 'POST' }))
  })

  it('the address of a photo preview is released when another photo is chosen and when the dialog is closed', async () => {
    let made = 0
    URL.createObjectURL = vi.fn(() => `blob:photo-${++made}`)
    URL.revokeObjectURL = vi.fn()
    open()
    fireEvent.click(screen.getByRole('button', { name: /Tirana/ }))
    await screen.findByText(t.photo)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'one.png', { type: 'image/png' })] } })
    fireEvent.change(input, { target: { files: [new File(['y'], 'two.png', { type: 'image/png' })] } })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await vi.waitFor(() => expect(screen.queryByText(t.photo)).toBeNull())
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-2')
  })

  it('a featured city cannot be swapped, and removing it asks first', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: /Tirana/ }))
    expect(await screen.findByLabelText(t.pick_location, { selector: 'input' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: t.remove }))
    expect(await screen.findByText(t.remove_confirm_body)).toBeInTheDocument()
    expect(state.unfeature).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t.confirm_remove })) })
    expect(state.unfeature).toHaveBeenCalledWith(1)
  })
})
