// @vitest-environment node
/**
 * Task 1002 AC2: the catalogue a layout gives the browser holds every text the browser code of its pages reads, and no staff text the public pages do not read.
 *  - `publicClientMessages` drops `storybook` and cuts `admin` to `common.status_control` and the `avatar_*` keys of `users`; `adminClientMessages` drops `storybook` only.
 *  - Both build a new object and never change their argument (`getMessages()` is shared by the request).
 *  - The walk: the imports of the files of `src/app` outside `admin` and `api`, the modules a `'use client'` module reaches, and every `useTranslations` read in them is
 *    found in the pick of each of the four files of `messages/`. A namespace the pick shortens must hold every key read; a key or a namespace built at run time fails.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { adminClientMessages, publicClientMessages } from '../clientMessages'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
const LOCALES = ['sq', 'en', 'uk', 'it'] as const
type Catalogue = Record<string, unknown>

const rel = (path: string) => relative(ROOT, path).split('\\').join('/')
const full = (locale: string): Catalogue => JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'))
const isRecord = (value: unknown): value is Catalogue => typeof value === 'object' && value !== null && !Array.isArray(value)

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** the value at a dotted path of a catalogue, or undefined */
function at(catalogue: unknown, path: string): unknown {
  let node = catalogue
  for (const part of path === '' ? [] : path.split('.')) {
    if (!isRecord(node) || !Object.hasOwn(node, part)) return undefined
    node = node[part]
  }
  return node
}

// ── what the code reads ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** one `useTranslations` read: its namespace (null: built at run time), a key it reads, a key built at run time, or a translator passed on to code the walk does not follow */
interface Read { namespace: string | null; key?: string; dynamicKey?: boolean; escaped?: boolean }

const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const isNotProduct = (name: string) => /\.(?:test|spec|stories)\./.test(name) || name.endsWith('.d.ts')
const kindOf = (name: string) => (/x$/.test(name) ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

function parse(text: string, name: string): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, kindOf(name))
}

function isClientModule(file: ts.SourceFile): boolean {
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return false
    if (statement.expression.text === 'use client') return true
  }
  return false
}

function specifiersOf(file: ts.SourceFile): string[] {
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text)
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text)
    else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) found.push(node.arguments[0].text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** every `useTranslations` read of one source text */
function readsOf(text: string, name = 'x.tsx'): Read[] {
  const file = parse(text, name)
  const reads: Read[] = []

  const keyRead = (call: ts.CallExpression, namespace: string) => {
    const first = call.arguments[0]
    reads.push(first && ts.isStringLiteralLike(first) ? { namespace, key: first.text } : { namespace, dynamicKey: true })
  }

  const readHook = (call: ts.CallExpression) => {
    const argument = call.arguments[0]
    const namespace = argument === undefined ? '' : ts.isStringLiteralLike(argument) ? argument.text : null
    reads.push({ namespace })
    if (namespace === null) return
    const parent = call.parent
    if (ts.isCallExpression(parent) && parent.expression === call) return keyRead(parent, namespace)
    if (!(ts.isVariableDeclaration(parent) && parent.initializer === call && ts.isIdentifier(parent.name))) return void reads.push({ namespace, escaped: true })
    const name = parent.name.text
    let scope: ts.Node = call
    while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && node.text === name && node !== parent.name) {
        const holder = node.parent
        if (ts.isCallExpression(holder) && holder.expression === node) keyRead(holder, namespace)
        else if (ts.isPropertyAccessExpression(holder) && holder.expression === node) {
          if (ts.isCallExpression(holder.parent) && holder.parent.expression === holder) keyRead(holder.parent, namespace)
          else reads.push({ namespace, escaped: true })
        } else if (!(ts.isPropertyAccessExpression(holder) && holder.name === node) && !(ts.isJsxAttribute(holder) && holder.name === node)
          && !(ts.isPropertyAssignment(holder) && holder.name === node)) reads.push({ namespace, escaped: true })
      }
      ts.forEachChild(node, visit)
    }
    visit(scope)
  }

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'useTranslations') readHook(node)
      else if (node.expression.text === 'useMessages') reads.push({ namespace: '', escaped: true })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return reads
}

/** what a pick lacks for one read, against the whole catalogue of the same language (a text the whole catalogue lacks too is not the pick's fault) */
function lacks(read: Read, pick: Catalogue, whole: Catalogue): string[] {
  if (read.namespace === null) return ['a namespace built at run time']
  const space = read.namespace
  if (at(whole, space) === undefined) return []
  const inPick = space === '' ? pick : at(pick, space)
  if (inPick === undefined) return [`namespace ${space}`]
  const problems: string[] = []
  const complete = isDeepStrictEqual(inPick, space === '' ? whole : at(whole, space))
  const path = read.key === undefined ? '' : space === '' ? read.key : `${space}.${read.key}`
  if (read.key !== undefined && at(whole, path) !== undefined && at(pick, path) === undefined) problems.push(`key ${path}`)
  if (read.dynamicKey && !complete) problems.push(`a key built at run time under the shortened namespace ${space || '(root)'}`)
  if (read.escaped && !complete) problems.push(`a translator of the shortened namespace ${space || '(root)'} passed on`)
  return problems
}

// ── the walk ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function sourceFiles(dir: string, accept: (path: string) => boolean, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== 'node_modules' && name !== '__tests__') sourceFiles(path, accept, acc)
    } else if (CODE.test(name) && !isNotProduct(name) && accept(path)) acc.push(path)
  }
  return acc
}

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? join(SRC, specifier.slice(2)) : specifier.startsWith('.') ? join(dirname(from), specifier) : null
  if (base === null) return null
  const candidates = [base, ...['.ts', '.tsx', '.mts', '.js', '.jsx'].map((extension) => base + extension), ...['index.ts', 'index.tsx', 'index.js'].map((name) => join(base, name))]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return CODE.test(candidate) && !isNotProduct(candidate) ? candidate : null
  }
  return null
}

interface Module { path: string; client: boolean; imports: string[]; text: string }
const cache = new Map<string, Module>()

function moduleAt(path: string): Module {
  const known = cache.get(path)
  if (known) return known
  const text = readFileSync(path, 'utf8')
  const file = parse(text, path)
  const imports = specifiersOf(file).map((specifier) => resolveImport(path, specifier)).filter((found): found is string => found !== null)
  const created = { path, client: isClientModule(file), imports, text }
  cache.set(path, created)
  return created
}

function reach(roots: string[]): Set<string> {
  const seen = new Set<string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const path = queue.pop() as string
    if (seen.has(path)) continue
    seen.add(path)
    queue.push(...moduleAt(path).imports)
  }
  return seen
}

/** the modules the browser code of the public pages reaches: the files of `src/app` outside `admin` and `api`, then every module a `'use client'` module reaches */
function publicClientModules(appDir = join(SRC, 'app')): Set<string> {
  const entries = sourceFiles(appDir, (path) => !relative(appDir, path).split(/[\\/]/).some((part, index) => part === 'admin' || (index === 0 && part === 'api')))
  return reach([...reach(entries)].filter((path) => moduleAt(path).client))
}

/** an empty walk proves nothing: it must reach at least 300 client modules (this walk reached 374 on 2026-12-16, type-only imports followed) and the avatar */
function assertReach(modules: Set<string>) {
  if (modules.size < 300) throw new Error(`the walk reached ${modules.size} client modules, fewer than 300`)
  if (!modules.has(join(SRC, 'components', 'admin', 'AdminUserAvatarField.tsx'))) throw new Error('the walk did not reach AdminUserAvatarField.tsx')
}

// ── the tests ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('publicClientMessages / adminClientMessages — the picks', () => {
  it.each(LOCALES)('%s: the public pick drops storybook, keeps every other namespace whole and cuts admin to the two parts', (locale) => {
    const whole = full(locale)
    const pick = publicClientMessages(whole as never) as Catalogue
    expect(Object.keys(pick).sort()).toEqual(Object.keys(whole).filter((name) => name !== 'storybook').sort())
    for (const name of Object.keys(pick).filter((key) => key !== 'admin')) expect(pick[name], name).toEqual(whole[name])
    const admin = whole.admin as Catalogue
    const users = admin.users as Catalogue
    expect(pick.admin).toEqual({
      common: { status_control: (admin.common as Catalogue).status_control },
      users: Object.fromEntries(Object.entries(users).filter(([key]) => key.startsWith('avatar_'))),
    })
    expect(Object.keys((pick.admin as Catalogue).users as Catalogue).sort()).toEqual(['avatar_click_to_change', 'avatar_optional_hint', 'avatar_preview_alt', 'avatar_upload_photo'])
    expect(Object.keys(pick)).not.toContain('storybook')
  })

  it.each(LOCALES)('%s: the admin pick is the whole catalogue without storybook', (locale) => {
    const whole = full(locale)
    const { storybook, ...expected } = whole
    expect(storybook).toBeDefined()
    expect(adminClientMessages(whole as never)).toEqual(expected)
  })

  it('neither pick changes its argument, and each returns a new object', () => {
    const whole = full('uk')
    const copy = structuredClone(whole)
    const frozen = deepFreeze(structuredClone(whole))
    for (const pick of [publicClientMessages, adminClientMessages]) {
      expect(pick(frozen as never)).not.toBe(frozen)
      expect(pick(whole as never)).not.toBe(whole)
    }
    expect(whole).toEqual(copy)
  })

  it('a catalogue without storybook or admin is returned as it is, without an admin key', () => {
    const small = { nav: { home: 'Home' } }
    expect(publicClientMessages(small as never)).toEqual(small)
    expect(adminClientMessages(small as never)).toEqual(small)
    expect(Object.keys(publicClientMessages({ nav: {}, admin: {} } as never))).not.toContain('storybook')
  })

  it('a fixture with storybook and admin: the public pick keeps only the named parts, and an own "__proto__" key stays a plain key', () => {
    const fixture = JSON.parse('{"nav":{"a":"1"},"storybook":{"s":"x"},"admin":{"users":{"avatar_x":"A","users_new_btn":"N"},"common":{"status_control":{"k":"v"},"other":"o"},"settings":{"z":"z"}},"__proto__":{"polluted":"yes"}}')
    const pick = publicClientMessages(fixture) as Catalogue
    expect(pick.admin).toEqual({ common: { status_control: { k: 'v' } }, users: { avatar_x: 'A' } })
    expect(pick.storybook).toBeUndefined()
    expect(({} as Catalogue).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(pick)).toBe(Object.prototype)
  })
})

describe('what the browser code of the public pages reads', () => {
  let client: Set<string>
  beforeAll(() => { client = publicClientModules() })

  it('the walk reaches at least 300 client modules and AdminUserAvatarField.tsx, and fails on an empty input', () => {
    expect(() => assertReach(client)).not.toThrow()
    expect(() => assertReach(new Set())).toThrow('fewer than 300')
    expect(() => assertReach(new Set(Array.from({ length: 400 }, (_, index) => `m${index}.ts`)))).toThrow('AdminUserAvatarField')
    expect(publicClientModules(join(ROOT, 'node_modules', '.empty-task-1002')).size).toBe(0)
  })

  it('every namespace and key the client modules read is in the public pick of each of the four languages', () => {
    const reads = [...client].flatMap((path) => readsOf(moduleAt(path).text, path).map((read) => ({ path: rel(path), read })))
    expect(reads.length).toBeGreaterThan(300)
    const missing: string[] = []
    for (const locale of LOCALES) {
      const whole = full(locale)
      const pick = publicClientMessages(whole as never) as Catalogue
      for (const { path, read } of reads) for (const problem of lacks(read, pick, whole)) missing.push(`${locale} ${path}: ${problem}`)
    }
    expect(missing).toEqual([])
  })

  it('the admin namespaces the client modules read are exactly the two parts of the Scope', () => {
    const adminReads = [...client].flatMap((path) => readsOf(moduleAt(path).text, path).filter((read) => read.namespace !== null && (read.namespace === 'admin' || read.namespace.startsWith('admin.'))).map((read) => `${read.namespace}${read.key === undefined ? '' : `.${read.key}`}`))
    const spaces = [...new Set(adminReads)].filter((entry) => !/^admin\.common\.status_control(\.|$)/.test(entry) && !/^admin\.users(\.avatar_[a-z_]+)?$/.test(entry))
    expect(spaces).toEqual([])
    expect(adminReads.some((entry) => entry.startsWith('admin.users.avatar_'))).toBe(true)
    expect(adminReads.some((entry) => entry.startsWith('admin.common.status_control'))).toBe(true)
  })
})

describe('readsOf and lacks — each way a read can fail (the check itself, on fixtures)', () => {
  const whole = { common: { a: 'A', b: 'B' }, admin: { users: { avatar_x: 'X', other: 'O' }, common: { status_control: { k: 'v' } } } }
  const pick = { common: { a: 'A', b: 'B' }, admin: { users: { avatar_x: 'X' }, common: { status_control: { k: 'v' } } } }
  const problemsOf = (source: string) => readsOf(source).flatMap((read) => lacks(read, pick, whole))

  it('a key in the pick passes; a key the pick dropped fails', () => {
    expect(problemsOf("const t = useTranslations('admin.users'); t('avatar_x')")).toEqual([])
    expect(problemsOf("const t = useTranslations('admin.users'); t('other')")).toEqual(['key admin.users.other'])
  })

  it('a rich, raw or has call is a read of its key; a direct call is too', () => {
    expect(problemsOf("const t = useTranslations('admin.users'); t.rich('other')")).toEqual(['key admin.users.other'])
    expect(problemsOf("const t = useTranslations('admin.users'); t.has('other')")).toEqual(['key admin.users.other'])
    expect(problemsOf("useTranslations('admin.users')('other')")).toEqual(['key admin.users.other'])
  })

  it('a key built at run time, a translator passed on and a namespace built at run time fail under a shortened namespace', () => {
    expect(problemsOf("const t = useTranslations('admin.users'); t(`avatar_${x}`)")).toHaveLength(1)
    expect(problemsOf("const t = useTranslations('admin.users'); use(t)")).toHaveLength(1)
    expect(problemsOf('const t = useTranslations(space); t(\'a\')')).toEqual(['a namespace built at run time'])
    expect(problemsOf("const t = useTranslations(); t(key)")).toHaveLength(1)
  })

  it('a key built at run time under a namespace the pick keeps whole passes', () => {
    expect(problemsOf("const t = useTranslations('common'); t(`${x}`); use(t)")).toEqual([])
    expect(problemsOf("const t = useTranslations('admin.common.status_control'); t(`${x}`)")).toEqual([])
  })

  it('a namespace the pick lacks fails; one the whole catalogue lacks too does not', () => {
    const without = { common: {} }
    expect(readsOf("const t = useTranslations('admin.users')").flatMap((read) => lacks(read, without, whole))).toEqual(['namespace admin.users'])
    expect(readsOf("const t = useTranslations('nope')").flatMap((read) => lacks(read, without, whole))).toEqual([])
  })

  it('two functions of one file keep their own translator', () => {
    const source = "function A() { const t = useTranslations('common'); return t('a') }\nfunction B() { const t = useTranslations('admin.users'); return t('other') }"
    expect(problemsOf(source)).toEqual(['key admin.users.other'])
  })

  it('useMessages reads the whole catalogue and fails against the pick', () => {
    expect(problemsOf('const all = useMessages()')).toHaveLength(1)
  })
})
