/**
 * StartArbitrationDialogView (Task 1238 AC7) — the dialog that asks for the reason of an arbitration:
 *  - a labelled text field with its count, and a send button that is off while the reason is blank;
 *  - while it sends, the button shows loading and Cancel is off;
 *  - each refusal is announced with its own text and the typed reason stays.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import { StartArbitrationDialogView, type StartArbitrationDialogViewProps } from '../StartArbitrationDialogView'

const t = messages.chats as Record<string, string>
const c = messages.common as unknown as Record<string, string>

function props(overrides: Partial<StartArbitrationDialogViewProps> = {}): StartArbitrationDialogViewProps {
  return { opened: true, reason: '', onReasonChange: vi.fn(), onSubmit: vi.fn(), onClose: vi.fn(), sending: false, error: null, ...overrides }
}

const dialog = () => within(screen.getByRole('dialog'))
const submit = () => dialog().getByRole('button', { name: t.arbitration_submit }) as HTMLButtonElement
const field = () => dialog().getByLabelText(t.arbitration_reason_label) as HTMLTextAreaElement

beforeEach(() => setViewport(1280))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe.each([1280, 390])('at %ipx', (width) => {
  beforeEach(() => setViewport(width))

  it('has a title, a labelled field with the count, and sends what is typed', () => {
    const onSubmit = vi.fn()
    const onReasonChange = vi.fn()
    renderApp(<StartArbitrationDialogView {...props({ reason: 'money', onSubmit, onReasonChange })} />)
    expect(screen.getByRole('dialog', { name: t.arbitration_dialog_title })).toBeTruthy()
    expect(dialog().getByText('5/2000')).toBeTruthy()
    fireEvent.change(field(), { target: { value: 'money back' } })
    expect(onReasonChange).toHaveBeenCalledExactlyOnceWith('money back')
    fireEvent.click(submit())
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('the send button and the field', () => {
  it.each(['', '   \n '])('a blank reason %j cannot be sent', (reason) => {
    renderApp(<StartArbitrationDialogView {...props({ reason })} />)
    expect(submit().disabled).toBe(true)
  })

  it('takes no more than 2000 characters', () => {
    renderApp(<StartArbitrationDialogView {...props()} />)
    expect(field().maxLength).toBe(2000)
  })

  it('while sending the button shows loading and Cancel is off', () => {
    renderApp(<StartArbitrationDialogView {...props({ reason: 'x', sending: true })} />)
    expect(submit().hasAttribute('data-loading')).toBe(true)
    expect((dialog().getByRole('button', { name: c.cancel }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Cancel closes', () => {
    const onClose = vi.fn()
    renderApp(<StartArbitrationDialogView {...props({ onClose })} />)
    fireEvent.click(dialog().getByRole('button', { name: c.cancel }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each(['already_open', 'rate_limited', 'not_found', 'forbidden', 'validation', 'save_failed'] as const)('the refusal %s is announced and the reason stays', (error) => {
    renderApp(<StartArbitrationDialogView {...props({ reason: 'money back', error })} />)
    expect(dialog().getByRole('alert').textContent).toBe(t[`arbitration_error_${error}`])
    expect(field().value).toBe('money back')
  })

  it('with no refusal nothing is announced', () => {
    renderApp(<StartArbitrationDialogView {...props({ reason: 'x' })} />)
    expect(dialog().queryByRole('alert')).toBeNull()
  })
})
