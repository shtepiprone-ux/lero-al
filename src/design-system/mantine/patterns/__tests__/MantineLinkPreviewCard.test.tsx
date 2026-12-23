/**
 * MantineLinkPreviewCard (Task 1242 Revision 1, R1-4): the card is one link, so a keyboard reaches it, and it shows Mantine's focus ring (`mantine-focus-auto`, given to every `Card` by the
 * theme). The ring itself is drawn by CSS, which jsdom does not apply: the report measures it in a browser.
 */
import React from 'react'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MantineLinkPreviewCard } from '../MantineLinkPreviewCard'
import { renderApp, setViewport } from './viewportKit'

beforeEach(() => setViewport(1280))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('MantineLinkPreviewCard', () => {
  it.each([
    ['loading', null],
    ['read', { title: 'A flat', description: null, image: null }],
  ])('while %s, the link that is the card holds the focus ring class', (_name, preview) => {
    renderApp(<MantineLinkPreviewCard href="https://example.com/flat" host="example.com" preview={preview} />)
    expect(screen.getByRole('link').classList).toContain('mantine-focus-auto')
  })
})
