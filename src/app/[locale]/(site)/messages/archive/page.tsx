import { notFound, redirect } from 'next/navigation'
import { isAppLocale } from '@/i18n/uiLocale'
import { requireViewer } from '@/lib/auth/requireViewer'
import { messagesMetadata, renderMessagesPage } from '@/modules/chats/lib/messagesRoute'

interface Props {
  params:       Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params }: Pick<Props, 'params'>) {
  const { locale } = await params
  return messagesMetadata(locale, 'archive')
}

export default async function MessagesArchivePage({ params, searchParams }: Props) {
  const { locale } = await params
  if (!isAppLocale(locale)) notFound()   // the redirect below is built from it

  // Before any read (Task 1235): a guest is sent to sign-in; a failed lookup of the account is neither a guest nor a viewer, so nothing is read.
  const viewer = await requireViewer()
  if (!viewer.ok && viewer.reason === 'unauthenticated') redirect(`/${locale}/auth/login?next=${encodeURIComponent(`/${locale}/messages/archive`)}&session=lost`)

  return renderMessagesPage({ locale, box: 'archive', viewer, searchParams: await searchParams })
}
