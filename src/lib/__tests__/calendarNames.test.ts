/**
 * Task 1002 AC1: the browser's bundle gets no text catalogue through an import. `calendarNames.ts` holds the six `common.calendar_*` keys of the four files of `messages/`
 * as data and equals them; no module under `src` outside tests and Stories imports a file of `messages/` but `src/i18n/request.ts`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { CALENDAR_NAMES } from '../calendarNames'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const LOCALES = ['sq', 'en', 'uk', 'it'] as const
const CALENDAR_KEYS = [
  'calendar_months',
  'calendar_months_formatting',
  'calendar_months_short',
  'calendar_weekdays_short',
  'calendar_month_year_suffix',
  'calendar_summary_order',
] as const

function catalogue(locale: string): { common: Record<string, unknown> } {
  return JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'))
}

describe('calendarNames — equals the calendar_* keys of messages/ (Task 1002 AC1)', () => {
  it.each(LOCALES)('%s: the six keys equal common.calendar_* of the file', (locale) => {
    const common = catalogue(locale).common
    const expected = Object.fromEntries(CALENDAR_KEYS.map((key) => [key, common[key]]))
    expect(CALENDAR_NAMES[locale]).toEqual(expected)
  })

  it('holds exactly the four languages and exactly the six keys of each', () => {
    expect(Object.keys(CALENDAR_NAMES).sort()).toEqual([...LOCALES].sort())
    for (const locale of LOCALES) expect(Object.keys(CALENDAR_NAMES[locale]).sort()).toEqual([...CALENDAR_KEYS].sort())
  })

  it('holds every calendar_* key of the file (a key added there and not here fails)', () => {
    for (const locale of LOCALES) {
      const inFile = Object.keys(catalogue(locale).common).filter((key) => key.startsWith('calendar_')).sort()
      expect(inFile).toEqual([...CALENDAR_KEYS].sort())
    }
  })
})

// ── source scan: no module of src imports a file of messages/ except the server's request config ──────────────────────────────────────────────────────────────

function sources(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules' || path === join(SRC, 'stories')) continue
      sources(path, acc)
    } else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name) && !/\.(test|spec|stories)\./.test(name)) acc.push(path)
  }
  return acc
}

/** the specifiers a module imports: `import … from`, `export … from`, `import()` and `require()`, a template's static parts joined; comments and strings elsewhere are not read */
function specifiersOf(text: string): string[] {
  const file = ts.createSourceFile('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text)
    else if (ts.isCallExpression(node) && node.arguments.length > 0 && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const argument = node.arguments[0]
      if (ts.isStringLiteralLike(argument)) found.push(argument.text)
      else if (ts.isTemplateExpression(argument)) found.push([argument.head.text, ...argument.templateSpans.map((span) => span.literal.text)].join('${}'))
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

function importersOfMessages(files: Array<{ path: string; text: string }>): string[] {
  return files.filter((file) => specifiersOf(file.text).some((specifier) => /(^|\/)messages\//.test(specifier))).map((file) => file.path)
}

describe('no module of src imports a catalogue except src/i18n/request.ts (Task 1002 AC1)', () => {
  const files = sources(SRC).map((path) => ({ path: relative(ROOT, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }))

  it('the scan sees request.ts itself (an empty input proves nothing)', () => {
    expect(files.length).toBeGreaterThan(300)
    expect(importersOfMessages(files)).toContain('src/i18n/request.ts')
  })

  it('the only importer is request.ts', () => {
    expect(importersOfMessages(files)).toEqual(['src/i18n/request.ts'])
  })

  it('the scan recognises each form of an import', () => {
    const forms = [
      "import a from '../../messages/en.json'",
      "import('../../messages/en.json')",
      'import(`../../messages/${locale}.json`)',
      "require('../../messages/en.json')",
      "export { default } from '../../messages/en.json'",
    ]
    for (const text of forms) expect(importersOfMessages([{ path: 'x.ts', text }])).toEqual(['x.ts'])
    expect(importersOfMessages([{ path: 'x.ts', text: "import a from '@/lib/calendarNames'" }])).toEqual([])
    expect(importersOfMessages([{ path: 'x.ts', text: "// the names come from `messages/en.json`\nconst s = 'messages/en.json'" }]), 'a comment or a string is no import').toEqual([])
    expect(importersOfMessages([])).toEqual([])
  })
})
