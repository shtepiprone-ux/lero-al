import { listingMetadata, listingPage } from '../../../listingPage'

// Task 1201: the body of the page lives in `src/app/[locale]/listingPage.tsx`, shared with the cached guest page (`src/app/[locale]/guest/listings/[slug]`); `false` is this route's own code.
interface Props {
  params: Promise<{ locale: string; slug: string }>
}

export async function generateMetadata({ params }: Props) {
  const { slug, locale } = await params
  return listingMetadata(slug, locale, false)
}

export default async function ListingPage({ params }: Props) {
  const { slug, locale } = await params
  return listingPage(slug, locale, false)
}
