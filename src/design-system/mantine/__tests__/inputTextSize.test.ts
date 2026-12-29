/**
 * The text size of a field on a touch screen (owner, 2026-12-29, "fix now"): Safari on iOS zooms the page in on a focused field whose text is under 16px.
 * jsdom applies no media query, so the rule itself is read from the stylesheet.
 */
import { readFileSync } from 'node:fs'
import postcss, { type AtRule, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'
import { theme } from '../theme'

function touchRules(): Rule[] {
  const rules: Rule[] = []
  postcss.parse(readFileSync('src/design-system/mantine/input-chrome.css', 'utf8')).walkAtRules('media', (media: AtRule) => {
    if (media.params === '(pointer: coarse)') media.walkRules((rule) => { rules.push(rule) })
  })
  return rules
}
const sizeOf = (selector: string) => {
  const rule = touchRules().find((r) => r.selectors.includes(selector))
  let size: string | undefined
  rule?.walkDecls('font-size', (decl) => { size = decl.value })
  return size
}

describe('the text of a field on a touch screen', () => {
  it.each(['.mantine-Input-input', 'input', 'textarea', 'select', "[contenteditable='true']"])('%s takes the md size', (selector) => {
    expect(sizeOf(selector)).toBe('var(--mantine-font-size-md)')
  })

  it('a list trigger gives the bigger text the room beside its arrow, so a phone code or a year is not cut', () => {
    const rule = touchRules().find((r) => r.selector.includes('[readonly]') && r.selector.includes('[data-combobox-chevron]'))
    let room: string | undefined
    rule?.walkDecls('padding-inline-end', (decl) => { room = decl.value })
    expect(room).toBe('var(--mantine-spacing-2xl)')
  })

  it('the md size is 16px, the smallest text Safari on iOS does not zoom in on', () => {
    expect(theme.fontSizes?.md).toBe('1rem')
  })
})
