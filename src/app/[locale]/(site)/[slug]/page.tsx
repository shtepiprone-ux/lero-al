import { notFound } from 'next/navigation'
import { setRequestLocale } from 'next-intl/server'
import { createClient } from '@/lib/supabase/server'
import { createAnonClient } from '@/lib/supabase/anon'
import { isGuestRequest, readPublic } from '@/lib/cache/publicData'
import { routing } from '@/i18n/routing'
import { isReservedSlug } from '@/lib/reserved-slugs'
import { localeAlternates } from '@/lib/seo/alternates'
import { CmsPageView } from '@/modules/cms/components/CmsPageView'
import type { PageContent } from '@/types/database'
import type { Metadata, ResolvingMetadata } from 'next'

type Props = { params: Promise<{ locale: string; slug: string }> }

/**
 * Task 1157: a guest's metadata and page share one Redis entry of the published page, filled by the anon client (published pages only). A read error logs as before; a
 * signed-in request, no Redis, an error or no page runs the query of before.
 */
async function readGuestPage(slug: string, locale: string) {
  if (!(await isGuestRequest())) return null
  return readPublic('pages', slug, async () => {
    const { data, error } = await createAnonClient()
      .from('pages')
      .select('id, title, slug, content, is_published')
      .eq('slug', slug)
      .eq('is_published', true)
      .maybeSingle()
    if (error) console.error('CmsSlugPage: pages query failed', { error, slug, locale })
    return data
  })
}

export async function generateMetadata({ params }: Props, parent: ResolvingMetadata): Promise<Metadata> {
  const { locale, slug } = await params
  if (isReservedSlug(slug)) return {}
  const supabase = await createClient()
  const guestPage = await readGuestPage(slug, locale)
  const { data: page, error } = guestPage ? { data: guestPage, error: null } : await supabase
    .from('pages')
    .select('content')
    .eq('slug', slug)
    .eq('is_published', true)
    .maybeSingle()
  if (error) {
    console.error('CmsSlugPage.generateMetadata: pages query failed', { error, slug, locale })
  }
  if (!page) return {}
  const content = page.content as PageContent | null
  if (!content) return {}
  const loc = locale as keyof PageContent
  const localeContent = (content[loc]?.title ? content[loc] : content.sq) ?? null
  // Task 1233: the layout's Open Graph with this page's own address (`og:url`, its canonical)
  const alternates = localeAlternates(locale, `/${encodeURIComponent(slug)}`)
  return { title: localeContent?.title ?? '', alternates, openGraph: { ...(await parent).openGraph, url: alternates.canonical } }
}

export default async function CmsSlugPage({ params }: Props) {
  const { locale, slug } = await params

  if (!(routing.locales as readonly string[]).includes(locale)) notFound()
  setRequestLocale(locale)

  // Reserved slugs are handled by existing routes; if they somehow reach here, 404.
  if (isReservedSlug(slug)) notFound()

  const supabase = await createClient()
  const guestPage = await readGuestPage(slug, locale)
  const { data: page, error } = guestPage ? { data: guestPage, error: null } : await supabase
    .from('pages')
    .select('id, title, slug, content, is_published')
    .eq('slug', slug)
    .eq('is_published', true)
    .maybeSingle()

  if (error) {
    console.error('CmsSlugPage: pages query failed', { error, slug, locale })
  }

  if (!page) notFound()

  const content = page.content as PageContent | null
  if (!content) notFound()

  const loc = locale as keyof PageContent
  const hasLocaleContent = !!(content[loc]?.title || content[loc]?.body)
  const rendered = hasLocaleContent ? content[loc] : content.sq

  // If sq fallback is also empty, 404
  if (!rendered?.title && !rendered?.body) notFound()

  return <CmsPageView title={rendered.title} body={rendered.body} />
}
