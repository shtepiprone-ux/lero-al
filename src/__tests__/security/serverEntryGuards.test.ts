// @vitest-environment node
/**
 * Server entry points must authenticate or say why they are public (Task 923 Revision 7, owner 2026-10-17: the tests must also catch the weak places through which
 * user data can be stolen).
 *
 * Why this is a test and not a review note: every exported async function of a `'use server'` file is a public HTTP endpoint (Next.js builds one for it), whatever the
 * UI does, and every `route.ts` handler is a public URL. A function that uses the service-role client (it bypasses row-level security) with no session check lets
 * an anonymous caller read or write any user's data. This scanner reads the TypeScript syntax tree of every such file and requires, for each exported entry point,
 * EITHER a visible guard (a session or permission check, or a secret / signature check for a machine caller) in its body or in a same-file helper it calls, OR an
 * entry in the allowlist below with the reason it is public by design. A new unguarded endpoint fails CI until someone writes that reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { hasDirective } from './directives'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name === 'node_modules' || name === '__tests__') continue; walk(p, acc) } else acc.push(p)
  }
  return acc
}
const rel = (p: string) => relative(ROOT, p).split('\\').join('/')
const files = walk(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.(test|stories)\.tsx?$/.test(f)).map((f) => ({ file: rel(f), text: readFileSync(f, 'utf8') }))

/** names whose call in a body is a session / permission / secret / signature check */
const GUARD_NAMES = [
  'getUser', 'getSession', 'resolveSession', 'getCurrentUser', 'requireUser', 'requireAuth', 'requireViewer', 'currentUser',
  'assertPermission', 'assertAdminAccess', 'assertAdmin', 'assertAdminOrMod', 'hasPermission', 'requirePermission', 'requireAdmin',
  'verifyOtp', 'exchangeCodeForSession',
  'timingSafeEqual', 'verifyCronSecret', 'verifyCronRequest', 'verifyHookSignature', 'getStaffRole',
  // the one staff guard of `@/lib/auth/staff` (Task 923 R71 (k)), and the guard of the admin pages
  'checkStaff', 'requireStaffPage',
]
const GUARD_RE = new RegExp(`\\b(${GUARD_NAMES.join('|')})\\b|auth\\.getUser|CRON_SECRET|x-hook-signature`, 'i')

/** the staff-only guards: unlike `getUser`, none of them is passed by an ordinary signed-in person (Task 926) */
const STAFF_GUARD_RE = /\b(assertAdminOrMod|checkStaff|requireStaffPage)\b/

type Entry = { file: string; name: string; guarded: boolean; staffGuarded: boolean; usesServiceRole: boolean }

function entries(file: string, text: string): Entry[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const isRoute = /\/route\.tsx?$/.test(file)
  const useServer = hasDirective(text, 'use server')
  if (!isRoute && !useServer) return []

  const fns = new Map<string, ts.Node>()
  // every form of `export` that leaves a value; an export with no node of this file to read (another module's, a destructured one) counts as unguarded
  const exported: { name: string; node?: ts.Node }[] = []
  const hasExport = (n: ts.Node) => !!(ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
  sf.forEachChild((n) => {
    if (ts.isFunctionDeclaration(n)) {
      if (n.name) fns.set(n.name.text, n)
      if (hasExport(n)) exported.push({ name: n.name?.text ?? 'default', node: n })
    } else if (ts.isVariableStatement(n)) {
      for (const d of n.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) {
          if (d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) fns.set(d.name.text, d.initializer)
          if (hasExport(n)) exported.push({ name: d.name.text, node: d.initializer })
        } else if (hasExport(n)) {
          for (const e of d.name.elements) if (ts.isBindingElement(e)) exported.push({ name: e.name.getText(sf) })
        }
      }
    } else if (ts.isExportAssignment(n)) {
      exported.push({ name: 'default', node: n.expression })
    } else if (ts.isExportDeclaration(n) && !n.isTypeOnly) {
      if (!n.exportClause) exported.push({ name: '*' })
      else if (ts.isNamespaceExport(n.exportClause)) exported.push({ name: n.exportClause.name.text })
      else for (const e of n.exportClause.elements) if (!e.isTypeOnly) exported.push({ name: e.name.text, node: n.moduleSpecifier ? undefined : e.propertyName ?? e.name })
    }
  })
  // a guard named only in a comment is not a guard: judge the code, not the prose
  const bodyText = (n: ts.Node) => n.getText(sf).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')
  // a same-file helper is a guard when its own body calls a guard name
  const guardHelpers = new Set([...fns].filter(([, n]) => GUARD_RE.test(bodyText(n))).map(([k]) => k))
  const staffHelpers = new Set([...fns].filter(([, n]) => STAFF_GUARD_RE.test(bodyText(n))).map(([k]) => k))
  const out: Entry[] = []
  for (const { name, node } of exported) {
    if (isRoute && name !== '*' && !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(name)) continue
    // `export const GET = handle` is judged by the function `handle` of the same file, never by the name alone
    const target = node && ts.isIdentifier(node) ? fns.get(node.text) : node
    const b = target ? bodyText(target) : ''
    const calls = [...guardHelpers].some((h) => new RegExp(`\\b${h}\\s*\\(`).test(b))
    const staffCalls = [...staffHelpers].some((h) => new RegExp(`\\b${h}\\s*\\(`).test(b))
    out.push({ file, name, guarded: GUARD_RE.test(b) || calls, staffGuarded: STAFF_GUARD_RE.test(b) || staffCalls, usesServiceRole: /createAdminClient|SERVICE_ROLE|createServiceClient/.test(b) })
  }
  return out
}

const ALL: Entry[] = files.flatMap((f) => entries(f.file, f.text))

/**
 * Entry points that are public ON PURPOSE. Each needs the reason; "it is only called from our UI" is not a reason (anyone can call it directly).
 */
const PUBLIC_BY_DESIGN: Record<string, string> = {
  'src/app/api/exchange-rate/route.ts#GET': 'public read of published exchange rates (no user data); cached for an hour',
  'src/app/api/listings/route.ts#GET': 'public read of publicly visible listings through the row-level-security client (applyPublicVisibility)',
  'src/app/api/property-types/route.ts#GET': 'public read of the property-type catalogue (no user data)',
  'src/app/api/locations/route.ts#GET': 'public read of the searchable location list (no user data), Task 1182: a guest\'s from the cache the cookie-less anon client fills, a signed-in visitor\'s under their own session',
  'src/app/api/currencies/route.ts#GET': 'public read of the active currency catalogue (no user data), Task 1183: a guest\'s from the cache the cookie-less anon client fills, a signed-in visitor\'s under their own session',
  'src/app/api/health/route.ts#GET': 'uptime check (Task 1101): a constant {"status":"ok"}, Cache-Control no-store; reads no request, session, database, settings or environment',
  'src/app/[locale]/(site)/listings/[slug]/og.jpg/route.tsx#GET': 'public card image of a listing a visitor may open (Task 1224): one anon-client read of the public statuses, 404 unless isListingOpenableByAddress, no session, cookie or header read, pictures fetched only from isTrustedImageUrl/isBrandImageUrl addresses with no redirect and a 3 s limit, cached by the CDN for an hour',
  'src/app/[locale]/(site)/listings/[slug]/cover.jpg/route.ts#GET': 'public photo of a listing a visitor may open, for the price letter (Task 1277): one anon-client read of the public statuses, 404 unless isListingOpenableByAddress, no session, cookie or header read, one picture fetched only from an isTrustedImageUrl address with no redirect and a 3 s limit, cached by the CDN for an hour',
  'src/app/api/listings/[slug]/view/route.ts#POST': 'anonymous view counter for a publicly visible listing; deduplicated by a one-way hash; bots filtered; a guest\'s own page also gets the listing into its `rv_listings` cookie (isSameOriginForm)',
  'src/app/api/auth/me/route.ts#GET': 'returns the caller\'s own session profile or null (resolveSession is the check)',
  'src/modules/auth/actions/recovery.ts#logPasswordRecoveryRequest': 'writes one structured log line (hashed e-mail) when someone asks for a recovery e-mail; no data is read or sent',
  'src/modules/contacts/actions/index.ts#submitContactInquiry': 'public contact form: it must work without a session; it validates its input and is rate limited per sender',
  'src/modules/auth/actions/captcha.ts#signUpWithCaptcha': 'sign-up has no session by definition; the captcha token is verified server-side before Supabase is called',
  'src/modules/auth/actions/captcha.ts#requestPasswordResetWithCaptcha': 'a password-reset request has no session by definition; the captcha token is verified server-side first and the answer is neutral',
  'src/modules/auth/actions/explainRefusedSignIn.ts#explainRefusedSignIn': 'a refused sign-in has no session by definition; it is bounded by a fresh Turnstile token verified first, the blocked_signin limit (5 per address per 15 minutes, fail closed) and a service-role check that answers only a flag (and a date) after the password matches',
  'src/app/auth/confirm/route.ts#GET': 'the link of a confirmation e-mail has no session by definition; it only redirects to the confirmation page on the canonical origin with the link parameters, verifies no token and sets no cookie (owner, 2026-12-13)',
  'src/app/auth/confirm-email/route.ts#POST': 'the button of the e-mail change page has no session by definition (the link works from any device); it refuses a form of another site (isSameOriginForm) and is authorised by the one-time secret token, as consumeEmailChangeToken',
  'src/modules/cabinet/actions/index.ts#consumeEmailChangeToken': 'authorised by the one-time secret token in the e-mailed link (only its SHA-256 is stored); it works from any device',
  'src/modules/notifications/lib/mutations.ts#markNotificationRead': `runs on the caller own database client, so row-level security limits the update to the caller own notifications (docs/rls-rules.md)`,
  'src/modules/notifications/lib/mutations.ts#markAllNotificationsRead': `runs on the caller own database client, so row-level security limits the update to the caller own notifications (docs/rls-rules.md)`,
}

describe('every server entry point authenticates or is public by design', () => {
  it('finds the entry points (the scanner is not empty)', () => {
    expect(ALL.length).toBeGreaterThan(40)
    expect(ALL.some((e) => e.file.endsWith('/route.ts'))).toBe(true)
    expect(ALL.some((e) => e.file.includes('/actions/'))).toBe(true)
  })

  it('[SEC-X-SRV-EXPORT-FORMS] sees a handler in every route file, and every Server Action in the form the text checks below read', () => {
    const routes = files.filter((f) => /\/route\.tsx?$/.test(f.file)).map((f) => f.file)
    expect(routes.length).toBeGreaterThan(10)
    expect(routes.filter((file) => !ALL.some((e) => e.file === file)), 'route files with no entry point found').toEqual([])
    const unread = files.filter((f) => hasDirective(f.text, 'use server'))
      .filter((f) => entries(f.file, f.text).length !== [...f.text.matchAll(/export\s+async\s+function\s+(\w+)\s*\(([^)]*)\)/g)].length).map((f) => f.file)
    expect(unread, 'a Server Action is exported as `export async function name(...)`').toEqual([])
  })

  it('no unguarded entry point is missing from the allowlist', () => {
    const unguarded = ALL.filter((e) => !e.guarded).map((e) => `${e.file}#${e.name}`).filter((id) => !(id in PUBLIC_BY_DESIGN))
    expect(unguarded, `these server entry points have no visible session / permission / secret check and no reason to be public:\n${unguarded.join('\n')}`).toEqual([])
  })

  it('the allowlist names only entry points that exist (a renamed or deleted entry point leaves the list)', () => {
    const ids = new Set(ALL.map((e) => `${e.file}#${e.name}`))
    const stale = Object.keys(PUBLIC_BY_DESIGN).filter((id) => !ids.has(id))
    expect(stale, `allowlist entries without an entry point: ${stale.join(', ')}`).toEqual([])
  })

  it('every allowlist reason is a real sentence', () => {
    for (const [id, reason] of Object.entries(PUBLIC_BY_DESIGN)) expect(reason.length, id).toBeGreaterThan(25)
  })

  it('a service-role entry point that is public is on the allowlist AND says how it is bounded', () => {
    const risky = ALL.filter((e) => !e.guarded && e.usesServiceRole).map((e) => `${e.file}#${e.name}`)
    for (const id of risky) expect(PUBLIC_BY_DESIGN[id], id).toBeDefined()
  })
})

// Task 926: creating a company used to be public (agent registration had no session). Every action of the companies module is for staff now, so a new one
// cannot be added with a session-only check, and the module cannot get an allowlist entry again.
describe('[SEC-926-COMPANIES-STAFF] every "use server" export under src/modules/companies has a staff guard', () => {
  const companies = ALL.filter((e) => e.file.startsWith('src/modules/companies/'))

  it('finds the three company actions (the check is not empty)', () => {
    expect(companies.map((e) => e.name).sort()).toEqual(expect.arrayContaining(['createCompanyAction', 'deleteCompanyAction', 'updateCompanyAction']))
  })

  it('each of them calls a staff guard (assertAdminOrMod / checkStaff), not just a session check', () => {
    const open = companies.filter((e) => !e.staffGuarded).map((e) => `${e.file}#${e.name}`)
    expect(open, `these company actions have no staff guard:\n${open.join('\n')}`).toEqual([])
  })

  it('none of them is on the public-by-design allowlist', () => {
    expect(Object.keys(PUBLIC_BY_DESIGN).filter((id) => id.startsWith('src/modules/companies/'))).toEqual([])
  })
})

describe('no "use server" file exports a server-only writer', () => {
  it('createNotification (service-role insert of any text for any user) is not a Server Action', () => {
    const offenders = files.filter((f) => hasDirective(f.text, 'use server') && /export\s+(async\s+)?function\s+createNotification\b/.test(f.text)).map((f) => f.file)
    expect(offenders).toEqual([])
  })

  it('a "use server" file does not export a function that takes the CALLER\'s identity as an argument (finding S28: `actor` with a role let anyone act as an administrator)', () => {
    const trusting: string[] = []
    for (const f of files.filter((x) => hasDirective(x.text, 'use server'))) {
      for (const m of f.text.matchAll(/export\s+async\s+function\s+(\w+)\s*\(([^)]*)\)/g)) {
        if (/\bactor\b/.test(m[2])) trusting.push(`${f.file}#${m[1]}`)
      }
    }
    expect(trusting, 'who is calling must come from the session, never from an argument of a public endpoint').toEqual([])
  })

  it('a "use server" file does not export a function that takes a user id AND a message body (a notification / e-mail relay)', () => {
    const relay: string[] = []
    for (const f of files.filter((x) => hasDirective(x.text, 'use server'))) {
      for (const m of f.text.matchAll(/export\s+async\s+function\s+(\w+)\s*\(([^)]*)\)/g)) {
        const params = m[2]
        if (/\buserId\b/.test(params) && /\b(body|message|html|text)\b/.test(params)) relay.push(`${f.file}#${m[1]}`)
      }
    }
    expect(relay).toEqual([])
  })

  it('[SEC-X-SRV-CONTACT-ENTRY] only the contact gateway reaches a contact number or records a contact event', () => {
    expect(contactEntryOffenders(files)).toEqual([])
    // the positive control: the gateway is there, and it is the one file that names the function that takes the caller
    expect(files.filter((f) => f.text.includes('get_listing_owner_contact_as')).map((f) => f.file)).toEqual([CONTACT_GATEWAY])
    expect(files.some((f) => f.file === CONTACT_GATEWAY && hasDirective(f.text, 'use server'))).toBe(true)
  })
})

/**
 * The paths to a listing owner's contact number or to a contact event that must not exist besides the gateway (Task 923 R111 (d), SEC-X-SRV-CONTACT-ENTRY): a "use server" file
 * that exports the contact-event writer (a public endpoint that writes analytics rows), any file other than the gateway that names `get_listing_owner_contact_as` (the function
 * that takes the caller's id), and any call of the old session-path function `get_listing_owner_contact` (it is a session-callable function until hardening v8b).
 */
const CONTACT_GATEWAY = 'src/modules/listings/actions/contactGateway.ts'
function contactEntryOffenders(list: { file: string; text: string }[]): string[] {
  const out: string[] = []
  for (const f of list) {
    if (hasDirective(f.text, 'use server') && /export\s+(?:async\s+)?(?:function|const)\s+trackListingContactEvent\b/.test(f.text)) out.push(`${f.file}: a "use server" file exports trackListingContactEvent`)
    if (f.file !== CONTACT_GATEWAY && f.text.includes('get_listing_owner_contact_as')) out.push(`${f.file}: names get_listing_owner_contact_as`)
    if (/\.rpc\(\s*['"`]get_listing_owner_contact['"`]/.test(f.text)) out.push(`${f.file}: calls rpc get_listing_owner_contact`)
  }
  return out
}

describe('the scanner itself (planted entry points)', () => {
  const scan = (file: string, src: string) => entries(file, src).map((e) => `${e.name}:${e.guarded ? 'guarded' : 'OPEN'}${e.usesServiceRole ? ':service' : ''}`)

  const staffScan = (file: string, src: string) => entries(file, src).map((e) => `${e.name}:${e.staffGuarded ? 'staff' : 'NOT-STAFF'}`)

  it('tells a staff guard from a session check: getUser alone is guarded but not staff-only', () => {
    const file = 'src/modules/companies/actions.ts'
    expect(staffScan(file, "'use server'\nexport async function create() { const u = await getUser(); if (!u) return }")).toEqual(['create:NOT-STAFF'])
    expect(staffScan(file, "'use server'\nexport async function create() { const e = await assertAdminOrMod(); if (e) return }")).toEqual(['create:staff'])
    expect(staffScan(file, "'use server'\nexport async function create() { await checkStaff({ permission: 'companies.manage' }) }")).toEqual(['create:staff'])
    expect(staffScan(file, "'use server'\nasync function gate() { return await checkStaff() }\nexport async function create() { await gate() }")).toEqual(['create:staff'])
    expect(staffScan(file, "'use server'\nexport async function create() { /* assertAdminOrMod later */ return 1 }")).toEqual(['create:NOT-STAFF'])
  })

  it('flags each planted way to a contact number or a contact event, and not the gateway', () => {
    expect(contactEntryOffenders([{ file: 'src/x/actions.ts', text: "'use server'\nexport async function trackListingContactEvent() { return 1 }" }])).toHaveLength(1)
    expect(contactEntryOffenders([{ file: 'src/x/actions.ts', text: "'use server'\nexport const trackListingContactEvent = async () => 1" }])).toHaveLength(1)
    expect(contactEntryOffenders([{ file: 'src/x/other.ts', text: "await db.rpc('get_listing_owner_contact_as', { p_caller: id })" }])).toHaveLength(1)
    expect(contactEntryOffenders([{ file: 'src/x/other.ts', text: "await supabase.rpc('get_listing_owner_contact', { listing_id_param: id })" }])).toHaveLength(1)
    expect(contactEntryOffenders([{ file: CONTACT_GATEWAY, text: "'use server'\nawait db.rpc('get_listing_owner_contact_as', { p_caller: id })" }])).toEqual([])
    // a server-only module may export the writer: it is not a public endpoint
    expect(contactEntryOffenders([{ file: 'src/x/events.ts', text: "import 'server-only'\nexport async function trackListingContactEvent() { return 1 }" }])).toEqual([])
  })

  it('flags an exported Server Action with no check, and sees its service-role use', () => {
    expect(scan('src/x/actions.ts', "'use server'\nimport { createAdminClient } from '@/lib/supabase/admin'\nexport async function wipe(id: string) { const db = createAdminClient(); await db.from('t').delete().eq('id', id) }"))
      .toEqual(['wipe:OPEN:service'])
  })

  it('accepts an action that checks the session in its own body', () => {
    expect(scan('src/x/actions.ts', "'use server'\nexport async function mine() { const u = await getUser(); if (!u) return; }")).toEqual(['mine:guarded'])
  })

  it('accepts requireViewer (signed-in, active person) as a guard, and still flags the same action without it', () => {
    expect(scan('src/x/actions.ts', "'use server'\nexport async function send() { const v = await requireViewer(); if (!v.ok) return }")).toEqual(['send:guarded'])
    expect(scan('src/x/actions.ts', "'use server'\nexport async function send() { return 1 }")).toEqual(['send:OPEN'])
  })

  it('accepts an action that calls a same-file helper which checks the session', () => {
    const src = "'use server'\nasync function assertStaff() { return await getUser() }\nexport async function edit() { await assertStaff() }"
    expect(scan('src/x/actions.ts', src)).toEqual(['edit:guarded'])
  })

  it('does not accept a helper that merely exists but is never called', () => {
    const src = "'use server'\nasync function assertStaff() { return await getUser() }\nexport async function edit() { return 1 }"
    expect(scan('src/x/actions.ts', src)).toEqual(['edit:OPEN'])
  })

  it('flags an arrow-function export and a route handler with no check', () => {
    expect(scan('src/x/actions.ts', "'use server'\nexport const send = async (to: string) => { return to }")).toEqual(['send:OPEN'])
    expect(scan('src/app/api/x/route.ts', 'export async function POST(req: Request) { return new Response() }')).toEqual(['POST:OPEN'])
  })

  it('[SEC-X-SRV-EXPORT-FORMS] judges a handler exported under another name by the function it names', () => {
    const route = 'src/app/api/x/route.ts'
    const open = 'async function handle(r: Request) { return new Response() }\n'
    const guarded = 'async function handle(r: Request) { return verifyCronRequest(r) }\n'
    for (const form of ['export const GET = handle', 'export { handle as GET }']) {
      expect(scan(route, open + form), form).toEqual(['GET:OPEN'])
      expect(scan(route, guarded + form), form).toEqual(['GET:guarded'])
      expect(scan(route, `${form}\n${guarded}`), `${form}, before the function`).toEqual(['GET:guarded'])
    }
    expect(scan('src/x/actions.ts', "'use server'\nasync function edit() { return 1 }\nexport { edit }\nexport default edit")).toEqual(['edit:OPEN', 'default:OPEN'])
  })

  it('[SEC-X-SRV-EXPORT-FORMS] takes an export it cannot follow for an open one, and leaves types alone', () => {
    const route = 'src/app/api/x/route.ts'
    expect(scan(route, "import { handle } from './handle'\nexport const GET = handle")).toEqual(['GET:OPEN'])
    expect(scan(route, 'export const GET = wrap(handle)')).toEqual(['GET:OPEN'])
    expect(scan(route, 'export const { GET, POST } = handlers')).toEqual(['GET:OPEN', 'POST:OPEN'])
    expect(scan(route, "export { getUser as GET } from './handle'")).toEqual(['GET:OPEN'])
    expect(scan(route, "export * from './handle'")).toEqual(['*:OPEN'])
    expect(scan('src/x/actions.ts', "'use server'\nexport default async function () { return 1 }")).toEqual(['default:OPEN'])
    expect(scan('src/x/actions.ts', "'use server'\nexport type { A } from './a'\nexport { type B } from './b'\nexport type C = string")).toEqual([])
  })

  it('accepts a route that verifies a cron secret and ignores a non-HTTP export of a route file', () => {
    expect(scan('src/app/api/x/route.ts', 'export const dynamic = 1\nexport const runtime = 2\nexport async function GET(r: Request) { const a = verifyCronRequest(r); return a }')).toEqual(['GET:guarded'])
  })

  it('ignores a plain module that is neither a Server Action file nor a route', () => {
    expect(scan('src/lib/x.ts', 'export async function anything() { return 1 }')).toEqual([])
  })

  it('does not take a mention in a comment for a check', () => {
    expect(scan('src/x/actions.ts', "'use server'\nexport async function edit() { /* TODO: add getUser later */ return 1 }")).toEqual(['edit:OPEN'])
    expect(scan('src/x/actions.ts', "'use server'\nexport async function edit() {\n  // TODO getUser\n  return 1\n}")).toEqual(['edit:OPEN'])
  })
})
