/**
 * Task 1152 AC3: the location form shows the four name fields (AL, EN, UK, IT) with their visible labels, passes each change to its own field, saves an
 * empty Ukrainian or Italian name as `null` (so a name can be cleared) and shows a name with markup as text, never as HTML.
 * Revision 1 (Review 1 F6, F2): every field that may stay empty says "(optional)" in its label and AL, the one required field, says nothing (the theme hides
 * the asterisk, owner 2026-06-26); the slug and the image URL are typed in the theme's monospace face, as on `main`.
 */
import React from 'react'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { theme } from '@/design-system/mantine/theme'
import { LocationFormDialogView, toLocationData, type LocationFormValues } from '../LocationFormDialogView'

const VALUES: LocationFormValues = {
  nameAl: 'Tirana', nameEn: 'Tirana', nameUk: 'Тирана', nameIt: 'Tirana',
  type: 'city', slug: 'tirana', parentId: '', imageUrl: '', displayOrder: 1,
}

function renderForm(values: LocationFormValues, onFieldChange = vi.fn()) {
  setViewport(1440)
  renderApp(
    <LocationFormDialogView
      opened
      isEdit
      values={values}
      onFieldChange={onFieldChange}
      parentOptions={[]}
      saving={false}
      onSubmit={vi.fn()}
      onClose={vi.fn()}
    />,
  )
  return onFieldChange
}

afterEach(cleanup)

describe('LocationFormDialogView: the four names (Task 1152 AC3)', () => {
  it('shows the AL, EN, UK and IT name fields with their labels and values', () => {
    renderForm(VALUES)
    expect(screen.getByLabelText(/Name \(AL\)/)).toHaveProperty('value', 'Tirana')
    expect(screen.getByLabelText('Name (EN) (optional)')).toHaveProperty('value', 'Tirana')
    expect(screen.getByLabelText('Name (UK) (optional)')).toHaveProperty('value', 'Тирана')
    expect(screen.getByLabelText('Name (IT) (optional)')).toHaveProperty('value', 'Tirana')
  })

  it('passes each change to its own field', () => {
    const onFieldChange = renderForm(VALUES)
    fireEvent.change(screen.getByLabelText(/Name \(AL\)/), { target: { value: 'Tiranë' } })
    fireEvent.change(screen.getByLabelText('Name (EN) (optional)'), { target: { value: 'Tirana city' } })
    fireEvent.change(screen.getByLabelText('Name (UK) (optional)'), { target: { value: 'Тірана' } })
    fireEvent.change(screen.getByLabelText('Name (IT) (optional)'), { target: { value: 'Tirana città' } })
    expect(onFieldChange.mock.calls).toEqual([
      ['nameAl', 'Tiranë'],
      ['nameEn', 'Tirana city'],
      ['nameUk', 'Тірана'],
      ['nameIt', 'Tirana città'],
    ])
  })

  it('shows a name with markup as text, never as HTML', () => {
    const markup = '<img src=x onerror=alert(1)><b>Tirana</b>'
    renderForm({ ...VALUES, nameUk: markup, nameIt: markup })
    expect(screen.getByLabelText('Name (UK) (optional)')).toHaveProperty('value', markup)
    expect(screen.getByLabelText('Name (IT) (optional)')).toHaveProperty('value', markup)
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(document.querySelector('b')).toBeNull()
  })
})

describe('LocationFormDialogView: which fields are optional (Task 1152 Revision 1, F6)', () => {
  it('marks every field that may stay empty "(optional)" and the AL name, the one required field, with nothing', () => {
    renderForm(VALUES)
    for (const label of ['Name (EN)', 'Name (UK)', 'Name (IT)', 'Slug', 'Parent region / city', 'City image URL (Cloudinary)']) {
      expect(screen.getAllByText(`${label} (optional)`, { exact: true }).length, label).toBeGreaterThan(0)
    }
    expect(screen.getByLabelText(/Name \(AL\)/).closest('.mantine-InputWrapper-root')?.textContent).not.toContain('(optional)')
  })

  it('types the slug and the image URL in the theme monospace face (F2)', () => {
    renderForm({ ...VALUES, imageUrl: 'https://res.cloudinary.com/x.jpg' })
    expect((screen.getByLabelText('Slug (optional)') as HTMLInputElement).style.fontFamily).toBe(theme.fontFamilyMonospace)
    expect((screen.getByLabelText('City image URL (Cloudinary) (optional)') as HTMLInputElement).style.fontFamily).toBe(theme.fontFamilyMonospace)
    expect((screen.getByLabelText('Name (EN) (optional)') as HTMLInputElement).style.fontFamily).toBe('')
  })
})

describe('toLocationData: what the form saves (Task 1152 AC3)', () => {
  it('saves an empty or blank UK or IT name as null, and a name trimmed', () => {
    expect(toLocationData({ ...VALUES, nameUk: '', nameIt: '  ' })).toMatchObject({ name_uk: null, name_it: null })
    expect(toLocationData({ ...VALUES, nameUk: ' Тирана ', nameIt: ' Tirana ' })).toMatchObject({ name_uk: 'Тирана', name_it: 'Tirana' })
  })

  it('keeps the save of main for the other fields: EN undefined when empty, the slug from the AL name, the image and order only for a city', () => {
    expect(toLocationData({ ...VALUES, nameEn: ' ', slug: '', parentId: '3', imageUrl: ' ', displayOrder: 7 })).toEqual({
      name_al: 'Tirana', name_en: undefined, name_uk: 'Тирана', name_it: 'Tirana', type: 'city', slug: 'tirana', parent_id: 3, image_url: null, display_order: 7,
    })
    expect(toLocationData({ ...VALUES, type: 'region', imageUrl: 'https://res.cloudinary.com/x.jpg' })).toEqual({
      name_al: 'Tirana', name_en: 'Tirana', name_uk: 'Тирана', name_it: 'Tirana', type: 'region', slug: 'tirana', parent_id: null,
    })
  })
})
