import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { Box } from '@mantine/core'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantinePageHeaderWithActions } from '@/design-system/mantine/patterns/MantinePageHeaderWithActions'
import type { requireViewer } from '@/lib/auth/requireViewer'
import { MessagesPageClient } from '../components/MessagesPageClient'
import { messagesHref } from './messagesHref'
import { loadMessagesPage } from './messagesPage'

type SearchParams = Record<string, string | string[] | undefined>
type Viewer = Awaited<ReturnType<typeof requireViewer>>

/** the title of the tab: `Messages | Lero.al` or `Archive | Lero.al` */
export async function messagesMetadata(locale: string, box: 'active' | 'archive') {
  const t = await getTranslations({ locale, namespace: 'chats' })
  return { title: `${t(box === 'archive' ? 'archive_title' : 'title')} | Lero.al` }
}

/**
 * What both messages pages show once the page has checked the language and sent a guest to sign-in (Task 1235). A viewer whose account lookup failed is neither a guest nor a person:
 * the error state, and nothing is read. Otherwise the loader reads the box with the viewer's own session and its answer goes to the client component as it is; a page past the last
 * one (a stale or edited link) goes back to the first page of the box, keeping the search.
 */
export async function renderMessagesPage(input: { locale: string; box: 'active' | 'archive'; viewer: Viewer; searchParams: SearchParams }) {
  const { locale, box, viewer, searchParams } = input
  const t = await getTranslations({ locale, namespace: 'chats' })
  const frame = (content: React.ReactNode) => <Box className="container-wide" py="xl">{content}</Box>

  if (!viewer.ok) {
    return frame(<><MantinePageHeaderWithActions title={t(box === 'archive' ? 'archive_title' : 'title')} /><MantineEmptyLoadingErrorState state="error" description={t('page_error')} /></>)
  }

  const data = await loadMessagesPage({ box, chat: searchParams.chat, q: searchParams.q, page: searchParams.page, viewerId: viewer.userId })
  if (!data.failed && data.chats.length === 0 && data.page > 1) redirect(messagesHref(locale, box, { q: data.search }))

  return frame(<MessagesPageClient box={box} locale={locale} viewerId={viewer.userId} data={data} />)
}
