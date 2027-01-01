/**
 * The one cached read of `site_settings`. It lives in `lib` so that a module of any layer can use it (Task 1277: the letters of `modules/notifications` take the
 * site's logo, and a module may not import `modules/admin`). `modules/admin/lib/settings.ts` builds its readers on it and the admin's saves expire its tag.
 */
import 'server-only'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'

export const SITE_SETTINGS_CACHE_TAG = 'site-settings'

/**
 * Every `site_settings` row (each is public: the policy `site_settings_public_read`), cached one hour and expired by the admin's saves (Task 1110, O1110-1). A failed
 * read throws: a throw is not cached, so one failure is never served for an hour.
 */
export const readSiteSettings = unstable_cache(
  async (): Promise<Record<string, string>> => {
    const db = createAdminClient()
    const { data, error } = await db.from('site_settings').select('key, value')
    if (error) throw new Error('site_settings read failed')
    return Object.fromEntries((data ?? []).map((row) => [row.key as string, row.value as string]))
  },
  [SITE_SETTINGS_CACHE_TAG],
  { revalidate: 3600, tags: [SITE_SETTINGS_CACHE_TAG] },
)
