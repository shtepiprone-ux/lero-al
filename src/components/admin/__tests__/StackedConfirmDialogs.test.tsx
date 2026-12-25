/**
 * Stacked delete confirmations — RTL test (Task 859 Revision 4, R42; owner decision D78-18, WAI-ARIA modal dialog).
 *
 * `MantineDeleteConfirmModal` opens over a live detail dialog in two Views. What lies under a modal is hidden from
 * assistive technology (`covered`, `aria-hidden` + `inert`), so with the confirm open exactly one dialog is exposed and
 * it is the confirm. Both Views are rendered for real on `MantineProvider` + the project theme with the `en` messages.
 *
 * Planted-violation proof (transcript `docs/sessions/evidence/task859/r4-plants.txt`):
 *   P7 — `ReportDetailDialogView` without `covered` → the report test fails (two dialogs are exposed).
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../messages/en.json'
import type { ReportRow } from '../AdminReportsManager'
import type { AdminListing } from '../AdminListingsTable'
import { ReportDetailDialogView } from '../ReportDetailDialogView'
import { ListingPreviewDialogView } from '../ListingPreviewDialogView'
import { InquiryDetailDialogView } from '../InquiryDetailDialogView'
import type { InquiryRow } from '../AdminInquiriesManager'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin',
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [k: string]: unknown }) =>
    React.createElement('a', { href, ...props }, children),
}))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  )
})

// Fixture data (labelled).
const REPORT: ReportRow = {
  id: 'r-1',
  listing_id: 'l-1',
  user_id: 'u-reporter',
  reason: 'fraud',
  comment: 'suspicious',
  status: 'pending',
  created_at: '2026-06-18T00:00:00Z',
  listing: { id: 'l-1', title: 'Test Listing', slug: 'test-listing', owner: { id: 'u-owner', name: 'Owner Person', user_type: 'agent' } },
  reporter: { id: 'u-reporter', name: 'Reporter Person' },
}
const LISTING: AdminListing = {
  id: 'lst-1',
  public_id: 1001,
  title: 'Sunny apartment in the centre',
  status: 'active',
  is_premium: false,
  listing_type: 'sale',
  property_type: 'apartment',
  price: 95000,
  currency: 'EUR',
  slug: 'sunny-apartment-1001',
  created_at: '2026-09-20T09:00:00Z',
  expires_at: null,
  owner: { name: 'Arben Krasniqi' },
}

const noop = () => {}
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <MantineProvider theme={theme} env="test">{node}</MantineProvider>
  </NextIntlClientProvider>
)

describe('a delete confirmation stacked over a detail dialog exposes one dialog', () => {
  it('ReportDetailDialogView: only the confirm is exposed while it is open', async () => {
    render(wrap(
      <ReportDetailDialogView
        report={REPORT}
        locale="en"
        canOverrideReportStatus={false}
        canDeleteReports
        isPending={false}
        notes=""
        onNotesChange={noop}
        selectedStatus="pending"
        onSelectedStatusChange={noop}
        showDeleteConfirm
        onAction={noop}
        onRequestDelete={noop}
        onCancelDelete={noop}
        onConfirmDelete={noop}
        onClose={noop}
      />,
    ))
    const dialogs = await screen.findAllByRole('dialog')
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]).toHaveTextContent(messages.admin.reports.confirm_delete_title)
  })

  it('ListingPreviewDialogView: only the confirm is exposed while it is open', async () => {
    render(wrap(
      <ListingPreviewDialogView
        listing={LISTING}
        typeLabel="Sale · Apartment"
        statusOptions={[{ code: 'active', label: 'Active', labelKey: 'active' }]}
        onStatusChange={noop}
        showDeleteConfirm
        deleting={false}
        onShowDeleteConfirm={noop}
        onDelete={noop}
        onPremium={noop}
        onClose={noop}
      />,
    ))
    const dialogs = await screen.findAllByRole('dialog')
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]).toHaveTextContent(messages.admin.listings.delete_confirm)
  })

  // Task 1048 AC3: an administrator's conversation dialog asks before it deletes, and the confirmation is the only exposed dialog
  it('InquiryDetailDialogView: only the confirm is exposed while it is open, with the language\'s text', async () => {
    render(wrap(inquiryDialog({ canDelete: true, showDeleteConfirm: true })))
    const dialogs = await screen.findAllByRole('dialog')
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]).toHaveTextContent(messages.admin.inquiries.delete_confirm_title)
    expect(dialogs[0]).toHaveTextContent(messages.admin.inquiries.delete_confirm_body)
    expect(within(dialogs[0]).getByRole('button', { name: messages.common.delete })).toBeTruthy()
    expect(within(dialogs[0]).getByRole('button', { name: messages.common.cancel })).toBeTruthy()
  })
})

const INQUIRY: InquiryRow = {
  id: 'inq-1',
  created_at: '2026-12-01T10:00:00Z',
  topic: 'sales',
  custom_subject: null,
  name: 'Blerina Hoxha',
  email: 'blerina@example.com',
  message: 'A message',
  target_mailbox: 'sales@lero.al',
  status: 'new',
  reply_count: 0,
  handled_at: null,
}

/** exactly one button named Close: the header's X from 640px (an icon, no text), the footer's word below it; a click on it closes */
function expectOneClose(dialog: HTMLElement, width: number, onClose: ReturnType<typeof vi.fn>) {
  const closes = within(dialog).getAllByRole('button', { name: messages.common.close })
  expect(closes).toHaveLength(1)
  expect(closes[0].textContent).toBe(width < 640 ? messages.common.close : '')
  fireEvent.click(closes[0])
  expect(onClose).toHaveBeenCalledTimes(1)
}

// Owner, 2026-12-25: a resolved report that may not be reopened has nothing to do but close
describe('one way to close the report dialog, at each width', () => {
  it.each([[1280, true], [1280, false], [390, true], [390, false]])('at %ipx a resolved report without the reopen right (delete right: %s) has one Close', async (width, canDeleteReports) => {
    setViewport(width)
    const onClose = vi.fn()
    render(wrap(
      <ReportDetailDialogView
        report={{ ...REPORT, status: 'resolved' }}
        locale="en"
        canOverrideReportStatus={false}
        canDeleteReports={canDeleteReports}
        isPending={false}
        notes=""
        onNotesChange={noop}
        selectedStatus="resolved"
        onSelectedStatusChange={noop}
        showDeleteConfirm={false}
        onAction={noop}
        onRequestDelete={noop}
        onCancelDelete={noop}
        onConfirmDelete={noop}
        onClose={onClose}
      />,
    ))
    const dialog = await screen.findByRole('dialog')
    expectOneClose(dialog, width, onClose)
    expect(within(dialog).queryByTestId('delete-btn') !== null).toBe(canDeleteReports)
  })
})

function inquiryDialog(extra: { canDelete?: boolean; showDeleteConfirm?: boolean; deleting?: boolean; isPending?: boolean; onClose?: () => void }) {
  return (
    <InquiryDetailDialogView
      inquiry={INQUIRY}
      replies={[]}
      subject="Sales"
      statusOptions={[{ code: 'new', labelKey: 'status_new' }]}
      replyBody=""
      onReplyBodyChange={noop}
      isPending={extra.isPending ?? false}
      onStatusSubmit={noop}
      onSendReply={noop}
      onClose={extra.onClose ?? noop}
      canDelete={extra.canDelete ?? false}
      showDeleteConfirm={extra.showDeleteConfirm ?? false}
      deleting={extra.deleting ?? false}
      onRequestDelete={noop}
      onCancelDelete={noop}
      onConfirmDelete={noop}
    />
  )
}

describe('the footer of the conversation dialog (Task 1048)', () => {
  it('with canDelete the footer is Delete and Send reply, and Close is gone', async () => {
    render(wrap(inquiryDialog({ canDelete: true })))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: messages.common.delete })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: messages.admin.inquiries.send_reply })).toBeTruthy()
    // the only "Close" left is the round button of the header (its label is the same word)
    expect(within(dialog).getAllByRole('button', { name: messages.common.close })).toHaveLength(1)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  // Owner, 2026-12-25: from 640px the header's X closes the dialog, so the footer holds no second "Close"; the sheet below 640px has no X, so there the footer's stays.
  it.each([1280, 390])('at %ipx without canDelete there is one Close beside Send reply, and no Delete or confirmation exists anywhere', async (width) => {
    setViewport(width)
    const onClose = vi.fn()
    render(wrap(inquiryDialog({ canDelete: false, onClose })))
    const dialog = await screen.findByRole('dialog')
    expectOneClose(dialog, width, onClose)
    expect(within(dialog).getByRole('button', { name: messages.admin.inquiries.send_reply })).toBeTruthy()
    expect(screen.queryByRole('button', { name: messages.common.delete })).toBeNull()
    expect(document.body.textContent).not.toContain(messages.admin.inquiries.delete_confirm_title)
  })

  it('without canDelete a confirmation that is asked for is never rendered', async () => {
    render(wrap(inquiryDialog({ canDelete: false, showDeleteConfirm: true })))
    const dialogs = await screen.findAllByRole('dialog')
    expect(dialogs).toHaveLength(1)
    expect(document.body.textContent).not.toContain(messages.admin.inquiries.delete_confirm_title)
  })

  it('Delete is disabled while a reply is sent', async () => {
    render(wrap(inquiryDialog({ canDelete: true, isPending: true })))
    const dialog = await screen.findByRole('dialog')
    expect((within(dialog).getByRole('button', { name: messages.common.delete }) as HTMLButtonElement).disabled).toBe(true)
  })
})
