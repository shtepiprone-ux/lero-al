/**
 * Task 1269, owner "fix now" (2026-12-28): a dropdown list of `MantineCombobox` and the bottom sheet that replaces a list below 640px have an accessible name.
 * WAI-ARIA APG, listbox pattern: a listbox that is not part of another widget "has either a visible label referenced by aria-labelledby or a value specified for
 * aria-label"; dialog pattern: the dialog is named by "A value set for the aria-labelledby property that refers to a visible dialog title" or by "A label specified
 * by aria-label". The sheets below have no visible title, so each is named by a title that only a screen reader reads.
 */
import React from 'react'
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { MantineCombobox } from '../MantineCombobox'
import { MantineSelect } from '../MantineSelect'
import { setViewport } from './viewportKit'

const OPTIONS = [{ value: 'al', label: 'Albania' }, { value: 'it', label: 'Italy' }]
const withProvider = (children: React.ReactNode) => <MantineProvider theme={theme} env="test">{children}</MantineProvider>

afterEach(cleanup)

describe('MantineCombobox: the list and the sheet are named', () => {
  it.each([
    ['its accessible label', { triggerAriaLabel: 'Country' }, 'Country'],
    ['its placeholder when it has no label', { placeholder: 'All types' }, 'All types'],
  ] as const)('the desktop list takes the name of the field from %s', async (_name, props, expected) => {
    setViewport(1024)
    const view = render(withProvider(<MantineCombobox options={OPTIONS} value="" onChange={() => {}} variant="button" noResultsLabel="none" {...props} />))
    fireEvent.click(view.baseElement.querySelector('input')!)
    expect(await screen.findByRole('listbox', { name: expected, hidden: true })).toBeTruthy()
  })

  it('below 640px the sheet without a visible title takes the name of the field', async () => {
    setViewport(320)
    const view = render(withProvider(<MantineCombobox options={OPTIONS} value="" onChange={() => {}} variant="button" noResultsLabel="none" triggerAriaLabel="Country" />))
    fireEvent.click(view.baseElement.querySelector('input')!)
    expect(await screen.findByRole('dialog', { name: 'Country' })).toBeTruthy()
  })

  it('below 640px a visible title still names the sheet', async () => {
    setViewport(320)
    const view = render(withProvider(<MantineCombobox options={OPTIONS} value="" onChange={() => {}} variant="button" noResultsLabel="none" triggerAriaLabel="Country" sheetTitle="Choose a country" />))
    fireEvent.click(view.baseElement.querySelector('input')!)
    expect(await screen.findByRole('dialog', { name: 'Choose a country' })).toBeTruthy()
  })
})

describe('MantineSelect: the sheet of a select without a visible label is named', () => {
  it('below 640px the sheet takes the aria-label of the select', async () => {
    setViewport(320)
    render(withProvider(<MantineSelect aria-label="Status" data={OPTIONS} value={null} onChange={() => {}} />))
    fireEvent.click(screen.getByRole('combobox', { name: 'Status' }))
    expect(await screen.findByRole('dialog', { name: 'Status' })).toBeTruthy()
  })
})
