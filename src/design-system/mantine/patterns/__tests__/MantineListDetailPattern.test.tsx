/**
 * MantineListDetailPattern (Task 993 AC1, Revision 1 F6) — the list column and the reading pane adapt at the mobile gate (640px) with Mantine's responsive style
 * props and `hiddenFrom`, which are CSS media queries: no `useMediaQuery`, so the server markup is already the final layout and a phone never paints a
 * two-column frame first. jsdom has no layout, so the tests read what the server sends:
 *  - the list, the pane and (with a selection) the Back button are all in the server markup;
 *  - below 640px the list hides when `hasSelection` and the pane hides when it is not, from 640px both show;
 *  - the Back button carries Mantine's `hiddenFrom="sm"` class, is rendered only with a selection, and calls `onBack`.
 */
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { theme } from '@/design-system/mantine/theme'
import { MantineListDetailPattern } from '../MantineListDetailPattern'
import { renderApp, setViewport } from './viewportKit'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function pattern(hasSelection: boolean, onBack: () => void = () => {}, fill?: boolean) {
  return (
    <MantineListDetailPattern
      fill={fill}
      list={<div data-testid="the-list">list</div>}
      detail={<div data-testid="the-pane">pane</div>}
      hasSelection={hasSelection}
      backLabel="Back to the list"
      onBack={onBack}
    />
  )
}

function serverMarkup(hasSelection: boolean, fill?: boolean): string {
  return renderToString(<MantineProvider theme={theme} env="test">{pattern(hasSelection, undefined, fill)}</MantineProvider>)
}

/** The element's opening tag of the first element in the markup whose opening tag contains `marker`. */
function openingTag(markup: string, marker: string): string {
  const at = markup.indexOf(marker)
  expect(at, `${marker} is in the markup`).toBeGreaterThan(-1)
  return markup.slice(markup.lastIndexOf('<', at), markup.indexOf('>', at) + 1)
}

/**
 * Mantine writes a responsive style prop as a `<style data-mantine-styles="inline">` next to the element: `.<class>{below 640px}@media(min-width: 40em){.<class>{from 640px}}`
 * (`sm` is 40em in the theme). `testId` names a child of the column's wrapper (the list, or the detail inside the pane's Stack); the wrapper is the nearest ancestor with that class.
 */
function ruleOf(markup: string, testId: string): { baseRule: string; fromRule: string } {
  const at = markup.indexOf(`data-testid="${testId}"`)
  expect(at, `${testId} is in the markup`).toBeGreaterThan(-1)
  const before = markup.slice(0, at)
  const classes = [...before.matchAll(/class="[^"]*?(__m__-[^\s"]+)[^"]*"/g)]
  const wrapper = classes[classes.length - 1]?.[1] ?? ''
  const css = [...markup.matchAll(/<style data-mantine-styles="inline">(.*?)<\/style>/g)].map((m) => m[1]).join('')
  const escaped = wrapper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rules = [...css.matchAll(new RegExp(`\\.${escaped}\\{([^}]*)\\}`, 'g'))].map((m) => m[1])
  expect(rules, `the rules of ${wrapper}`).toHaveLength(2)
  return { baseRule: rules[0], fromRule: rules[1] }
}

function displayRules(markup: string, testId: string): { below: string | undefined; from: string | undefined } {
  const { baseRule, fromRule } = ruleOf(markup, testId)
  return { below: /display:(\w+)/.exec(baseRule)?.[1], from: /display:(\w+)/.exec(fromRule)?.[1] }
}

describe('MantineListDetailPattern — the server markup is the final layout', () => {
  it('an item selected: the list, the pane and the Back button are all in the server markup', () => {
    const markup = serverMarkup(true)
    expect(markup).toContain('data-testid="the-list"')
    expect(markup).toContain('data-testid="the-pane"')
    expect(markup).toContain('Back to the list')
  })

  it('the Back button carries the class of Mantine\'s `hiddenFrom="sm"`, so it is gone from 640px', () => {
    const tag = openingTag(serverMarkup(true), '<button')
    expect(tag).toContain('mantine-hidden-from-sm')
  })

  it('nothing selected: the list and the pane are in the server markup, and there is no Back button', () => {
    const markup = serverMarkup(false)
    expect(markup).toContain('data-testid="the-list"')
    expect(markup).toContain('data-testid="the-pane"')
    expect(markup).not.toContain('<button')
    expect(markup).not.toContain('Back to the list')
  })

  it('an item selected: below 640px the list is `display: none` and the pane shows; from 640px both are `display: block`', () => {
    const markup = serverMarkup(true)
    expect(displayRules(markup, 'the-list')).toEqual({ below: 'none', from: 'block' })
    expect(displayRules(markup, 'the-pane')).toEqual({ below: 'block', from: 'block' })
  })

  it('nothing selected: below 640px the list shows and the pane is `display: none`; from 640px both are `display: block`', () => {
    const markup = serverMarkup(false)
    expect(displayRules(markup, 'the-list')).toEqual({ below: 'block', from: 'block' })
    expect(displayRules(markup, 'the-pane')).toEqual({ below: 'none', from: 'block' })
  })

  it('the scroll bounds start at 640px: the columns carry `max-height` only inside the 40em media query', () => {
    const markup = serverMarkup(true)
    for (const testId of ['the-list', 'the-pane']) {
      const css = ruleOf(markup, testId)
      expect(css.fromRule, testId).toContain('max-height:70dvh')
      expect(css.baseRule, testId).not.toContain('max-height')
    }
  })

  it('[LIST-30] from 640px the list column is 30% of the row and the pane takes the rest; below it neither has a width of its own', () => {
    for (const fill of [undefined, true]) {
      const list = ruleOf(serverMarkup(true, fill), 'the-list')
      expect(list.fromRule).toContain('width:30%')
      expect(list.fromRule).toContain('flex:0 0 auto')
      expect(list.baseRule).not.toContain('width:30%')
      expect(ruleOf(serverMarkup(true, fill), 'the-pane').fromRule).toContain('flex:1 1 0%')
      const line = openingTag(serverMarkup(true, fill), 'mantine-Divider-root')
      expect(line).toContain('data-orientation="vertical"')
      expect(line).toContain('mantine-visible-from-sm')
    }
  })

  it('the Back button comes before the pane\'s own content (the first control of the pane)', () => {
    const markup = serverMarkup(true)
    expect(markup.indexOf('Back to the list')).toBeGreaterThan(-1)
    expect(markup.indexOf('Back to the list')).toBeLessThan(markup.indexOf('data-testid="the-pane"'))
  })
})

describe('MantineListDetailPattern — fill (Task 1235 R3-9)', () => {
  it('[1235-FILL] takes the height its page gives: no bounded column, the pane a column that holds its item; without fill as before', () => {
    expect(serverMarkup(true)).toContain('70dvh')
    expect(serverMarkup(true, true)).not.toContain('70dvh')
    expect(displayRules(serverMarkup(true, true), 'the-pane')).toEqual({ below: 'flex', from: 'flex' })
    expect(displayRules(serverMarkup(false, true), 'the-pane').below).toBe('none')
    expect(displayRules(serverMarkup(true, true), 'the-list')).toEqual(displayRules(serverMarkup(true), 'the-list'))
  })
})

describe('MantineListDetailPattern — the first client render is the same layout on every width', () => {
  it.each([320, 639, 640, 1440])('%ipx, an item selected: the list, the pane and the Back button are all mounted at once', (width) => {
    setViewport(width)
    renderApp(pattern(true))
    expect(screen.getByTestId('the-list')).toBeInTheDocument()
    expect(screen.getByTestId('the-pane')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to the list' })).toBeInTheDocument()
  })

  it.each([320, 640, 1440])('%ipx, nothing selected: the list and the pane are mounted, no Back button', (width) => {
    setViewport(width)
    renderApp(pattern(false))
    expect(screen.getByTestId('the-list')).toBeInTheDocument()
    expect(screen.getByTestId('the-pane')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back to the list' })).toBeNull()
  })

  it('the Back button is the first control of the pattern and calls onBack', () => {
    setViewport(320)
    const onBack = vi.fn()
    const { container } = renderApp(pattern(true, onBack))
    const back = screen.getByRole('button', { name: 'Back to the list' })
    expect(container.querySelector('button')).toBe(back)
    fireEvent.click(back)
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})
