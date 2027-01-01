import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { RootDocument } from '../RootDocument'
import { routing } from '@/i18n/routing'
import { publicClientMessages } from '@/i18n/clientMessages'

export { viewport } from '../RootDocument'

// Task 988 (owner decision O988-4): the language of every page, the site's (`(site)/layout.tsx` holds its header, footer and frame) and the admin's (`admin/layout.tsx`).
// Task 1200: and the ROOT layout: `<html lang>` (`RootDocument`, `../RootDocument.tsx`) is the language of the address, which a request header used to give (the deleted
// `src/app/layout.tsx` read `headers()`). A root layout that reads a request API makes every route dynamic (`production-checklist.md`); this one reads none, so a page may be cached (`guest/page.tsx`).
export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params

  if (!(routing.locales as readonly string[]).includes(locale)) {
    notFound()
  }

  // Tell next-intl which locale to use for this request tree.
  // Required when running without createMiddleware locale routing.
  setRequestLocale(locale)

  const messages = await getMessages()
  // Task 1269: the pop-up messages stand above the translations, so the document hands their close button its word
  const tc = await getTranslations({ locale, namespace: 'common' })

  return (
    <RootDocument lang={locale} closeLabel={tc('close')}>
      <NextIntlClientProvider locale={locale} messages={publicClientMessages(messages)}>
        {children}
      </NextIntlClientProvider>
    </RootDocument>
  )
}
