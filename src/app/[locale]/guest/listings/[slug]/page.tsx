import { setRequestLocale } from 'next-intl/server'
import { listingMetadata, listingPage } from '../../../listingPage'

// Task 1201: a guest's listing page, built once per address and kept by ISR for five minutes (or until a writer's `expirePublic` revalidates the whole `/[locale]/guest` tree,
// `revalidatePath.md`: "Invalidates the layout …, all nested layouts beneath it, and all pages beneath them"). The proxy rewrites a guest's `/<locale>/listings/<slug>` here, only for a request
// with no session, no `rv_listings` cookie and no `Save-Data: on`, and for the form of slug `generateSlug` writes; it answers this path itself with a 404. Nothing here may read the
// request: the body is `listingPage(…, true)`, which reads the rows through the anon client and the public cache only, and every failed read throws, so ISR keeps the last good page.
// A missing listing is `notFound()`, a successful ISR result (a 404 is one of the statuses a revalidation accepts, https://vercel.com/docs/incremental-static-regeneration).
export const revalidate = 300

interface Props {
  params: Promise<{ locale: string; slug: string }>
}

// an empty list: no path is built at deploy time, each `/<locale>/guest/listings/<slug>` is built on its first request and then revalidated (`generate-static-params.md`)
export async function generateStaticParams(): Promise<{ locale: string; slug: string }[]> {
  return []
}

// the title, description, Open Graph, robots and alternates are the listing page's, with the canonical `/<locale>/listings/<slug>`, never `/guest`
export async function generateMetadata({ params }: Props) {
  const { slug, locale } = await params
  return listingMetadata(slug, locale, true)
}

export default async function GuestListingPage({ params }: Props) {
  const { slug, locale } = await params
  // the language comes from the address: next-intl would otherwise read it from the request's headers, which would make the page dynamic
  setRequestLocale(locale)
  return listingPage(slug, locale, true)
}
