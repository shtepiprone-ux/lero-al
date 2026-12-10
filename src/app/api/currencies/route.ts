import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import { createAnonClient } from '@/lib/supabase/anon'
import { createClient } from '@/lib/supabase/server'
import { getActiveCurrencies } from '@/modules/currency/lib/queries'

/**
 * Task 1183: the active currencies of `useCurrencies`. A guest's list is kept in Redis by `readPublic` (Task 1157), filled on a miss by the cookie-less anon client; a
 * signed-in visitor's is read with their own session client and never cached. No answer is kept by a shared cache; a failed read answers a generic 503.
 */
export async function GET() {
  try {
    const currencies = (await isGuestRequest())
      ? await readPublic('currencies', 'active', () => getActiveCurrencies(createAnonClient()))
      : await getActiveCurrencies(await createClient())
    return Response.json(currencies, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    // the error's name only: never its message, a row, a URL or a token
    console.error('[api/currencies]', err instanceof Error ? err.name : typeof err)
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
