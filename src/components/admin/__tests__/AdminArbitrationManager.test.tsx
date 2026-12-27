/**
 * Task 1238 AC9 — `/admin/arbitration`: the REAL `AdminArbitrationManager` with its view and its detail dialog; only the two staff actions, the toast and `next/navigation` are doubles.
 *  - the list is filtered by status, `Open` first, each tab with its count;
 *  - a chat is found by its ID, and an unknown one is said so under the field;
 *  - the dialog offers the one action of the arbitration's status and asks for a decision before it can be finished; after a step the row stands under its new tab;
 *  - the messages name the side of their writer in words, a file is a link to the staff file route, and every text of a person is text, never markup.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../messages/en.json'
import { AdminArbitrationManager, type ArbitrationRow } from '../AdminArbitrationManager'

const actions = vi.hoisted(() => ({ openArbitrationChat: vi.fn(), setArbitrationStatus: vi.fn() }))
vi.mock('@/modules/admin/actions/arbitration', () => actions)
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/admin/arbitration', useSearchParams: () => new URLSearchParams() }))

const t = messages.admin.arbitration as Record<string, string>
const CHAT = '33333333-3333-4333-8333-333333333333'
const SECOND = '33333333-3333-4333-8333-333333333334'
const THIRD = '33333333-3333-4333-8333-333333333335'
const XSS = '<img src=x onerror=alert(1)>'

const row = (id: string, chatId: string, status: ArbitrationRow['status'], listingTitle: string): ArbitrationRow => ({ id, chatId, status, listingTitle, visitorName: 'Vera', ownerName: 'Olti', startedBy: 'visitor', createdAt: '2026-12-20T10:00:00.000Z' })
const ROWS = [row('a1', CHAT, 'open', 'Villa in Durres'), row('a2', SECOND, 'open', 'Studio in Vlora'), row('a3', THIRD, 'done', 'Flat in Tirana')]

const chatAnswer = (status: ArbitrationRow['status'], decision: string | null = null) => ({
  ok: true as const,
  chat: { id: CHAT, listingTitle: 'Villa in Durres', visitorName: 'Vera', ownerName: 'Olti' },
  tickets: [{ id: 'a1', status, reason: 'money back', decision, startedBy: 'visitor' as const, createdAt: '2026-12-20T10:00:00.000Z' }],
  messages: [
    { id: 'm1', kind: 'text' as const, body: XSS, side: 'visitor' as const, createdAt: '2026-12-19T10:00:00.000Z', file: null },
    { id: 'm2', kind: 'file' as const, body: '', side: 'owner' as const, createdAt: '2026-12-19T10:01:00.000Z', file: { id: 'f1', filename: 'plan.pdf' } },
  ],
  hasEarlier: false,
})

const show = () => renderApp(<AdminArbitrationManager rows={ROWS} now="2026-12-21T10:00:00.000Z" />)
const tab = (name: string) => screen.getByRole('tab', { name: (accessible) => accessible.startsWith(name) })
const dialog = () => screen.getByRole('dialog')
const button = (name: string) => within(dialog()).queryByRole('button', { name })
/** `AdminTable` holds the record cards and the table in the DOM at once (CSS shows one), so a row's text is there twice */
const inList = (title: string) => screen.queryAllByText(title).length > 0
const openRow = async (title: string) => {
  await act(async () => { fireEvent.click(screen.getAllByText(title)[0]) })
  await screen.findByRole('dialog')
}

beforeEach(() => {
  setViewport(1280)
  Element.prototype.scrollIntoView = vi.fn()
  actions.openArbitrationChat.mockReset().mockResolvedValue(chatAnswer('open'))
  actions.setArbitrationStatus.mockReset().mockResolvedValue({ ok: true })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the list', () => {
  it('opens on the open ones, counts each tab and filters by status', () => {
    show()
    expect(tab(t.filter_open).getAttribute('aria-selected')).toBe('true')
    expect(tab(t.filter_open).textContent).toContain('2')
    expect(tab(t.filter_done).textContent).toContain('1')
    expect(inList('Villa in Durres')).toBe(true)
    expect(inList('Flat in Tirana')).toBe(false)
    fireEvent.click(tab(t.filter_done))
    expect(inList('Flat in Tirana')).toBe(true)
    expect(inList('Villa in Durres')).toBe(false)
    fireEvent.click(tab(t.filter_in_review))
    expect(inList(t.empty)).toBe(true)
    expect(inList('Flat in Tirana')).toBe(false)
  })
})

describe('the chat ID field', () => {
  const find = async (value: string) => {
    fireEvent.change(screen.getByLabelText(t.search_label), { target: { value } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t.search_submit })) })
  }

  it('opens the chat of the ID, also one with no arbitration', async () => {
    actions.openArbitrationChat.mockResolvedValueOnce({ ...chatAnswer('open'), tickets: [] })
    show()
    await find(`  ${CHAT}  `)
    expect(actions.openArbitrationChat).toHaveBeenCalledExactlyOnceWith({ chatId: CHAT })
    expect(await screen.findByRole('dialog', { name: t.detail_chat_title })).toBeTruthy()
    expect(within(dialog()).getByText(CHAT)).toBeTruthy()
    expect(button(t.take)).toBeNull()
  })

  // Task 1238 R1-4: the error stands under the input, as the theme places it, and the input names it
  it('[1238-FIELD-ERROR] the field is found by its label, the error follows the input and the input names it as its description', async () => {
    actions.openArbitrationChat.mockResolvedValueOnce({ error: 'not_found' })
    show()
    const field = screen.getByLabelText(t.search_label)
    await find('nothing')
    const error = screen.getByText(t.not_found)
    expect(field.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(error.id)
  })

  it.each([{ error: 'not_found' }, { error: 'validation' }])('an ID that finds nothing (%o) is said so', async (answer) => {
    actions.openArbitrationChat.mockResolvedValueOnce(answer)
    show()
    await find('nothing')
    expect(screen.getByText(t.not_found)).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the dialog offers the one action of the status', () => {
  it('an open one is taken for review, then finished only with a decision, then only closed; the row moves with it', async () => {
    show()
    await openRow('Villa in Durres')
    expect(actions.openArbitrationChat).toHaveBeenCalledExactlyOnceWith({ chatId: CHAT })
    expect(within(dialog()).getByText('money back')).toBeTruthy()
    expect(button(t.finish)).toBeNull()

    await act(async () => { fireEvent.click(button(t.take)!) })
    expect(actions.setArbitrationStatus).toHaveBeenLastCalledWith({ arbitrationId: 'a1', status: 'in_review' })
    expect(button(t.take)).toBeNull()
    expect((button(t.finish) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(within(dialog()).getByLabelText(t.decision_label), { target: { value: 'refunded' } })
    await act(async () => { fireEvent.click(button(t.finish)!) })
    expect(actions.setArbitrationStatus).toHaveBeenLastCalledWith({ arbitrationId: 'a1', status: 'done', decision: 'refunded' })
    expect(button(t.finish)).toBeNull()
    expect(button(t.take)).toBeNull()
    expect(within(dialog()).getByText('refunded')).toBeTruthy()

    fireEvent.click(tab(t.filter_done))
    expect(screen.getAllByText('Villa in Durres').length).toBeGreaterThan(0)
  })

  it('a finished one has no action', async () => {
    actions.openArbitrationChat.mockResolvedValue(chatAnswer('done', 'refunded'))
    show()
    fireEvent.click(tab(t.filter_done))
    await openRow('Flat in Tirana')
    expect(button(t.take)).toBeNull()
    expect(button(t.finish)).toBeNull()
  })

  it.each([['own_chat', 'error_own_chat'], ['moved', 'error_moved'], ['failed', 'error_failed']] as const)('the refusal %s is announced and the status stays', async (error, key) => {
    actions.setArbitrationStatus.mockResolvedValueOnce({ error })
    show()
    await openRow('Villa in Durres')
    await act(async () => { fireEvent.click(button(t.take)!) })
    expect(within(dialog()).getByRole('alert').textContent).toContain(t[key])
    expect(button(t.take)).not.toBeNull()
  })
})

// Owner, 2026-12-25: from 640px the header's X closes the dialog, so the footer holds no second "Close"; the sheet below 640px has no X, so there the footer's stays.
describe('one way to close, at each width', () => {
  it.each([[1280, 'open'], [1280, 'done'], [390, 'open'], [390, 'done']] as const)('at %ipx an arbitration that is %s has one Close, and it closes the dialog', async (width, status) => {
    setViewport(width)
    actions.openArbitrationChat.mockResolvedValue(chatAnswer(status, status === 'done' ? 'refunded' : null))
    show()
    if (status === 'done') fireEvent.click(tab(t.filter_done))
    await openRow(status === 'done' ? 'Flat in Tirana' : 'Villa in Durres')
    const closes = within(dialog()).getAllByRole('button', { name: messages.common.close })
    expect(closes).toHaveLength(1)
    // the X holds an icon only; the footer's button holds the word
    expect(closes[0].textContent).toBe(width < 640 ? messages.common.close : '')
    fireEvent.click(closes[0])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('what the dialog shows of the chat', () => {
  it('names the side of each writer in words, links a file to the staff route and keeps markup as text', async () => {
    show()
    await openRow('Villa in Durres')
    const body = within(dialog())
    expect(body.getByText(XSS)).toBeTruthy()
    expect(dialog().querySelector('img[src="x"]')).toBeNull()
    expect(body.getByRole('link', { name: 'plan.pdf' }).getAttribute('href')).toBe('/api/admin/chat-file?file=f1')
    expect(body.getAllByText((_, element) => element?.textContent?.includes(t.visitor) ?? false).length).toBeGreaterThan(0)
    expect(body.getAllByText((_, element) => element?.textContent?.includes(t.owner) ?? false).length).toBeGreaterThan(0)
  })

  it('the earlier messages are read before the oldest one shown', async () => {
    actions.openArbitrationChat.mockResolvedValueOnce({ ...chatAnswer('open'), hasEarlier: true })
    show()
    await openRow('Villa in Durres')
    await act(async () => { fireEvent.click(button(t.load_earlier)!) })
    expect(actions.openArbitrationChat).toHaveBeenLastCalledWith({ chatId: CHAT, before: { id: 'm1', createdAt: '2026-12-19T10:00:00.000Z' } })
  })

  it('a failed read is an error with a retry, never an empty chat', async () => {
    actions.openArbitrationChat.mockResolvedValueOnce({ error: 'failed' })
    show()
    await openRow('Villa in Durres')
    expect(within(dialog()).getByRole('alert').textContent).toContain(t.load_failed)
    await act(async () => { fireEvent.click(button(t.retry)!) })
    await waitFor(() => expect(within(dialog()).getByText('money back')).toBeTruthy())
  })
})
