/**
 * Task 994 (AC6): the cabinet profile tab and the three views of the agent flow are on canonical Mantine. Each file is read from disk; no legacy part is imported, no `className`
 * is set, `cn` is not used, and the legacy `AdminUserAvatar` is gone (the tab uses `AdminUserAvatarField`).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const FILES = [
  'src/modules/cabinet/components/ProfileTab.tsx',
  'src/modules/cabinet/components/AgentUpgradeDialogView.tsx',
  'src/modules/cabinet/components/CabinetCompanyField.tsx',
  'src/modules/cabinet/components/AddCompanyModalView.tsx',
]
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

describe('the agent flow of the cabinet is canonical Mantine (Task 994 AC6)', () => {
  it('the scan reads four files that exist and are not empty', () => {
    for (const file of FILES) {
      expect(existsSync(path.join(ROOT, file)), file).toBe(true)
      expect(read(file).length, `${file}: not empty`).toBeGreaterThan(500)
    }
  })

  it.each(FILES)('%s imports nothing from `@/components/ui`', (file) => {
    expect(read(file)).not.toMatch(/from\s+['"]@\/components\/ui(\/|['"])/)
  })

  it.each(FILES)('%s sets no `className` and does not use `cn`', (file) => {
    const source = read(file)
    expect(source, 'className').not.toMatch(/\bclassName\s*=/)
    expect(source, 'cn( call').not.toMatch(/\bcn\s*\(/)
    expect(source, 'cn import').not.toMatch(/import\s*\{[^}]*\bcn\b[^}]*\}\s*from/)
  })

  it('the legacy AdminUserAvatar is gone and the tab does not import it', () => {
    expect(existsSync(path.join(ROOT, 'src/components/admin/AdminUserAvatar.tsx'))).toBe(false)
    expect(read(FILES[0])).not.toMatch(/AdminUserAvatar['"]/)
    expect(read(FILES[0])).toMatch(/AdminUserAvatarField/)
  })
})
