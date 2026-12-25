/**
 * ChatArbitrationView (Task 1238 AC7) — what a side of a chat sees under its messages:
 *  - the short chat ID as a button that copies the whole ID, and the line that says the administration may view the chat in a dispute, also with no arbitration;
 *  - for each arbitration its status in words, who started it, the person's own reason and the decision, in the order given (oldest first);
 *  - a reason and a decision are text, never markup (OWASP XSS Prevention).
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ArbitrationItem } from '@/modules/chats/lib/messagesPage'
import { ChatArbitrationView } from '../ChatArbitrationView'

const t = messages.chats as Record<string, string>
const CHAT = '33333333-3333-4333-8333-333333333333'
const XSS = '<img src=x onerror=alert(1)>'
const item = (overrides: Partial<ArbitrationItem> = {}): ArbitrationItem => ({ id: 'a1', status: 'open', mine: true, reason: 'money back', decision: null, createdAt: '2026-12-20T10:00:00.000Z', ...overrides })

const writeText = vi.fn()
beforeEach(() => {
  setViewport(1280)
  writeText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the chat ID', () => {
  it('shows the first 8 characters, names the whole ID, copies it, and stands with the administration\'s line when there is no arbitration', () => {
    renderApp(<ChatArbitrationView chatId={CHAT} arbitrations={[]} />)
    const button = screen.getByRole('button', { name: t.arbitration_copy_id.replace('{id}', CHAT) })
    expect(button.textContent).toContain('33333333')
    expect(button.textContent).not.toContain(CHAT)
    fireEvent.click(button)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(CHAT)
    expect(screen.getByRole('button', { name: t.arbitration_id_copied })).toBeTruthy()
    expect(screen.getByText(t.arbitration_notice)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the arbitrations', () => {
  it.each([
    ['open', 'arbitration_status_open'],
    ['in_review', 'arbitration_status_in_review'],
    ['done', 'arbitration_status_done'],
  ] as const)('%s is named in words', (status, key) => {
    renderApp(<ChatArbitrationView chatId={CHAT} arbitrations={[item({ status, decision: status === 'done' ? 'refunded' : null })]} />)
    expect(within(screen.getByRole('alert')).getByText(t[key])).toBeTruthy()
  })

  it('the person\'s own shows that they started it, their reason and the decision', () => {
    renderApp(<ChatArbitrationView chatId={CHAT} arbitrations={[item({ status: 'done', decision: 'refunded' })]} />)
    const block = screen.getByRole('alert')
    expect(block.textContent).toContain(t.arbitration_you)
    expect(within(block).getByText('money back')).toBeTruthy()
    expect(within(block).getByText('refunded')).toBeTruthy()
  })

  it('the other side\'s one names the other person and holds no reason', () => {
    renderApp(<ChatArbitrationView chatId={CHAT} arbitrations={[item({ mine: false, reason: null })]} />)
    const block = screen.getByRole('alert')
    expect(block.textContent).toContain(t.arbitration_other)
    expect(block.textContent).not.toContain(t.arbitration_reason)
    expect(block.textContent).not.toContain(t.arbitration_decision)
  })

  it('several stand in the order given, one block each', () => {
    renderApp(<ChatArbitrationView chatId={CHAT} arbitrations={[item({ id: 'a1', status: 'done', reason: 'first', decision: 'closed' }), item({ id: 'a2', reason: 'second' })]} />)
    expect(screen.getAllByRole('alert').map((block) => (block.textContent?.includes('first') ? 'first' : 'second'))).toEqual(['first', 'second'])
  })

  it('a reason and a decision with markup stay text', () => {
    const { container } = renderApp(<ChatArbitrationView chatId={CHAT} arbitrations={[item({ status: 'done', reason: XSS, decision: `<b>${XSS}</b>` })]} />)
    expect(screen.getByText(XSS)).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })
})
