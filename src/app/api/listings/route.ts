import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { LISTINGS_PER_PAGE } from '@/modules/listings/constants'
import { parseSearchParams, applyListingFilters } from '@/modules/listings/domain/filterEngine'
import { LISTING_SELECT } from '@/modules/listings/lib/listingSelect'
import { applyPublicVisibility } from '@/modules/listings/lib/visibility'

export async function GET(req: NextRequest) {
  const filters = parseSearchParams(req.nextUrl.searchParams)
  const { tab, sort, page } = filters
  const from = (page - 1) * LISTINGS_PER_PAGE
  const to   = from + LISTINGS_PER_PAGE - 1

  const supabase = await createClient()
  let query = supabase
    .from('listings')
    .select(LISTING_SELECT, { count: 'exact' })

  if (tab === 'closed') {
    query = query.in('status', ['sold', 'rented'])
  } else {
    query = applyPublicVisibility(query)
  }

  query = applyListingFilters(query, filters)

  if (sort === 'price_asc')  query = query.order('price',     { ascending: true })
  else if (sort === 'price_desc') query = query.order('price', { ascending: false })
  else if (sort === 'area_desc')  query = query.order('area_gross', { ascending: false })
  else if (sort === 'area_asc')   query = query.order('area_gross', { ascending: true, nullsFirst: false })
  else if (tab === 'closed')      query = query.order('updated_at', { ascending: false })
  else {
    query = query.order('is_premium',  { ascending: false })
    query = query.order('created_at',  { ascending: false })
  }

  const { data, count, error } = await query.range(from, to)

  // A range that starts past the last row is refused (PGRST103, Task 1272): past page 1 that is an empty page of this search, not a failure. The refusal carries no
  // total, so a count of its own reads it with the same status rule and filters; a count that cannot be read leaves the failure below.
  if (error?.code === 'PGRST103' && page > 1) {
    let counting = supabase.from('listings').select('id, location:locations(id)', { count: 'exact', head: true })
    if (tab === 'closed') {
      counting = counting.in('status', ['sold', 'rented'])
    } else {
      counting = applyPublicVisibility(counting)
    }
    const { count: total, error: countError } = await applyListingFilters(counting, filters)
    if (!countError && total !== null) return NextResponse.json({ listings: [], total })
  }

  if (error) {
    console.error('Failed to fetch listings via API', { error })
    return NextResponse.json({ error: 'Failed to fetch listings' }, { status: 500 })
  }

  return NextResponse.json({ listings: data ?? [], total: count ?? 0 })
}
