/**
 * Task 1152 AC3: the location form shows the four name fields (AL, EN, UK, IT) with their visible labels, passes each change to its own field, saves an
 * empty Ukrainian or Italian name as `null` (so a name can be cleared) and shows a name with markup as text, never as HTML.
 */
import React from 'react'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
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
    expect(screen.getByLabelText('Name (EN)')).toHaveProperty('value', 'Tirana')
    expect(screen.getByLabelText('Name (UK)')).toHaveProperty('value', 'Тирана')
    expect(screen.getByLabelText('Name (IT)')).toHaveProperty('value', 'Tirana')
  })

  it('passes each change to its own field', () => {
    const onFieldChange = renderForm(VALUES)
    fireEvent.change(screen.getByLabelText(/Name \(AL\)/), { target: { value: 'Tiranë' } })
    fireEvent.change(screen.getByLabelText('Name (EN)'), { target: { value: 'Tirana city' } })
    fireEvent.change(screen.getByLabelText('Name (UK)'), { target: { value: 'Тірана' } })
    fireEvent.change(screen.getByLabelText('Name (IT)'), { target: { value: 'Tirana città' } })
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
    expect(screen.getByLabelText('Name (UK)')).toHaveProperty('value', markup)
    expect(screen.getByLabelText('Name (IT)')).toHaveProperty('value', markup)
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(document.querySelector('b')).toBeNull()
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
