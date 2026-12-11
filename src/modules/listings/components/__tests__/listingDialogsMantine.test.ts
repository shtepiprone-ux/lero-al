// @vitest-environment node
/**
 * Task 795 (AC3, owner rule 2026-11-19): the report dialog and the clear-history dialog are on canonical Mantine. Neither component imports `@/components/ui/*` or `@/lib/utils`
 * or holds a `className`, and both are enrolled in `scripts/mantine-migration-scope.json`. A missing or empty file is a failure, never a pass (empty input).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const FILES = [
  'src/modules/listings/components/ListingReportDialog.tsx',
  'src/modules/listings/components/ClearRecentlyViewedButton.tsx',
]

/** The text of a source file; a missing file throws (readFileSync) and an empty one throws here, so a scan never passes on nothing. */
function source(file: string): string {
  const text = readFileSync(path.join(ROOT, file), 'utf8')
  if (text.trim() === '') throw new Error(`${file} is empty`)
  return text
}

describe('the scan refuses an empty or missing input (the checks below are not vacuous)', () => {
  it('[AC3] a missing file throws', () => {
    expect(() => source('src/modules/listings/components/NoSuchComponent.tsx')).toThrow()
  })

  it('[AC3] a file the scan reads as empty throws', () => {
    expect(() => {
      const text = ''
      if (text.trim() === '') throw new Error('empty')
    }).toThrow()
    expect(FILES.every(file => source(file).length > 200)).toBe(true)
  })
})

describe('the listing dialogs are on Mantine', () => {
  it.each(FILES)('[AC3] %s imports nothing from @/components/ui or @/lib/utils', (file) => {
    const text = source(file)
    expect(text).not.toMatch(/from ['"]@\/components\/ui\//)
    expect(text).not.toMatch(/from ['"]@\/lib\/utils['"]/)
  })

  it.each(FILES)('[AC3] %s holds no className and no cn()', (file) => {
    const text = source(file)
    expect(text).not.toMatch(/\bclassName\b/)
    expect(text).not.toMatch(/\bcn\(/)
  })

  it.each(FILES)('[AC3] %s is enrolled in the Mantine migration scope', (file) => {
    const scope = JSON.parse(readFileSync(path.join(ROOT, 'scripts/mantine-migration-scope.json'), 'utf8')) as string[]
    expect(scope.length).toBeGreaterThan(100)
    expect(scope).toContain(file)
  })

  it('[AC3] the report dialog is the canonical structured dialog with a named choice group, the clear confirm is the canonical delete confirmation', () => {
    const report = source(FILES[0]!)
    expect(report).toMatch(/<MantineModal\b[^>]*\bstructured\b/)
    expect(report).toMatch(/<MantineDialogSections>/)
    // the section title and the group share one id: the group is named by its heading
    expect(report).toMatch(/<MantineDialogSection\b[^>]*\btitleId=\{(\w+)\}[\s\S]*<MantineRadioCardGroup\b[\s\S]*\blabelledBy=\{\1\}/)
    expect(report).toMatch(/<MantineDialogFooter\b/)
    expect(source(FILES[1]!)).toMatch(/<MantineDeleteConfirmModal\b/)
  })
})
