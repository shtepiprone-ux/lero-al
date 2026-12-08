import 'server-only'
import { createClient } from '@supabase/supabase-js'

/**
 * Task 1157: the guest's view of the database, for the rows the guest pages keep in Redis. The anon key with no cookie and no session, so row-level security answers
 * exactly what a visitor who is not signed in may read, and nothing a session could add is ever stored for everyone.
 */
export function createAnonClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
