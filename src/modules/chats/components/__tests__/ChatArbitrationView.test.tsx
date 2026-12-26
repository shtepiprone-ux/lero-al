/**
 * ChatArbitrationView (Task 1238 AC7) — what a side of a chat sees under its messages: the short chat ID as a button that copies the whole ID, and the line that says the administration
 * may view the chat in a dispute. The arbitrations themselves are the pinned line and the system messages of `ChatThreadView` (owner, 2026-12-25), tested there.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import { ChatArbitrationView } from '../ChatArbitrationView'

const t = messages.chats as Record<string, string>
const CHAT = '33333333-3333-4333-8333-333333333333'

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
  it('[1238-NO-NOTICE] shows the first 8 characters, names the whole ID, copies it, and says nothing about who reads the chat (owner, 2026-12-26)', () => {
    renderApp(<ChatArbitrationView chatId={CHAT} />)
    const button = screen.getByRole('button', { name: t.arbitration_copy_id.replace('{id}', CHAT) })
    expect(button.textContent).toContain('33333333')
    expect(button.textContent).not.toContain(CHAT)
    fireEvent.click(button)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(CHAT)
    expect(screen.getByRole('button', { name: t.arbitration_id_copied })).toBeTruthy()
    expect(screen.queryByText(/administration/i)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
