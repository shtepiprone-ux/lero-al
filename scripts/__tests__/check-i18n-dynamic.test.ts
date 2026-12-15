// @vitest-environment node
/**
 * The site of every entry of scripts/i18n-dynamic-manifest.json names the line of its translation call (owner,
 * 2026-12-13, translated: "fix these holes at once and cover the gaps with gates"): 29 of the 34 sites had named a line
 * past the end of their file or a line with no translation call after the code moved, and the checker only asked for a
 * non-empty string. The checker reads its files from the folder above its own, so each case runs a copy of it in a
 * temporary folder of decoy files.
 *
 * Run: npx vitest run scripts/__tests__/check-i18n-dynamic.test.ts
 */

import { describe, it, expect, afterEach } from 'vitest'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

const SCRIPT = resolve(process.cwd(), 'scripts', 'check-i18n-dynamic.mjs')
const SOURCE = [
  "import { useTranslations } from 'next-intl'",
  'export function label(k: string, s: string) {',
  "  const t = useTranslations('ns')",
  '  return t(`a_${k}`)',
  '}',
  "export const fixed = (t: (k: string) => string) => t('a_x')",
  "export const other = (t: (k: string) => string) => t('b_y')",
  'export const plain = 1',
  'export const viaSafe = (safeT: Function, t: unknown, id: string) => safeT(t, `${id}_title`)',
  "export const viaTu = (tu: (k: string) => string, s: string) => tu(`a_${s}`)",
].join('\n')

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function run(site: string) {
  const root = mkdtempSync(join(tmpdir(), 'i18n-dynamic-'))
  dirs.push(root)
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'messages'))
  mkdirSync(join(root, 'src'))
  copyFileSync(SCRIPT, join(root, 'scripts', 'check-i18n-dynamic.mjs'))
  for (const locale of ['sq', 'en', 'uk', 'it']) writeFileSync(join(root, 'messages', `${locale}.json`), JSON.stringify({ ns: { a_x: 'x' } }))
  writeFileSync(join(root, 'scripts', 'i18n-dynamic-manifest.json'), JSON.stringify({ entries: [{ id: 'e', site, namespace: 'ns', keys: ['a_x'] }] }))
  writeFileSync(join(root, 'scripts', 'i18n-dynamic-baseline.json'), '{}')
  writeFileSync(join(root, 'src', 'a.ts'), SOURCE)
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'check-i18n-dynamic.mjs')], { cwd: root, encoding: 'utf8' })
  return { status: r.status, out: `${r.stdout}${r.stderr}` }
}

describe('check-i18n-dynamic: the site of a manifest entry', () => {
  it('passes a line with a translation call whose key is built at run time', () => {
    expect(run('src/a.ts:4')).toMatchObject({ status: 0 })
  })

  it('passes a line that calls the translator with a key of the entry, safeT(t, ...) and tu(...)', () => {
    expect(run('src/a.ts:6').status).toBe(0)
    expect(run('src/a.ts:9').status).toBe(0)
    expect(run('src/a.ts:10').status).toBe(0)
  })

  it.each([
    ['a line past the end of the file', 'src/a.ts:11'],
    ['line zero', 'src/a.ts:0'],
    ['a file that does not exist', 'src/gone.ts:4'],
    ['no line number', 'src/a.ts'],
    ['a description instead of a line', 'src/a.ts (t(`a_${k}`))'],
    ['a line with no translation call', 'src/a.ts:8'],
    ['a line that calls the translator with a key of no entry', 'src/a.ts:7'],
  ])('refuses %s', (_name, site) => {
    const r = run(site)
    expect(r.status).toBe(1)
    expect(r.out).toContain('"site" must be "<file>:<line>"')
  })
})
