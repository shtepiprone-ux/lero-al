/**
 * Real-boundary suite for Task 1272 (AC3): a chosen region finds the listings of the whole region, on the REAL database of the approved development project.
 * The run makes its own places (a region, a city and a village of it, a second region) and listings, all with its `zz_synth_` prefix; `run.cleanup()` removes and verifies both.
 * The reads are a guest's, through the real row policies and the real filter engine. `applyPublicVisibility` leaves every synthetic listing out (Task 1035), so the rows
 * expected here are read without it; one case adds it, as every caller does, and shows that the region condition stands beside it and not in its place.
 *  - SEC-1272-REGION-ALLOW: the region finds the active listings of itself, its city and its village; a city and a village only their own; a second region none;
 *  - SEC-1272-REGION-DENY: no place gives a guest the pending listing of the city.
 * Run: SECURITY_TEST_TARGET=development SECURITY_TEST_PROJECT_REF=<ref> npm run test:security-integration -- src/modules/listings/domain/regionFilter.integration.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyListingFilters, parseSearchParams } from '@/modules/listings/domain/filterEngine'
import { applyPublicVisibility } from '@/modules/listings/lib/visibility'
import { createRun, type Run } from '@/tests/integration/fixtures'

const PLACES = ['region', 'city', 'village', 'other'] as const
type ListingTag = 'in-region' | 'in-city' | 'in-village' | 'pending-in-city'

let run: Run
const place = {} as Record<(typeof PLACES)[number], number>
const listing = {} as Record<ListingTag, string>

async function makePlace(tag: (typeof PLACES)[number], type: 'region' | 'city' | 'village', regionId: number | null): Promise<number> {
  const made = await run.admin.from('locations').insert({ name_al: `${run.RUN} ${tag}`, slug: `${run.RUN}-${tag}`, type, region_id: regionId }).select('id').single()
  if (made.error || !made.data) throw new Error(`fixture: could not create place ${tag}`)
  return made.data.id as number
}

async function makeListingAt(ownerId: string, tag: ListingTag,status: 'active' | 'pending', locationId: number): Promise<string> {
  const made = await run.makeListing(ownerId, status, tag)
  const moved = await run.admin.from('listings').update({ location_id: locationId }).eq('id', made.id).select('id').single()
  if (moved.error) throw new Error(`fixture: could not place listing ${tag}`)
  return made.id
}

/** The ids a search on one place returns to `client`, after checking that the count (asked for as the saved-search job asks, `head: true`) equals the rows. */
async function search(client: Run['admin'], locationId: number, publicRule = false): Promise<string[]> {
  const filters = parseSearchParams(new URLSearchParams({ location_id: String(locationId) }))
  const read = (head: boolean) => {
    const query = client.from('listings').select('id, location:locations(id)', head ? { count: 'exact', head: true } : undefined)
    return applyListingFilters(publicRule ? applyPublicVisibility(query) : query, filters)
  }
  const rows = await read(false)
  const counted = await read(true)
  expect(rows.error, 'a failed read is a failure, never "no rows"').toBeNull()
  expect(counted.error).toBeNull()
  expect(counted.count, 'the count equals the rows').toBe(rows.data!.length)
  return rows.data!.map((row) => row.id as string).sort()
}

const ids = (...tags: ListingTag[]) =>tags.map((tag) => listing[tag]).sort()

beforeAll(async () => {
  run = createRun()
  const owner = await run.makeUser('region-filter-owner', { role: 'user' })
  place.region = await makePlace('region', 'region', null)
  place.city = await makePlace('city', 'city', place.region)
  place.village = await makePlace('village', 'village', place.region)
  place.other = await makePlace('other', 'region', null)
  listing['in-region'] = await makeListingAt(owner.id, 'in-region', 'active', place.region)
  listing['in-city'] = await makeListingAt(owner.id, 'in-city', 'active', place.city)
  listing['in-village'] = await makeListingAt(owner.id, 'in-village', 'active', place.village)
  listing['pending-in-city'] = await makeListingAt(owner.id, 'pending-in-city', 'pending', place.city)
})
afterAll(async () => {
  const result = await run.cleanup()
  expect(result, 'the synthetic rows of this run are removed and that is verified').toEqual({ verified: true, remaining: 0, errors: [] })
})

describe('regionFilter', () => {
  it('the fixtures are there: every listing stands on its place with its status', async () => {
    const read = await run.admin.from('listings').select('id, location_id, status').in('id', Object.values(listing))
    expect(read.error).toBeNull()
    expect([...(read.data ?? [])].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: listing['in-region'], location_id: place.region, status: 'active' },
      { id: listing['in-city'], location_id: place.city, status: 'active' },
      { id: listing['in-village'], location_id: place.village, status: 'active' },
      { id: listing['pending-in-city'], location_id: place.city, status: 'pending' },
    ].sort((a, b) => a.id.localeCompare(b.id)))
  })

  it.each([
    ['region', ['in-region', 'in-city', 'in-village']],
    ['city', ['in-city']],
    ['village', ['in-village']],
    ['other', []],
  ] as const)('[SEC-1272-REGION-ALLOW] a guest searching the %s gets exactly its active listings', async (where, expected) => {
    expect(await search(run.anonymousClient(), place[where])).toEqual(ids(...expected))
  })

  it('[SEC-1272-REGION-DENY] the filter matches the pending listing of the region, and no search of a guest returns it', async () => {
    // the control: without the row policies the same search returns it, so what hides it from a guest is the policy
    expect(await search(run.admin, place.region)).toContain(listing['pending-in-city'])
    for (const where of PLACES) {
      expect(await search(run.anonymousClient(), place[where]), where).not.toContain(listing['pending-in-city'])
    }
  })

  it('[SEC-1272-REGION-DENY] with the public visibility rule in the same query the synthetic listings of the region stay out', async () => {
    expect(await search(run.anonymousClient(), place.region, true)).toEqual([])
  })
})
