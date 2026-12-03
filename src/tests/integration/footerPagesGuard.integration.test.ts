/**
 * Task 1078 AC1, AC2: a footer link and its page change one at a time, in the REAL development database (the triggers of
 * `supabase/sql_migrations/task1078/task1078.sql`), whoever writes — here the service role, which no application check stands in front of.
 *  - SEC-1078-PAGE-DENY / SEC-1078-PAGE-ALLOW: a page an enabled footer link names is not deleted, unpublished or renamed; with the link disabled it is;
 *  - SEC-1078-FOOTER-DENY / SEC-1078-FOOTER-ALLOW: a footer row is not written with an enabled link to a page that is not published; the row written back unchanged,
 *    a disabled link, an external address and each static path are;
 *  - SEC-1078-RACE: "add the link" and "delete the page" sent together never both commit.
 * Needs task1078.sql applied by the owner (until then the DENY and RACE cases fail: the database writes what they expect it to refuse).
 * Synthetic pages only, each slug starting with the run prefix (`<RUN>-it1078`, after a rename `<RUN>-it1078-renamed`), so that `removeRun` and the CI sweep remove them.
 * The one real row written is the `it` row of `site_footer` (owner decision O1078-2, 2026-11-28): it is read first and written back once without any
 * `zz_synth_` link (Task 1078 R1; `removeRun` also strips the links of its own run), written back after every case, and at the end
 * restored and read back equal.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> TURNSTILE_SECRET_KEY= npm run test:security-integration -- src/tests/integration/footerPagesGuard.integration.test.ts
 */
import { isDeepStrictEqual } from 'node:util'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { escapeLike } from '@/lib/postgrest/escape'
import { STATIC_INTERNAL_PATHS } from '@/lib/footer-route-allowlist'
import { createRun, type Run } from '@/tests/integration/fixtures'

type Row = Record<string, unknown>
type Refusal = { error: { code?: string; message?: string } | null }

let run: Run
let slug: string
/** the `it` row of `site_footer` as it was before this file ran, without any link a run wrote (Task 1078 R1) */
let original: Row | undefined

/** the row with every link whose `id` starts with `zz_synth_` removed from its three lists: a link an earlier stopped or a concurrent run left is never restored */
const withoutSyntheticLinks = (row: Row): Row => ({
  ...row,
  ...Object.fromEntries(['nav_links', 'info_links', 'social_links'].map(list => [list, Array.isArray(row[list])
    ? (row[list] as unknown[]).filter(link => !(typeof (link as { id?: unknown } | null)?.id === 'string' && (link as { id: string }).id.startsWith('zz_synth_')))
    : row[list]])),
})

const readIt = async (): Promise<Row> => {
  const row = await run.admin.from('site_footer').select('*').eq('locale', 'it').single()
  expect(row.error, 'the it footer row is read').toBeNull()
  return row.data as Row
}
/** the three link lists of the `it` row as they were */
const restoreFooter = () => run.admin.from('site_footer')
  .update({ nav_links: original!.nav_links, info_links: original!.info_links, social_links: original!.social_links })
  .eq('locale', 'it')
const writeIt = (lists: Row) => run.admin.from('site_footer').update(lists).eq('locale', 'it')
const footerLink = (url: string, enabled = true) => ({ id: `${run.RUN}-link`, label: `${run.RUN} link`, url, enabled, order: 0 })

async function makePage(isPublished = true): Promise<Row> {
  const page = await run.admin.from('pages')
    .insert({ title: `${run.RUN} it1078`, slug, content: {}, is_published: isPublished })
    .select('id, title, slug, is_published').single()
  expect(page.error, 'the synthetic page is created').toBeNull()
  return page.data as Row
}
const readPage = async (id: unknown) => {
  const page = await run.admin.from('pages').select('id, title, slug, is_published').eq('id', id as number).maybeSingle()
  expect(page.error, 'the synthetic page is read').toBeNull()
  return page.data as Row | null
}
function expectRefused(result: Refusal, message: string, label: string) {
  expect(result.error?.code, `${label}: refused with 23514`).toBe('23514')
  expect(result.error?.message, `${label}: refused as ${message}`).toBe(message)
}

beforeAll(async () => {
  run = createRun()
  slug = `${run.RUN}-it1078`
  original = withoutSyntheticLinks(await readIt())
  // written back once without the synthetic links; the row must be accepted, or no case could write it back
  expect((await restoreFooter()).error, 'the it row written back without synthetic links is accepted').toBeNull()
})

afterEach(async () => {
  if (!original) return
  expect((await restoreFooter()).error, 'the it row is written back after the case').toBeNull()
  const removed = await run.admin.from('pages').delete().like('slug', `${escapeLike(run.RUN)}%`)
  expect(removed.error, 'the synthetic pages of the case are removed').toBeNull()
})

afterAll(async () => {
  try {
    if (original) {
      expect((await restoreFooter()).error, 'the it row is restored').toBeNull()
      expect(await readIt(), 'the it row is restored equal to the row read first').toEqual(original)
    }
  } finally {
    const result = await run.cleanup()
    expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
  }
})

describe('pages_footer_guard (AC1)', () => {
  it('[SEC-1078-PAGE-DENY] a page an enabled footer link names is not deleted, unpublished or renamed, and stays unchanged', async () => {
    for (const url of [`/${slug}`, ` /${slug}/?x#y`]) {
      const page = await makePage()
      expect((await writeIt({ nav_links: [footerLink(url)] })).error, `the link ${JSON.stringify(url)} to the published page is saved`).toBeNull()

      expectRefused(await run.admin.from('pages').delete().eq('id', page.id as number), 'page_in_footer', `delete, link ${JSON.stringify(url)}`)
      expectRefused(await run.admin.from('pages').update({ is_published: false }).eq('id', page.id as number), 'page_in_footer', `unpublish, link ${JSON.stringify(url)}`)
      expectRefused(await run.admin.from('pages').update({ slug: `${slug}-renamed` }).eq('id', page.id as number), 'page_in_footer', `rename, link ${JSON.stringify(url)}`)
      expect(await readPage(page.id), 'the page is unchanged').toEqual(page)

      expect((await restoreFooter()).error).toBeNull()
      expect((await run.admin.from('pages').delete().eq('id', page.id as number)).error, 'without the link the page is removed').toBeNull()
    }
  })

  it('[SEC-1078-PAGE-ALLOW] with the link disabled the page is renamed, unpublished and deleted', async () => {
    const page = await makePage()
    expect((await writeIt({ nav_links: [footerLink(`/${slug}`, false)] })).error, 'the disabled link is saved').toBeNull()

    expect((await run.admin.from('pages').update({ slug: `${slug}-renamed` }).eq('id', page.id as number)).error, 'rename').toBeNull()
    expect((await run.admin.from('pages').update({ is_published: false }).eq('id', page.id as number)).error, 'unpublish').toBeNull()
    expect(await readPage(page.id)).toEqual({ ...page, slug: `${slug}-renamed`, is_published: false })
    expect((await run.admin.from('pages').delete().eq('id', page.id as number)).error, 'delete').toBeNull()
    expect(await readPage(page.id), 'the page is deleted').toBeNull()
  })
})

describe('site_footer_pages_guard (AC2)', () => {
  it('[SEC-1078-FOOTER-DENY] an enabled link to an unpublished or missing page is refused in each list and the row stays unchanged', async () => {
    await makePage(false)
    for (const url of [`/${slug}`, `/${slug}-missing`]) {
      for (const list of ['nav_links', 'info_links', 'social_links']) {
        expectRefused(await writeIt({ [list]: [footerLink(url)] }), 'invalid_internal_link', `${list} ${url}`)
        expect(await readIt(), `${list} ${url}: the row is unchanged`).toEqual(original)
      }
    }
  })

  it('[SEC-1078-FOOTER-ALLOW] the row written back unchanged, a disabled link, an external address and each static path are saved', async () => {
    expect((await restoreFooter()).error, 'written back unchanged').toBeNull()
    expect(await readIt()).toEqual(original)

    const allowed = [
      footerLink(`/${slug}-missing`, false),
      footerLink(`https://example.com/${run.RUN}`),
      ...STATIC_INTERNAL_PATHS.map(path => footerLink(path)),
    ]
    for (const item of allowed) {
      expect((await writeIt({ nav_links: [item] })).error, `${item.url} (enabled: ${item.enabled})`).toBeNull()
      expect((await readIt()).nav_links, `${item.url} is stored`).toEqual([item])
    }
  })

  it('[SEC-1078-RACE] "add the link" and "delete the page" sent together never both commit, in 10 rounds', async () => {
    for (let round = 0; round < 10; round++) {
      const page = await makePage()
      const [linkWrite, pageDelete] = await Promise.all([
        writeIt({ nav_links: [footerLink(`/${slug}`)] }),
        run.admin.from('pages').delete().eq('id', page.id as number),
      ])
      const footer = await readIt()
      // jsonb stores the keys of an object in its own order: compared as values, not as text
      const linkStored = isDeepStrictEqual(footer.nav_links, [footerLink(`/${slug}`)])
      const pageGone = (await readPage(page.id)) === null
      expect(linkStored && pageGone, `round ${round}: the link and the deletion both committed`).toBe(false)
      if (linkStored) expectRefused(pageDelete, 'page_in_footer', `round ${round}: the deletion after the link`)
      else expectRefused(linkWrite, 'invalid_internal_link', `round ${round}: the link after the deletion`)

      expect((await restoreFooter()).error).toBeNull()
      expect((await run.admin.from('pages').delete().eq('id', page.id as number)).error).toBeNull()
    }
  })
})
