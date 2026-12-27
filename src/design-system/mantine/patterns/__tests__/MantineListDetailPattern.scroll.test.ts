/**
 * MantineListDetailPattern (Task 1245 AC22, R1-13): from 640px a column keeps the wheel. jsdom has no scrolling, so the test reads the one style rule that does it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '..', 'MantineListDetailPattern.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('MantineListDetailPattern columns', () => {
  it('[SCROLL-CONTAIN] from 640px a column scrolls by itself and passes nothing on to the page; below it no rule', () => {
    const rule = css.match(/@media \(min-width: 40em\) \{\s*\.scroll \{([^}]*)\}\s*\}/)
    expect(rule).not.toBeNull()
    expect(rule?.[1]).toMatch(/overflow-y:\s*auto;/)
    expect(rule?.[1]).toMatch(/overscroll-behavior:\s*contain;/)
    expect(css.replace(rule?.[0] ?? '', '').trim()).toBe('')
  })
})
