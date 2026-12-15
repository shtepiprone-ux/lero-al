/**
 * Guard smoke — ListingReportDialog component dialog-open wiring (Task 442 / Epic RS Slice 3), on Mantine (Task 795, AC1).
 *
 * Covers registry row "Report listing" — dialog-open portion ONLY.
 * The action-level smoke (reportListingAction happy + save_failed) lives in:
 *   src/modules/listings/actions/__tests__/reportListing.smoke.test.ts (Task 436/448)
 *
 * The real component tree renders in `MantineProvider` with the project theme (`MantineModal`, `MantineDialogSections`, `MantineRadioCardGroup`, `Textarea`,
 * `MantineDialogFooter`); only next-intl (keys as text), the toast adapter and the server action are doubles.
 *
 * Asserts:
 *   1. Dialog is closed on mount (no dialog in the DOM).
 *   2. Clicking the report button opens the dialog and renders the 6 reason cards, none checked, the group named by its heading.
 *   3. Selecting a reason and clicking submit invokes reportListingAction with the correct (listingId, reason, comment) args.
 *   4. 'already_reported' response → toast.info + dialog closes.
 *   5. Each error result shows its toast and keeps the dialog open; success closes it.
 *   6. Submit is disabled without a reason and while sending; reopening clears reason and comment; the comment is capped at 500 with its n/500 count.
 *
 * Planted-violation proof (see session log for transcript):
 *   Make reportListingAction not called even when reason is selected →
 *   toHaveBeenCalledWith assertion FAILS. Revert → PASS.
 *
 * Command: npx vitest run src/modules/listings/components/__tests__/ReportListingDialog.smoke.test.tsx
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'

// ── Module mocks ──────────────────────────────────────────────────────────────

const mockReportListingAction = vi.fn()
vi.mock('@/modules/listings/actions/reportListing', () => ({
  reportListingAction: (...args: unknown[]) => mockReportListingAction(...args),
}))

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

const mockToastInfo    = vi.fn()
const mockToastError   = vi.fn()
const mockToastSuccess = vi.fn()
vi.mock('@/lib/toast', () => ({
  toast: {
    info:    (...args: unknown[]) => mockToastInfo(...args),
    error:   (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}))

import { ListingReportDialog } from '../ListingReportDialog'

// ── Setup ─────────────────────────────────────────────────────────────────────

const REASON_KEYS = [
  'report_reason_spam', 'report_reason_fraud', 'report_reason_duplicate', 'report_reason_wrong_category', 'report_reason_offensive', 'report_reason_other',
]

beforeEach(() => {
  setViewport(1024)
  Element.prototype.scrollIntoView = vi.fn()
  vi.clearAllMocks()
  mockReportListingAction.mockResolvedValue({})
})
afterEach(cleanup)

function renderDialog(listingId: string) {
  return render(
    <MantineProvider theme={theme} env="test">
      <ListingReportDialog listingId={listingId} />
    </MantineProvider>,
  )
}
const trigger = () => screen.getByRole('button', { name: /report_listing/ })
const dialog = () => screen.queryByRole('dialog')
const inDialog = () => within(screen.getByRole('dialog'))
const choose = (key: string) => fireEvent.click(inDialog().getByRole('radio', { name: key }))
const submit = () => inDialog().getByRole('button', { name: /report_submit/ })

async function openDialog() {
  await act(async () => { fireEvent.click(trigger()) })
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ListingReportDialog — dialog-open smoke (Task 442)', () => {
  it('dialog is closed on mount — no dialog content in DOM', () => {
    renderDialog('l-1')

    expect(dialog()).toBeNull()
    expect(mockReportListingAction).not.toHaveBeenCalled()
  })

  it('clicking report button opens dialog and renders all 6 reason options', async () => {
    renderDialog('l-1')
    expect(trigger()).toBeTruthy()

    await openDialog()

    // Dialog is now open
    expect(dialog()).not.toBeNull()
    expect(inDialog().getByText('report_dialog_title')).toBeTruthy()

    // All 6 reasons must be rendered as cards (translated as key strings by mock t()), none checked
    const radios = inDialog().getAllByRole('radio')
    expect(radios).toHaveLength(6)
    expect(radios.map(r => r.textContent)).toEqual(REASON_KEYS)
    for (const radio of radios) expect(radio).not.toBeChecked()

    // the group is named by its visible heading (WAI-ARIA 1.2 radiogroup: accessible name required; Task 795 AC4)
    expect(inDialog().getByRole('radiogroup', { name: 'report_reason_label' })).toBeTruthy()
  })

  it('submit: selecting "spam" then submit → reportListingAction(listingId, "spam", "") called', async () => {
    renderDialog('listing-xyz')
    await openDialog()

    // Choose the 'spam' reason card
    await act(async () => { choose('report_reason_spam') })
    expect(inDialog().getByRole('radio', { name: 'report_reason_spam' })).toBeChecked()

    // Click the submit button (text = 'report_submit')
    await act(async () => { fireEvent.click(submit()) })

    // Key wiring assertion: action called with correct args
    expect(mockReportListingAction).toHaveBeenCalledTimes(1)
    expect(mockReportListingAction).toHaveBeenCalledWith('listing-xyz', 'spam', '')
  })

  it('already_reported response → toast.info called + dialog closes', async () => {
    mockReportListingAction.mockResolvedValue({ error: 'already_reported' })

    renderDialog('l-2')
    await openDialog()

    // Select reason + submit
    await act(async () => { choose('report_reason_fraud') })
    await act(async () => { fireEvent.click(submit()) })

    expect(mockToastInfo).toHaveBeenCalledWith('report_already_reported')
    // Dialog closed: no dialog in DOM
    await waitFor(() => expect(dialog()).toBeNull())
  })
})

// ── Task 458: per-branch error toast coverage ──────────────────────────────

describe('ListingReportDialog — per-branch error toasts (Task 458 Fix B)', () => {
  async function submitWithResponse(response: { error?: string } | Error) {
    if (response instanceof Error) {
      mockReportListingAction.mockRejectedValue(response)
    } else {
      mockReportListingAction.mockResolvedValue(response)
    }
    renderDialog('l-t')

    await openDialog()
    await act(async () => { choose('report_reason_fraud') })
    await act(async () => { fireEvent.click(submit()) })
  }

  it('unauthorized → report_err_unauthorized toast, NOT the catch-all', async () => {
    await submitWithResponse({ error: 'unauthorized' })
    expect(mockToastError).toHaveBeenCalledWith('report_err_unauthorized')
    expect(mockToastError).not.toHaveBeenCalledWith('report_error')
    expect(dialog(), 'an error leaves the dialog open').not.toBeNull()
  })

  it('account_blocked → report_err_restricted toast', async () => {
    await submitWithResponse({ error: 'account_blocked' })
    expect(mockToastError).toHaveBeenCalledWith('report_err_restricted')
    expect(dialog(), 'an error leaves the dialog open').not.toBeNull()
  })

  it('account_suspended → report_err_suspended toast (distinct from blocked)', async () => {
    await submitWithResponse({ error: 'account_suspended' })
    expect(mockToastError).toHaveBeenCalledWith('report_err_suspended')
    expect(mockToastError).not.toHaveBeenCalledWith('report_err_restricted')
    expect(dialog(), 'an error leaves the dialog open').not.toBeNull()
  })

  it('save_failed → report_err_server toast', async () => {
    await submitWithResponse({ error: 'save_failed' })
    expect(mockToastError).toHaveBeenCalledWith('report_err_server')
    expect(dialog(), 'an error leaves the dialog open').not.toBeNull()
  })

  it('transport failure (action throws) → report_err_connection toast', async () => {
    await submitWithResponse(new Error('Fetch failed'))
    expect(mockToastError).toHaveBeenCalledWith('report_err_connection')
    expect(dialog(), 'an error leaves the dialog open').not.toBeNull()
  })

  it('success → toast.success + dialog closes (preserved)', async () => {
    await submitWithResponse({})
    expect(mockToastSuccess).toHaveBeenCalledWith('report_success')
    await waitFor(() => expect(dialog()).toBeNull())
  })
})

// ── Task 795 (AC1): the rest of the report flow of `main` on Mantine ───────────

describe('ListingReportDialog — Mantine report flow (Task 795, AC1)', () => {
  it('Submit is disabled until a reason is chosen, and the comment is optional', async () => {
    renderDialog('l-3')
    await openDialog()
    expect(submit()).toBeDisabled()
    await act(async () => { choose('report_reason_other') })
    expect(submit()).toBeEnabled()
  })

  it('a typed comment passes to the action as typed', async () => {
    renderDialog('l-4')
    await openDialog()
    await act(async () => { choose('report_reason_offensive') })
    fireEvent.change(inDialog().getByLabelText('report_comment_label'), { target: { value: '  It is not the flat in the photos  ' } })
    await act(async () => { fireEvent.click(submit()) })
    expect(mockReportListingAction).toHaveBeenCalledWith('l-4', 'offensive', '  It is not the flat in the photos  ')
  })

  it('Submit is disabled while the report is sending, and so is Cancel', async () => {
    let finish: (value: { error?: string }) => void = () => {}
    mockReportListingAction.mockReturnValue(new Promise<{ error?: string }>(resolve => { finish = resolve }))
    renderDialog('l-5')
    await openDialog()
    await act(async () => { choose('report_reason_spam') })
    await act(async () => { fireEvent.click(submit()) })
    expect(submit()).toBeDisabled()
    expect(inDialog().getByRole('button', { name: 'cancel' })).toBeDisabled()
    await act(async () => { finish({}) })
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('Cancel closes the dialog and sends nothing', async () => {
    renderDialog('l-6')
    await openDialog()
    await act(async () => { fireEvent.click(inDialog().getByRole('button', { name: 'cancel' })) })
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mockReportListingAction).not.toHaveBeenCalled()
  })

  it('reopening clears the reason and the comment', async () => {
    renderDialog('l-7')
    await openDialog()
    await act(async () => { choose('report_reason_duplicate') })
    fireEvent.change(inDialog().getByLabelText('report_comment_label'), { target: { value: 'again' } })
    await act(async () => { fireEvent.click(inDialog().getByRole('button', { name: 'cancel' })) })
    await waitFor(() => expect(dialog()).toBeNull())

    await openDialog()
    for (const radio of inDialog().getAllByRole('radio')) expect(radio).not.toBeChecked()
    expect((inDialog().getByLabelText('report_comment_label') as HTMLTextAreaElement).value).toBe('')
    expect(submit()).toBeDisabled()
  })

  it('the comment reads n/500 and the field takes at most 500 characters, 3 rows', async () => {
    renderDialog('l-8')
    await openDialog()
    const field = inDialog().getByLabelText('report_comment_label') as HTMLTextAreaElement
    expect(inDialog().getByText('0/500')).toBeTruthy()
    fireEvent.change(field, { target: { value: 'abcde' } })
    expect(inDialog().getByText('5/500')).toBeTruthy()
    expect(field.maxLength).toBe(500)
    expect(field.rows).toBe(3)
    expect(field.getAttribute('placeholder')).toBe('report_comment_placeholder')
  })

  it('empty input: a closed dialog holds no radio card, and the lookup of one throws', () => {
    renderDialog('l-9')
    expect(() => screen.getAllByRole('radio')).toThrow()
  })
})
