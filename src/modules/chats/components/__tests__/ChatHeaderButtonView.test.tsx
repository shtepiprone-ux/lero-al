/**
 * ChatHeaderButtonView (Task 1235 AC8) — the header icon of the chats: a link to `/<locale>/messages` with the number of unread chats.
 *  - it is a link (not a button), the icon-only control keeps its 44 px target, and its accessible name carries the count;
 *  - nothing shows at 0, the number shows up to 99, `99+` above it (the bell's rule);
 *  - the indicator takes the bell's tokens (size, offset, red.5).
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import { ChatHeaderButtonView } from '../ChatHeaderButtonView'

const t = messages.chats as Record<string, string>
const HREF = '/en/messages'

beforeEach(() => setViewport(1280))
afterEach(() => cleanup())

describe('ChatHeaderButtonView', () => {
  it('is a link to the messages page, named by the page', () => {
    renderApp(<ChatHeaderButtonView count={0} href={HREF} />)
    const link = screen.getByRole('link', { name: messages.nav.messages })
    expect(link.getAttribute('href')).toBe(HREF)
  })

  it('shows no number at 0', () => {
    const { container } = renderApp(<ChatHeaderButtonView count={0} href={HREF} />)
    expect(container.querySelector('.mantine-Indicator-indicator')).toBeNull()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('shows the number of unread chats and names it for a screen reader', () => {
    renderApp(<ChatHeaderButtonView count={7} href={HREF} />)
    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByRole('link', { name: t.header_unread.split('{count}').join('7') })).toBeTruthy()
  })

  it('shows 99 as it is and 100 or more as 99+', () => {
    const { unmount } = renderApp(<ChatHeaderButtonView count={99} href={HREF} />)
    expect(screen.getByText('99')).toBeTruthy()
    unmount()
    renderApp(<ChatHeaderButtonView count={250} href={HREF} />)
    expect(screen.getByText('99+')).toBeTruthy()
    expect(screen.getByRole('link', { name: t.header_unread.split('{count}').join('99+') })).toBeTruthy()
  })

  it('keeps the 44 px target of the other header icons', () => {
    renderApp(<ChatHeaderButtonView count={0} href={HREF} />)
    const link = screen.getByRole('link', { name: messages.nav.messages })
    expect(link.getAttribute('style') ?? '').toMatch(/--ai-size|min-height|min-width/)
  })
})
