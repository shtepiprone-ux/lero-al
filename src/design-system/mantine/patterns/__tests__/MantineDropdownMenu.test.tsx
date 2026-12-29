/**
 * MantineDropdownMenu — an anchored menu from 640px, a bottom sheet of 44px rows below it (Task 923 Revision 7).
 * Covers: the 639 / 640 boundary, every item reachable in both presentations, item actions (and a disabled item / disabled menu doing nothing),
 * the current item marked, a destructive colour, and the focus rule of WCAG 2.4.3: the control that was pressed takes the focus before the menu opens
 * (also a toolbar button that prevents the mousedown focus), so the menu returns it there when it closes.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { MantineDropdownMenu, type DropdownMenuItemDef } from '../MantineDropdownMenu'
import { renderApp, setViewport } from './viewportKit'

const onEdit = vi.fn()
const onDelete = vi.fn()
const onOff = vi.fn()
const items: DropdownMenuItemDef[] = [
  { label: 'Edit', onClick: onEdit, active: true },
  { label: 'Archive', onClick: onOff, disabled: true },
  { label: 'Delete', onClick: onDelete, color: 'red', separator: true },
]

beforeEach(() => { vi.clearAllMocks(); setViewport(1024) })

function menu(extra: Partial<React.ComponentProps<typeof MantineDropdownMenu>> = {}) {
  return renderApp(<MantineDropdownMenu trigger={<button type="button">Actions</button>} items={items} title="Listing actions" {...extra} />)
}

describe('presentation', () => {
  it('is an anchored menu at 1024 and at exactly 640', () => {
    for (const w of [1024, 640]) {
      setViewport(w)
      const { unmount } = menu()
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
      expect(document.querySelector('.mantine-Menu-dropdown'), `${w}px`).not.toBeNull()
      expect(document.querySelector('.mantine-Drawer-content'), `${w}px`).toBeNull()
      unmount()
    }
  })

  it('is a bottom sheet at 639 and at 320', () => {
    for (const w of [639, 320]) {
      setViewport(w)
      const { unmount } = menu()
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
      expect(document.querySelector('.mantine-Drawer-content'), `${w}px`).not.toBeNull()
      expect(document.querySelector('.mantine-Menu-dropdown'), `${w}px`).toBeNull()
      unmount()
    }
  })

  it('lists every item, label whole, in both presentations', () => {
    for (const w of [1024, 320]) {
      setViewport(w)
      const { unmount } = menu()
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
      for (const label of ['Edit', 'Archive', 'Delete']) expect(screen.getByText(label), `${w}px`).toBeInTheDocument()
      unmount()
    }
  })

  it('the sheet shows its title', () => {
    setViewport(320)
    menu()
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(screen.getByText('Listing actions')).toBeInTheDocument()
  })

  // Task 1269 Revision 1 (F2): the sheet is a dialog, and a dialog has a name (APG, dialog): its visible title, or words given to it
  it('the sheet is named by its title', async () => {
    setViewport(320)
    menu()
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(await screen.findByRole('dialog', { name: 'Listing actions' })).toBeInTheDocument()
  })

  it('a sheet with no visible title is named by `name`, which it does not show', async () => {
    setViewport(320)
    renderApp(<MantineDropdownMenu trigger={<button type="button">Actions</button>} items={items} name="Language" />)
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(await screen.findByRole('dialog', { name: 'Language' })).toBeInTheDocument()
    expect(screen.getByText('Language')).toHaveClass('mantine-VisuallyHidden-root')
  })
})

describe('items', () => {
  it.each([1024, 320])('an item runs its action (%ipx)', (w) => {
    setViewport(w)
    menu()
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    fireEvent.click(screen.getByText('Delete'))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it.each([1024, 320])('a disabled item does nothing (%ipx)', (w) => {
    setViewport(w)
    menu()
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    fireEvent.click(screen.getByText('Archive'))
    expect(onOff).not.toHaveBeenCalled()
  })

  it.each([1024, 320])('a disabled menu opens neither presentation (%ipx)', (w) => {
    setViewport(w)
    menu({ disabled: true })
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(document.querySelector('.mantine-Menu-dropdown')).toBeNull()
    expect(document.querySelector('.mantine-Drawer-content')).toBeNull()
  })

  it.each([1024, 320])('an item with an address is a link to it, and pressing it closes the menu (%ipx)', async (w) => {
    setViewport(w)
    renderApp(<MantineDropdownMenu trigger={<button type="button">Actions</button>} items={[{ label: 'All chats', href: '/en/messages' }]} name="Chats" />)
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    const link = await screen.findByRole(w < 640 ? 'link' : 'menuitem', { name: 'All chats' })
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe('/en/messages')
    link.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(link)
    await waitFor(() => expect(screen.queryByText('All chats')).toBeNull())
  })

  // A colour may name its shade (`brand.8`): the light brand shades fail WCAG 1.4.3 (4.5:1) as menu text
  it('the sheet paints an item with the shade its colour names, or with shade 6', () => {
    setViewport(320)
    renderApp(<MantineDropdownMenu trigger={<button type="button">Actions</button>} name="Account" items={[
      { label: 'Admin', color: 'brand.8', icon: <span data-testid="admin-icon" /> },
      { label: 'Leave', color: 'red', icon: <span data-testid="leave-icon" /> },
    ]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(screen.getByTestId('admin-icon').parentElement!.getAttribute('style')).toContain('var(--mantine-color-brand-8)')
    expect(screen.getByTestId('leave-icon').parentElement!.getAttribute('style')).toContain('var(--mantine-color-red-6)')
    expect(screen.getByText('Admin').getAttribute('style')).toContain('var(--mantine-color-brand-8)')
  })

  // Mantine's Menu.Item drops the shade of its `color`, so the menu passes a named shade to the item itself
  it('the anchored menu paints an item with the shade its colour names', () => {
    menu({ items: [{ label: 'Admin', color: 'brand.8' }] })
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(screen.getByRole('menuitem', { name: 'Admin' }).getAttribute('style')).toContain('var(--mantine-color-brand-8)')
  })

  // A shade given to Menu.Item makes its hover a solid dark fill, red words on dark red (1.18:1; owner, 2026-12-29): the item gets the colour alone
  it.each([false, true])('an item whose colour names a shade keeps the light hover of its colour (full-width trigger: %s)', (fullWidthTrigger) => {
    menu({ items: [{ label: 'Admin', color: 'brand.8' }], fullWidthTrigger })
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    const item = screen.getByRole('menuitem', { name: 'Admin' })
    expect(item.style.getPropertyValue('--menu-item-hover')).toBe('var(--mantine-color-brand-light-hover)')
    expect(item.style.color).toBe('var(--mantine-color-brand-8)')
  })

  it('the current item is marked on the desktop menu', () => {
    menu()
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(document.querySelector('[data-active]')).not.toBeNull()
    expect(document.querySelector('[data-active]')?.textContent).toContain('Edit')
  })
})

describe('focus (WCAG 2.4.3)', () => {
  const choices: DropdownMenuItemDef[] = [{ label: 'Off', active: false }, { label: 'Weekly', active: true }]
  const marked = () => [...document.querySelectorAll('.mantine-Drawer-content [data-autofocus]')].map(node => node.textContent)

  it('a sheet of choices opens on the current one when the menu asks for it (APG listbox: focus is set on the selected option)', async () => {
    setViewport(320)
    renderApp(<MantineDropdownMenu trigger={<button type="button">Actions</button>} items={choices} name="E-mails" focusCurrent />)
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    await waitFor(() => expect(marked()).toEqual(['Weekly']))
  })

  it('other menus open as before, with no item marked for the first focus', async () => {
    setViewport(320)
    renderApp(<MantineDropdownMenu trigger={<button type="button">Actions</button>} items={choices} name="E-mails" />)
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    await screen.findByText('Weekly')
    expect(marked()).toEqual([])
  })

  it('the pressed trigger takes the focus before the sheet opens, even when its mousedown never focused it', () => {
    setViewport(320)
    menu()
    const trigger = screen.getByRole('button', { name: 'Actions' })
    expect(document.activeElement).not.toBe(trigger)
    fireEvent.click(trigger)
    expect(document.activeElement).toBe(trigger)
  })

  it('the pressed trigger takes the focus before the desktop menu opens', () => {
    menu()
    const trigger = screen.getByRole('button', { name: 'Actions' })
    fireEvent.click(trigger)
    // the capture handler of the wrapper focused it before Mantine opened the menu, so the menu has something to return the focus to
    expect(document.activeElement).toBe(trigger)
  })
})
