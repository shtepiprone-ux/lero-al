const BASE_MAX_LENGTH = 80
const EMPTY_BASE = 'listing'

// A listing slug: the title as a-z and 0-9 joined by single hyphens, then the creation time in base 36.
// The database refuses a session INSERT whose slug is not ^[a-z0-9]+(-[a-z0-9]+)*$ or is longer than 120 characters (hardening v7.1), so the
// result matches that whatever the title holds: a run of hyphens collapses to one, the hyphens left by the 80-character cut are trimmed again,
// and a title with no Latin letter or digit gets the base `listing`. A plain module, not a Server Action (Task 923 R82 (d)).
export function generateSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BASE_MAX_LENGTH)
    .replace(/-+$/, '')
  return `${base || EMPTY_BASE}-${Date.now().toString(36)}`
}

// Task 1201: the form `generateSlug` writes, for the proxy's one cheap check before it sends a guest's `/<locale>/listings/<slug>` to the cached tree (a made-up slug would otherwise cost one
// render and one ISR write per address, a Hobby plan's usage; OWASP Denial_of_Service: "Using validation that is cheap in resources first"). A base of 1 to 80 characters (`a-z0-9` runs joined by
// single hyphens), `-`, and 8 base-36 characters, `Date.now().toString(36)`, whose time lies between 2025-01-01 and `now`. The length is tested before the pattern, the pattern is one character
// class with a bound (no nested quantifier: linear), the hyphen rules are plain string tests. `create`, `edit` and `guest` have no such suffix and never pass.
const TIME_LENGTH = 8
const MAX_SLUG_LENGTH = BASE_MAX_LENGTH + 1 + TIME_LENGTH
const EARLIEST_CREATION = Date.UTC(2025, 0, 1)

export function isCacheableListingSlug(slug: string, now: number): boolean {
  if (slug.length > MAX_SLUG_LENGTH || !/^[a-z0-9-]+$/.test(slug)) return false
  if (slug.startsWith('-') || slug.endsWith('-') || slug.includes('--')) return false
  const cut = slug.lastIndexOf('-')
  if (cut < 1 || cut > BASE_MAX_LENGTH || slug.length - cut - 1 !== TIME_LENGTH) return false
  const time = parseInt(slug.slice(cut + 1), 36)
  return time >= EARLIEST_CREATION && time <= now
}
