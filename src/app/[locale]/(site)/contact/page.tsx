import type { Metadata, ResolvingMetadata } from 'next'
import { getTranslations, setRequestLocale } from 'next-intl/server'
import { ContactForm } from '@/modules/contacts/components/ContactForm'
import { localeAlternates } from '@/lib/seo/alternates'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}, parent: ResolvingMetadata): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'contact' })
  // Task 1233: the layout's Open Graph with the contact page's own address (`og:url`, its canonical)
  const alternates = localeAlternates(locale, '/contact')
  return {
    title: `${t('title')} — Lero.al`,
    description: t('subtitle'),
    alternates,
    openGraph: { ...(await parent).openGraph, url: alternates.canonical },
  }
}

export default async function ContactPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  setRequestLocale(locale)

  const t = await getTranslations('contact')

  return (
    <div className="container-wide py-12 md:py-16">
      <div className="max-w-2xl mx-auto">
        <div className="mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold mb-3">{t('title')}</h1>
          <p className="text-muted-foreground leading-relaxed">{t('subtitle')}</p>
        </div>
        <ContactForm />
      </div>
    </div>
  )
}
