// db-catalog-audit.mjs (whole-project audit 2026-11-06, G-01): a clean catalog passes, and each invariant refuses its
// planted violation, the class of each live finding DB-01..DB-08. No database is touched: the checks run on fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCatalog, DEFINER_EXECUTE_ALLOWED, QUERIES, scrub, secretParts, USERS_CHECKED_TEXT_COLUMNS } from './db-catalog-audit.mjs';

const ownerUpdate = { schema: 'public', table: 'listings', name: 'owner_update', permissive: 'PERMISSIVE', roles: '{authenticated}', cmd: 'UPDATE', qual: "(auth.uid() = user_id) AND (status <> 'active'::listing_status)", with_check: null };

/** A catalog that satisfies every invariant. */
function clean() {
  return {
    tables: [{ name: 'listings', rls: true }, { name: 'users', rls: true }],
    policies: [
      { schema: 'public', table: 'listings', name: 'blocked_account_no_select', permissive: 'RESTRICTIVE', roles: '{authenticated}', cmd: 'SELECT', qual: '( SELECT caller_is_active())', with_check: null },
      { schema: 'public', table: 'listings', name: 'public_read', permissive: 'PERMISSIVE', roles: '{public}', cmd: 'SELECT', qual: "((status = 'active'::listing_status) AND (expires_at >= now()))", with_check: null },
      { schema: 'public', table: 'listings', name: 'staff_write', permissive: 'PERMISSIVE', roles: '{authenticated}', cmd: 'ALL', qual: "(EXISTS (SELECT 1 FROM users WHERE users.role = ANY (ARRAY['admin'::user_role, 'moderator'::user_role]))) AND caller_has_permission('listings.moderate'::text)", with_check: null },
      { ...ownerUpdate },
      { schema: 'public', table: 'users', name: 'self_update', permissive: 'PERMISSIVE', roles: '{authenticated}', cmd: 'UPDATE', qual: '(auth.uid() = id)', with_check: null },
    ],
    tableGrants: [{ table: 'listings', grantee: 'anon', privs: 'SELECT' }, { table: 'listings', grantee: 'authenticated', privs: 'DELETE,INSERT,SELECT,UPDATE' }],
    columnGrants: [{ table: 'users', grantee: 'authenticated', privilege: 'UPDATE', cols: USERS_CHECKED_TEXT_COLUMNS.join(',') }],
    functions: [
      { name: 'caller_is_active', args: '', definer: true, config: ['search_path=public, pg_temp'], anon_exec: false, auth_exec: true },
      { name: 'internal_job', args: '', definer: true, config: ['search_path=public, pg_temp'], anon_exec: false, auth_exec: false },
      { name: 'update_updated_at', args: '', definer: false, config: null, anon_exec: true, auth_exec: true },
    ],
    checks: USERS_CHECKED_TEXT_COLUMNS.map((c) => ({ table: 'users', name: `users_${c}_check`, def: `CHECK ((length(${c}) <= 200))` })),
    triggers: [],
    buckets: [{ id: 'avatars', public: true, file_size_limit: 2097152, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] }],
  };
}

const ids = (cat) => checkCatalog(cat).map((f) => f.id);

test('a catalog that meets every invariant has no finding', () => {
  assert.deepEqual(checkCatalog(clean()), []);
});

test('I1: a table without row level security', () => {
  const cat = clean(); cat.tables[0].rls = false;
  assert.deepEqual(ids(cat), ['I1']);
});

test('I2: a PERMISSIVE blocked-account policy', () => {
  const cat = clean(); cat.policies[0].permissive = 'PERMISSIVE';
  assert.deepEqual(ids(cat), ['I2']);
});

test('I3 (DB-01): a definer function callable by a session and not allow-listed; a definer without search_path', () => {
  const cat = clean();
  cat.functions.push({ name: 'get_listing_owner_contact', args: 'listing_id_param uuid', definer: true, config: ['search_path=public, pg_temp'], anon_exec: false, auth_exec: true });
  assert.deepEqual(ids(cat), ['I3']);
  const cat2 = clean(); cat2.functions[1].config = null;
  assert.deepEqual(ids(cat2), ['I3']);
  assert.ok(!Object.hasOwn(DEFINER_EXECUTE_ALLOWED, 'get_listing_owner_contact'));
});

test('I4 (DB-05): anon holds a write grant', () => {
  const cat = clean(); cat.tableGrants[0].privs = 'DELETE,INSERT,SELECT,UPDATE';
  assert.deepEqual(ids(cat), ['I4']);
});

test('I5 (DB-02): a moderator write policy without a permission-key check; a moderator READ policy is not this invariant', () => {
  const cat = clean(); cat.policies[2].qual = "(EXISTS (SELECT 1 FROM users WHERE users.role = ANY (ARRAY['admin'::user_role, 'moderator'::user_role])))";
  assert.deepEqual(ids(cat), ['I5']);
  const read = clean(); read.policies.push({ ...read.policies[2], name: 'staff_read', cmd: 'SELECT', qual: "users.role = 'moderator'::user_role" });
  assert.deepEqual(ids(read), []);
});

// Task 956 AC9: the moderator key lives in public.caller_has_permission(key text); the policies call it with a literal key.
const STAFF = "(EXISTS (SELECT 1 FROM users WHERE users.role = ANY (ARRAY['admin'::user_role, 'moderator'::user_role])))";
const withQual = (qual) => { const cat = clean(); cat.policies[2].qual = qual; return cat; };

test('I3 (AC9): caller_has_permission is allow-listed, so a session may execute it; a lookalike definer function is not', () => {
  assert.ok(Object.hasOwn(DEFINER_EXECUTE_ALLOWED, 'caller_has_permission'));
  const cat = clean();
  cat.functions.push({ name: 'caller_has_permission', args: 'key text', definer: true, config: ['search_path=""'], anon_exec: true, auth_exec: true });
  assert.deepEqual(checkCatalog(cat), []);
  const lookalike = clean();
  lookalike.functions.push({ name: 'caller_has_permissions', args: 'key text', definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: true });
  assert.deepEqual(checkCatalog(lookalike).map((f) => `${f.id} ${f.object}`), ['I3 public.caller_has_permissions(key text)']);
});

// Task 1189 AC4: the proxy reads the default locale through public.site_default_locale(), which anon may execute; every other definer function anon may execute is still a finding.
test('I3 (Task 1189 AC4): site_default_locale is allow-listed for anon; a lookalike or another definer function anon may execute is not', () => {
  assert.ok(Object.hasOwn(DEFINER_EXECUTE_ALLOWED, 'site_default_locale'));
  const cat = clean();
  cat.functions.push({ name: 'site_default_locale', args: '', definer: true, config: ['search_path=""'], anon_exec: true, auth_exec: false });
  assert.deepEqual(checkCatalog(cat), []);
  const others = clean();
  others.functions.push({ name: 'site_default_locales', args: '', definer: true, config: ['search_path=""'], anon_exec: true, auth_exec: false });
  others.functions.push({ name: 'site_settings_value', args: 'p_key text', definer: true, config: ['search_path=""'], anon_exec: true, auth_exec: false });
  assert.deepEqual(checkCatalog(others).map((f) => `${f.id} ${f.object}`), ['I3 public.site_default_locales()', 'I3 public.site_settings_value(p_key text)']);
});

// Task 980 AC3: the listing page reads the owner's profile through public.listing_owner_profile(p_listing_id), which a signed-in session executes; it is allowed by name only.
test('I3 (Task 980 AC3): listing_owner_profile is allow-listed for authenticated, by name only; without the entry, or as a lookalike, it is a finding', () => {
  const fn = { name: 'listing_owner_profile', args: 'p_listing_id uuid', definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: true };
  assert.ok(Object.hasOwn(DEFINER_EXECUTE_ALLOWED, 'listing_owner_profile'));
  const cat = clean();
  cat.functions.push({ ...fn });
  assert.deepEqual(checkCatalog(cat), [], 'definer, authenticated, search_path pinned: no finding');
  // the same catalog without the entry: the finding names the function
  const entry = DEFINER_EXECUTE_ALLOWED.listing_owner_profile;
  try {
    delete DEFINER_EXECUTE_ALLOWED.listing_owner_profile;
    assert.deepEqual(checkCatalog(cat).map((f) => `${f.id} ${f.object}`), ['I3 public.listing_owner_profile(p_listing_id uuid)']);
  } finally {
    DEFINER_EXECUTE_ALLOWED.listing_owner_profile = entry;
  }
  // a lookalike name is not allowed
  const lookalike = clean();
  lookalike.functions.push({ ...fn, name: 'listing_owner_profiles' });
  assert.deepEqual(checkCatalog(lookalike).map((f) => `${f.id} ${f.object}`), ['I3 public.listing_owner_profiles(p_listing_id uuid)']);
  // an unpinned search path is a finding even for the allowed name
  const unpinned = clean();
  unpinned.functions.push({ ...fn, config: null });
  assert.deepEqual(checkCatalog(unpinned).map((f) => `${f.id} ${f.object}`), ['I3 public.listing_owner_profile(p_listing_id uuid)']);
  // anon_exec does not make the allowed name a finding: the allow-list is by name, so the verify's row "none for anon" holds it on the live catalog
  const anon = clean();
  anon.functions.push({ ...fn, anon_exec: true });
  assert.deepEqual(checkCatalog(anon), []);
});

// Task 1234 Revision 1 R1-4: the chat policies and the file route call public.chat_side(p_chat) and public.chat_writable(p_chat), which a signed-in session executes; each is allowed by name only.
test('I3 (Task 1234 R1-4): chat_side and chat_writable are allow-listed for authenticated, each by its exact name; without the entry, or as a lookalike, each is a finding', () => {
  for (const name of ['chat_side', 'chat_writable']) {
    const fn = { name, args: 'p_chat uuid', definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: true };
    assert.ok(Object.hasOwn(DEFINER_EXECUTE_ALLOWED, name), `${name} has an entry`);
    assert.ok(DEFINER_EXECUTE_ALLOWED[name].length > 20, `${name} states its reason`);
    const cat = clean();
    cat.functions.push({ ...fn });
    assert.deepEqual(checkCatalog(cat), [], `${name}: definer, authenticated, search_path pinned: no finding`);
    // the same catalog without the entry: the finding names the function
    const entry = DEFINER_EXECUTE_ALLOWED[name];
    try {
      delete DEFINER_EXECUTE_ALLOWED[name];
      assert.deepEqual(checkCatalog(cat).map((f) => `${f.id} ${f.object}`), [`I3 public.${name}(p_chat uuid)`], `${name}: without its entry`);
    } finally {
      DEFINER_EXECUTE_ALLOWED[name] = entry;
    }
    // a lookalike name is not allowed
    const lookalike = clean();
    lookalike.functions.push({ ...fn, name: `${name}s` });
    assert.deepEqual(checkCatalog(lookalike).map((f) => `${f.id} ${f.object}`), [`I3 public.${name}s(p_chat uuid)`], `${name}: a lookalike name`);
    // an unpinned search path is a finding even for the allowed name
    const unpinned = clean();
    unpinned.functions.push({ ...fn, config: null });
    assert.deepEqual(checkCatalog(unpinned).map((f) => `${f.id} ${f.object}`), [`I3 public.${name}(p_chat uuid)`], `${name}: unpinned search path`);
  }
  // the chat trigger functions and the file function are not on the list: a trigger function no session may execute is no finding, one that authenticated may execute is
  const trigger = clean();
  trigger.functions.push({ name: 'chat_files_before_insert', args: '', definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: false });
  assert.deepEqual(checkCatalog(trigger), []);
  const exposed = clean();
  exposed.functions.push({ name: 'chat_files_before_insert', args: '', definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: true });
  assert.deepEqual(checkCatalog(exposed).map((f) => `${f.id} ${f.object}`), ['I3 public.chat_files_before_insert()']);
});

// Task 1235 AC2: the messages pages read the other side of a chat through public.chat_partner(p_chat), which a signed-in session executes; it is allowed by its exact name only.
test('I3 (Task 1235 AC2): chat_partner is allow-listed for authenticated, by its exact name; without the entry, or as a lookalike, it is a finding', () => {
  const fn = { name: 'chat_partner', args: 'p_chat uuid', definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: true };
  assert.ok(Object.hasOwn(DEFINER_EXECUTE_ALLOWED, 'chat_partner'), 'chat_partner has an entry');
  assert.ok(DEFINER_EXECUTE_ALLOWED.chat_partner.length > 20, 'chat_partner states its reason');
  const cat = clean();
  cat.functions.push({ ...fn });
  assert.deepEqual(checkCatalog(cat), [], 'definer, authenticated, search_path pinned: no finding');
  const entry = DEFINER_EXECUTE_ALLOWED.chat_partner;
  try {
    delete DEFINER_EXECUTE_ALLOWED.chat_partner;
    assert.deepEqual(checkCatalog(cat).map((f) => `${f.id} ${f.object}`), ['I3 public.chat_partner(p_chat uuid)'], 'without its entry');
  } finally {
    DEFINER_EXECUTE_ALLOWED.chat_partner = entry;
  }
  const lookalike = clean();
  lookalike.functions.push({ ...fn, name: 'chat_partners' });
  assert.deepEqual(checkCatalog(lookalike).map((f) => `${f.id} ${f.object}`), ['I3 public.chat_partners(p_chat uuid)'], 'a lookalike name');
  const unpinned = clean();
  unpinned.functions.push({ ...fn, config: null });
  assert.deepEqual(checkCatalog(unpinned).map((f) => `${f.id} ${f.object}`), ['I3 public.chat_partner(p_chat uuid)'], 'an unpinned search path');
  // the two readers are security invoker: a session executes them and the audit has nothing to say
  const invokers = clean();
  invokers.functions.push({ name: 'chat_inbox', args: 'p_box text, p_search text, p_chat uuid, p_limit integer, p_offset integer', definer: false, config: ['search_path=""'], anon_exec: false, auth_exec: true });
  invokers.functions.push({ name: 'chat_unread_count', args: '', definer: false, config: ['search_path=""'], anon_exec: false, auth_exec: true });
  assert.deepEqual(checkCatalog(invokers), []);
});

test('I5 (AC9): a moderator write policy calling caller_has_permission with a literal key passes, in every form Postgres prints', () => {
  for (const call of ["caller_has_permission('listings.moderate'::text)", "( SELECT caller_has_permission('listings.moderate'::text) AS caller_has_permission)",
    "public.caller_has_permission('email_templates.manage'::text)", "caller_has_permission( 'reports.delete' )"]) {
    assert.deepEqual(ids(withQual(`${STAFF} AND ${call}`)), [], call);
  }
});

test('I5 (AC9): a lookalike function, a key that is not a literal, or a mere mention of role_permissions is not a key check', () => {
  for (const qual of [`${STAFF} AND role_has_permission('listings.moderate'::text)`, `${STAFF} AND has_permission('listings.moderate'::text)`,
    `${STAFF} AND caller_has_permission(key_column)`, `${STAFF} AND caller_has_permission(''::text)`,
    `${STAFF} AND (NOT (EXISTS ( SELECT 1 FROM role_permissions)))`]) {
    assert.deepEqual(ids(withQual(qual)), ['I5'], qual);
  }
});

test('the snapshot has a columns query with every field db-types-drift.mjs reads (AC8)', () => {
  assert.match(QUERIES.columns, /pg_attribute/);
  for (const field of [' as table', ' as kind', ' as name', ' as type', ' as udt', ' as typtype', ' as nullable', ' as is_array', ' as enum_values']) {
    assert.ok(QUERIES.columns.includes(`${field},`) || QUERIES.columns.includes(`${field}\n`), field);
  }
});

test('I6 (DB-03): a server-only users column is session-writable; a session-writable text column has no CHECK', () => {
  const cat = clean(); cat.columnGrants[0].cols += ',company_id';
  assert.deepEqual(ids(cat), ['I6']);
  const cat2 = clean(); cat2.checks = cat2.checks.filter((k) => !/\bwebsite\b/.test(k.def));
  assert.deepEqual(checkCatalog(cat2).map((f) => f.object), ['public.users.website']);
});

// Task 956 AC9 (F5): a session INSERT grant writes a users column as an UPDATE grant does; two PERMISSIVE policies with one
// table, command, roles and expressions repeat one rule (the duplicate notifications policies, AC7).
const findings = (cat) => checkCatalog(cat).map((f) => `${f.id} ${f.object}: ${f.message}`);

test('I6 (AC9): a session INSERT grant on a server-only users column; an INSERT-writable text column with no CHECK', () => {
  for (const grantee of ['authenticated', 'anon']) {
    const cat = clean(); cat.columnGrants.push({ table: 'users', grantee, privilege: 'INSERT', cols: 'company_id,name' });
    assert.deepEqual(findings(cat), ['I6 public.users.company_id: a session may INSERT this server-only column directly'], grantee);
  }
  const both = clean(); both.columnGrants[0].cols += ',company_id';
  both.columnGrants.push({ table: 'users', grantee: 'authenticated', privilege: 'INSERT', cols: 'company_id' });
  assert.deepEqual(findings(both), ['I6 public.users.company_id: a session may INSERT and UPDATE this server-only column directly']);
  const unchecked = clean(); unchecked.columnGrants = [{ table: 'users', grantee: 'authenticated', privilege: 'INSERT', cols: 'website' }];
  unchecked.checks = [];
  assert.deepEqual(checkCatalog(unchecked).map((f) => `${f.id} ${f.object}`), ['I6 public.users.website']);
});

const notice = (name, extra = {}) => ({ schema: 'public', table: 'notifications', name, permissive: 'PERMISSIVE', roles: '{public}', cmd: 'SELECT', qual: '(user_id = auth.uid())', with_check: null, ...extra });

test('I15 (AC9): two PERMISSIVE policies of one table, command and roles with the same expressions', () => {
  // the live pair of 2026-11-16 (db-catalog-audit.mjs --save): one equality written in each operand order
  const cat = clean(); cat.policies.push(notice('Users can view own notifications', { qual: '(auth.uid() = user_id)' }), notice('notifications_select'));
  assert.deepEqual(findings(cat), ['I15 public.notifications.notifications_select: repeats "Users can view own notifications" (SELECT for public)']);
  const same = clean();
  same.policies.push(notice('site_settings_public_read', { table: 'site_settings', qual: 'true' }), notice('site_settings_read', { table: 'site_settings', qual: 'true' }));
  assert.deepEqual(ids(same), ['I15']);
  const reordered = clean();
  reordered.policies.push(notice('a', { roles: '{anon,authenticated}' }), notice('b', { roles: '{authenticated,anon}' }), notice('c', { roles: '{anon,authenticated}' }));
  assert.deepEqual(checkCatalog(reordered).map((f) => `${f.id} ${f.object}`), ['I15 public.notifications.b', 'I15 public.notifications.c']);
  const asArray = clean(); asArray.policies.push(notice('a', { roles: ['authenticated', 'anon'] }), notice('b', { roles: '{anon,authenticated}' }));
  assert.deepEqual(ids(asArray), ['I15']);
  assert.deepEqual(asArray.policies.at(-2).roles, ['authenticated', 'anon'], 'the catalog given is not changed');
});

test('I15 (AC9): two policies that differ in an expression, the command, the roles, the mode or the table are not duplicates', () => {
  for (const other of [{ qual: '(recipient_id = auth.uid())' }, { qual: '((user_id = auth.uid()) AND (is_read = false))' }, { with_check: '(user_id = auth.uid())' },
    { cmd: 'UPDATE' }, { roles: '{authenticated}' }, { permissive: 'RESTRICTIVE' }, { table: 'saved_searches' }, { schema: 'storage' }]) {
    const cat = clean(); cat.policies.push(notice('a'), notice('b', other));
    assert.deepEqual(ids(cat), [], JSON.stringify(other));
  }
  const ordered = clean(); ordered.policies.push(notice('a', { qual: '(created_at < now())' }), notice('b', { qual: '(now() < created_at)' }));
  assert.deepEqual(ids(ordered), [], 'only an equality reads the same both ways');
});

test('I7 (DB-08): the public read of active listings has no expiry rule', () => {
  const cat = clean(); cat.policies[1].qual = "(status = ANY (ARRAY['active'::listing_status, 'sold'::listing_status]))";
  assert.deepEqual(ids(cat), ['I7']);
});

test('I8 (DB-04): the owner update of a listing does not name the status, unless a moderation trigger exists', () => {
  const cat = clean(); cat.policies[3].qual = '(auth.uid() = user_id)';
  assert.deepEqual(ids(cat), ['I8']);
  cat.triggers.push({ table: 'listings', name: 'listings_owner_edit_moderation', timing: 'BEFORE', events: 'UPDATE' });
  assert.deepEqual(ids(cat), []);
});

test('I9 (DB-06): a bucket without a size or type limit', () => {
  const cat = clean(); cat.buckets[0].file_size_limit = null; cat.buckets[0].allowed_mime_types = null;
  assert.deepEqual(ids(cat), ['I9', 'I9']);
});

// Task 1223 AC2: a view of `public` that runs with its owner's rights skips the caller's row level security (the Supabase linter's
// "Security Definer View"); the audit reads every view's options and reports one whose security_invoker is not a true Boolean value.
const viewFinding = (options, name = 'public_user_profiles') => findings({ ...clean(), views: [{ name, options }] });

test('I16 (Task 1223 AC2): a view that runs with its owner\'s rights is a finding that names it', () => {
  const expected = ['I16 public.public_user_profiles: a view that runs with its owner\'s rights (security_invoker is not true): it skips the caller\'s row level security'];
  assert.deepEqual(viewFinding(['security_invoker=false']), expected, 'security_invoker=false');
  assert.deepEqual(viewFinding(null), expected, 'no options');
  assert.deepEqual(viewFinding(['check_option=local']), expected, 'another option only');
  assert.deepEqual(viewFinding(['security_barrier=true']), expected, 'security_barrier is not security_invoker');
  assert.deepEqual(viewFinding('{check_option=local}'), expected, 'the array text form, another option only');
  assert.deepEqual(viewFinding(['security_invoker=off']), expected, 'off');
  assert.deepEqual(viewFinding(['security_invoker=o']), expected, 'o is ambiguous between on and off');
  assert.deepEqual(viewFinding(['security_invoker=']), expected, 'an empty value');
  assert.deepEqual(viewFinding(['security_invoker=truex']), expected, 'not a prefix of true');
  assert.deepEqual(viewFinding(['xsecurity_invoker=true']), expected, 'the option name is anchored at its start');
  assert.deepEqual(viewFinding(['security_invokers=true']), expected, 'the option name is whole');
});

test('I16 (Task 1223 AC2): security_invoker in every true spelling Postgres accepts is no finding', () => {
  for (const value of ['true', 'on', 'TRUE', 'On', 'yes', 'YES', '1', 't', 'tr', 'tru', 'y', 'ye']) {
    assert.deepEqual(viewFinding([`security_invoker=${value}`]), [], value);
  }
  assert.deepEqual(viewFinding(['check_option=local', 'security_invoker=true']), [], 'among other options');
  assert.deepEqual(viewFinding('{security_invoker=true}'), [], 'the array text form');
});

test('I16 (Task 1223 AC2): an empty or missing views list is no finding; each definer view among several is named', () => {
  assert.deepEqual(findings({ ...clean(), views: [] }), []);
  assert.deepEqual(findings(clean()), [], 'a snapshot saved before the views query has no views key');
  const cat = { ...clean(), views: [{ name: 'a', options: ['security_invoker=true'] }, { name: 'b', options: ['security_invoker=false'] }, { name: 'c', options: null }] };
  assert.deepEqual(checkCatalog(cat).map((f) => `${f.id} ${f.object}`), ['I16 public.b', 'I16 public.c']);
});

test('Task 1223: the views query reads the name and options of every view of public', () => {
  assert.match(QUERIES.views, /c\.relname as name/);
  assert.match(QUERIES.views, /c\.reloptions as options/);
  assert.match(QUERIES.views, /n\.nspname = 'public'/);
  assert.match(QUERIES.views, /c\.relkind = 'v'/);
});

// Task 1238 AC3: a side starts and reads the arbitrations of its chat through two definer functions a signed-in session executes; each is allowed by its exact name only.
test('I3 (Task 1238 AC3): chat_start_arbitration and chat_arbitration are allow-listed for authenticated, each by its exact name; without the entry, or as a lookalike, each is a finding', () => {
  for (const [name, args] of [['chat_start_arbitration', 'p_chat uuid, p_reason text'], ['chat_arbitration', 'p_chat uuid']]) {
    const fn = { name, args, definer: true, config: ['search_path=""'], anon_exec: false, auth_exec: true };
    assert.ok(Object.hasOwn(DEFINER_EXECUTE_ALLOWED, name), `${name} has an entry`);
    assert.ok(DEFINER_EXECUTE_ALLOWED[name].length > 20, `${name} states its reason`);
    const cat = clean();
    cat.functions.push({ ...fn });
    assert.deepEqual(checkCatalog(cat), [], `${name}: definer, authenticated, search_path pinned: no finding`);
    const entry = DEFINER_EXECUTE_ALLOWED[name];
    try {
      delete DEFINER_EXECUTE_ALLOWED[name];
      assert.deepEqual(checkCatalog(cat).map((f) => `${f.id} ${f.object}`), [`I3 public.${name}(${args})`], `${name}: without its entry`);
    } finally {
      DEFINER_EXECUTE_ALLOWED[name] = entry;
    }
    const lookalike = clean();
    lookalike.functions.push({ ...fn, name: `${name}s` });
    assert.deepEqual(checkCatalog(lookalike).map((f) => `${f.id} ${f.object}`), [`I3 public.${name}s(${args})`], `${name}: a lookalike name`);
  }
  // the status step is for the server's role alone and runs with its rights: it needs no entry, and it has none
  assert.ok(!Object.hasOwn(DEFINER_EXECUTE_ALLOWED, 'chat_arbitration_set'));
});

test('the connection string, host, user and password never reach a printed error', () => {
  const cs = 'postgresql://postgres.abcdefghij:S3cret-Pass@aws-0-eu.pooler.supabase.com:6543/postgres';
  const shown = scrub(`connect failed for ${cs} at aws-0-eu.pooler.supabase.com as postgres.abcdefghij with S3cret-Pass`, secretParts(cs));
  for (const s of ['S3cret-Pass', 'aws-0-eu.pooler.supabase.com', 'postgres.abcdefghij']) assert.ok(!shown.includes(s), s);
});
