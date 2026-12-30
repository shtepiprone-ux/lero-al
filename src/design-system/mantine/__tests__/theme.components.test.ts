// @vitest-environment node
/**
 * Component rules of the project theme that are FUNCTIONS (Task 923 Revision 7): the badge tint, the progress bar height, the radio dot, the slider track, the
 * notification and alert colours. Each is called directly with a merged Mantine theme, so a colour that does not exist in the theme, a size nobody listed or a
 * missing prop gives the documented fallback instead of an `undefined` variable in the page's style.
 */
import { createHash } from 'node:crypto'
import { DEFAULT_THEME, mergeMantineTheme, v8CssVariablesResolver, type MantineTheme } from '@mantine/core'
import { createElement, type FunctionComponent, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { decorators } from '../../../../.storybook/preview'
import { MantineRootProvider } from '../MantineRootProvider'
import { theme } from '../theme'

describe('[MANTINE9-CURSOR] buttons keep the hand, choice controls keep the arrow', () => {
  it('the theme asks for the hand pointer', () => expect(theme.cursorType).toBe('pointer'))

  it.each([['Checkbox', 'root'], ['Radio', 'root'], ['Switch', 'root'], ['RadioIndicator', 'indicator']])('%s keeps the arrow', (name, slot) => {
    const styled = (theme.components as unknown as Record<string, { styles?: Record<string, Record<string, unknown> | undefined> }>)[name].styles
    expect(styled?.[slot]?.['--mantine-cursor-type']).toBe('default')
  })
})

const mantine = mergeMantineTheme(DEFAULT_THEME, theme as never) as MantineTheme
type Fn = (t: MantineTheme, props: Record<string, unknown>) => Record<string, Record<string, unknown>>
const component = (name: string) => (theme.components as unknown as Record<string, { vars?: Fn; styles?: Fn | Record<string, unknown>; defaultProps?: Record<string, unknown> }>)[name]
const vars = (name: string, props: Record<string, unknown> = {}) => component(name).vars!(mantine, props)
const styles = (name: string, props: Record<string, unknown> = {}) => (component(name).styles as Fn)(mantine, props)

describe('Badge', () => {
  it('is a filled pill unless told otherwise', () => {
    expect(component('Badge').defaultProps).toMatchObject({ radius: 'pill', variant: 'filled', size: 'sm' })
  })

  it('only the "light" variant gets the neutral tint from its colour; any other variant keeps Mantine\'s own look', () => {
    expect(vars('Badge', { variant: 'filled', color: 'red' })).toEqual({ root: {} })
    expect(vars('Badge', {})).toEqual({ root: {} })
    expect(vars('Badge', { variant: 'light', color: 'red' })).toEqual({ root: { '--badge-bg': 'var(--mantine-color-red-2)', '--badge-color': 'var(--mantine-color-red-7)' } })
  })

  it('a light badge with no colour uses the theme\'s primary colour', () => {
    const out = vars('Badge', { variant: 'light' })
    expect(out.root['--badge-bg']).toBe(`var(--mantine-color-${mantine.primaryColor}-2)`)
  })

  it('a colour that is not in the theme (a literal) is not turned into a variable that does not exist', () => {
    expect(vars('Badge', { variant: 'light', color: '#ff0000' })).toEqual({ root: {} })
    expect(vars('Badge', { variant: 'light', color: 'rgb(1,2,3)' })).toEqual({ root: {} })
  })
})

// WCAG 2.2 SC 1.4.3: the initials of an avatar are small text, so they need 4.5:1 against the tint they stand on.
describe('Avatar initials in the primary colour', () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((v) => v / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const css = v8CssVariablesResolver(mantine).light

  it('[AVATAR-CONTRAST] reach 4.5:1 on their tint, over white and over gray-50', () => {
    const [r, g, b, alpha] = css['--mantine-color-brand-light'].match(/[\d.]+/g)!.map(Number)
    const written = String(component('Avatar').vars?.(mantine, { color: 'brand' }).root['--avatar-color'] ?? css['--mantine-color-brand-light-color'])
    const text = luminance(channels(mantine.colors.brand[Number(written.match(/brand-(\d)/)![1])]))
    for (const page of ['#ffffff', mantine.colors.gray[0]]) {
      const under = channels(page)
      const fill = luminance([r, g, b].map((v, i) => v * alpha + under[i] * (1 - alpha)))
      expect((fill + 0.05) / (text + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('leaves another colour and another variant as Mantine draws them', () => {
    expect(vars('Avatar', { color: 'gray' })).toEqual({ root: {} })
    expect(vars('Avatar', {})).toEqual({ root: {} })
    expect(vars('Avatar', { color: 'brand', variant: 'filled' })).toEqual({ root: {} })
  })
})

describe('Progress', () => {
  // Task 1213 (AC7): `xs` is the 4px line of the navigation progress; the other sizes stay as they were
  it.each([['xs', '0.25rem'], ['sm', '0.5rem'], ['md', '0.75rem'], ['lg', '1rem'], ['xl', '1.25rem']])('the size %s is %s tall', (size, height) => {
    expect(vars('Progress', { size }).root['--progress-size']).toBe(height)
  })

  it.each([[undefined], [12], ['huge'], [null]])('the size %j falls back to the medium height', (size) => {
    expect(vars('Progress', { size }).root['--progress-size']).toBe('0.75rem')
  })

  it('is a full pill', () => {
    expect(component('Progress').defaultProps).toEqual({ radius: 'pill' })
  })
})

describe('Radio and its card indicator', () => {
  it('a 20px circle (size sm) with a 10px dot, set once for every consumer', () => {
    expect(component('Radio').defaultProps).toEqual({ size: 'sm' })
    expect(vars('Radio').root['--radio-icon-size']).toBe('0.625rem')
    expect(component('RadioIndicator').defaultProps).toEqual({ size: 'sm' })
    expect(vars('RadioIndicator').indicator['--radio-icon-size']).toBe('0.625rem')
  })

  it('the label stays a touch target of at least 44px', () => {
    expect((component('Radio').styles as Record<string, Record<string, unknown>>).body.minHeight).toBe('2.75rem')
  })
})

describe('Slider and RangeSlider', () => {
  it('share one light track colour', () => {
    expect(vars('Slider').root['--slider-track-bg']).toBe('var(--mantine-color-gray-1)')
    expect(vars('RangeSlider').root['--slider-track-bg']).toBe('var(--mantine-color-gray-1)')
  })

  it('are thin sliders with a 12px thumb', () => {
    expect(component('Slider').defaultProps).toMatchObject({ size: 'xs', thumbSize: 12 })
    expect(component('RangeSlider').defaultProps).toMatchObject({ size: 'xs', thumbSize: 12 })
  })
})

describe('Notification and Alert take their accent from the colour given', () => {
  it('a notification without a colour is grey; with one it uses that colour for the accent, the tint and the glyph', () => {
    expect(styles('Notification').root.borderBottom).toBe('4px solid var(--mantine-color-gray-5)')
    const red = styles('Notification', { color: 'red' })
    expect(red.root.borderBottom).toBe('4px solid var(--mantine-color-red-5)')
    expect(red.icon.backgroundColor).toBe('var(--mantine-color-red-0)')
    expect(red.icon.color).toBe('var(--mantine-color-red-6)')
  })

  it('a notification title is 16px and bold enough to read', () => {
    expect(styles('Notification').title).toMatchObject({ fontSize: '1rem', fontWeight: 600 })
  })

  it('an alert without a colour uses the brand colour; with one it uses that colour for border, background and icon', () => {
    const brand = styles('Alert')
    expect(brand.root.borderColor).toBe('var(--mantine-color-brand-5)')
    expect(brand.root.backgroundColor).toBe('var(--mantine-color-brand-0)')
    const green = styles('Alert', { color: 'green' })
    expect(green.root.borderColor).toBe('var(--mantine-color-green-5)')
    expect(green.icon.color).toBe('var(--mantine-color-green-5)')
  })

  it('an alert keeps a readable body: 14px text with a 20px line', () => {
    expect(styles('Alert').message).toMatchObject({ fontSize: 'var(--mantine-font-size-sm)', lineHeight: '1.25rem' })
  })
})

// Task 1269 (AC2): Mantine 9 made the `light` variant a solid colour and `medium` 600. The page and the Stories keep those of 8.3.18, read from the
// style each provider writes.
describe('The two providers keep the light tint and the medium weight of Mantine 8', () => {
  const written = (css: string, name: string) => css.split(`${name}: `)[1]?.split(';')[0]
  const withMantine = decorators.find((decorator) => decorator.name === 'withMantine')!

  it.each([
    ['the application', createElement(MantineRootProvider as FunctionComponent, null, null)],
    ['Storybook', createElement(() => withMantine(() => createElement('i'), {} as never) as ReactElement)],
  ])('[MANTINE9-LOOK] %s: a light brand surface is a transparent tint and medium is 500', (_, provider) => {
    const css = renderToStaticMarkup(provider)
    // The site has one theme, Light: its colours stand in the `light` block, which follows the `dark` one
    const light = css.slice(css.indexOf('[data-mantine-color-scheme="light"]'))
    expect(written(light, '--mantine-color-brand-light')).toMatch(/^rgba\(\d+, \d+, \d+, 0\.1\)$/)
    expect(written(css, '--mantine-font-weight-medium')).toBe('500')
  })
})

// Task 1269 (AC3): each default that Mantine 9 changed is set back once, in the theme.
describe('The defaults Mantine 9 changed are those of Mantine 8', () => {
  it('[MANTINE9-TABS] a hidden tab panel is hidden with display: none, so its effects keep running', () => {
    expect(component('Tabs').defaultProps).toMatchObject({ keepMountedMode: 'display-none' })
  })

  it('[MANTINE9-POPOVER] an open list may change its side again', () => {
    expect(component('Popover').defaultProps).toMatchObject({ preventPositionChangeWhenVisible: false })
  })

  it('[MANTINE9-TOOLTIP] a tooltip is not hidden when its target is scrolled out of view', () => {
    expect(component('Tooltip').defaultProps).toEqual({ hideDetached: false })
  })

  it('[MANTINE9-NOTICES] only the notice under the pointer waits, and no notice is dragged or swiped away', () => {
    expect(component('Notifications').defaultProps).toEqual({ pauseResetOnHover: 'notification', allowDragDismiss: false, allowScrollDismiss: false })
  })

  it('[MANTINE9-BUTTON] the label of a button is not trimmed to its letters', () => {
    expect(styles('Button').label.textBoxTrim).toBe('none')
  })

  // The hashes are of the two path drawings of `PasswordToggleIcon` in @mantine/core 8.3.18.
  it.each([
    ['shown', true, '563a2f96da63566ca7b6c57c5e7b35f2c7ecbea561b11af1a1e4eec7bc7f8664'],
    ['hidden', false, '99e281ee4705ebb8c64491504abfd2a2e0925da94b2ba4a025e20294e7f6d280'],
  ])('[MANTINE9-EYE] the eye of a password field, password %s, is the drawing of 8.3.18 at 15px', (_, reveal, drawing) => {
    const icon = component('PasswordInput').defaultProps!.visibilityToggleIcon as FunctionComponent<{ reveal: boolean }>
    const svg = renderToStaticMarkup(createElement(icon, { reveal }))
    expect(svg).toContain('viewBox="0 0 15 15"')
    expect(svg).toContain('style="width:calc(0.9375rem * var(--mantine-scale));height:calc(0.9375rem * var(--mantine-scale))"')
    expect(createHash('sha256').update(/ d="([^"]+)"/.exec(svg)![1]).digest('hex')).toBe(drawing)
  })
})

// WCAG 2.2 SC 1.4.3 (Task 1269 R3-2): the words of an active item in the primary colour stand on its light tint, where the index-7 stop is under 4.5:1
describe('NavLink — the active item of a side menu can be read', () => {
  const darker = { root: { '--nl-color': 'var(--mantine-color-brand-8)' }, children: {} }

  it('takes the darker brand colour with no colour and with `brand`', () => {
    expect(vars('NavLink')).toEqual(darker)
    expect(vars('NavLink', { color: 'brand' })).toEqual(darker)
  })

  it('keeps the colour it asks for otherwise, and its text on a filled background', () => {
    expect(vars('NavLink', { color: 'red' })).toEqual({ root: {}, children: {} })
    expect(vars('NavLink', { variant: 'filled' })).toEqual({ root: {}, children: {} })
  })
})

// Owner, 2026-12-28: a menu item that asks for red is red on the desktop menu too, as on the phone sheet
describe('Menu item colour', () => {
  it('leaves the colour a menu item asks for, and is gray without one', () => {
    const styles = theme.components!.Menu!.styles as { item: { color: string } }
    expect(styles.item.color).toBe('var(--menu-item-color, var(--mantine-color-gray-7))')
  })
})
