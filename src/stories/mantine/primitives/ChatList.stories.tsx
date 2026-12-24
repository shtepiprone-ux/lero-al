import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Stack } from '@mantine/core'
import { ChatList, type ChatListProps } from '@/modules/chats/components/ChatList'
import { CHAT_IDS, CHAT_NOW, chatItems } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1236 — canonical Mantine story for the real production `ChatList`: the chats of one box with their search and pages, as the messages pages and the chat panel of the listing page show
 * them. Fixtures are labelled data (`chats.fixture.ts`), no Supabase; locale and viewport come from the Storybook toolbar. One export per form.
 */
const meta: Meta<typeof ChatList> = {
  title: 'Mantine/Primitives/ChatList',
  component: ChatList,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatList>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

type Form = Partial<ChatListProps>

function formOf(make: (locale: string) => Form): Story {
  return {
    render: (_args, context) => {
      const locale = localeOf(context?.globals)
      return (
        <MantineStoryShell>
          <Stack gap="md">
            <ChatList box="active" chats={chatItems(locale)} total={3} page={1} perPage={30} search="" now={CHAT_NOW} onSearch={() => {}} onPage={() => {}} {...make(locale)} />
          </Stack>
        </MantineStoryShell>
      )
    },
  }
}

/** the chats page: each row is a link, the open one marked */
export const Links: Story = formOf((locale) => ({ hrefOf: (chatId) => `/${locale}/messages?chat=${chatId}`, selectedId: CHAT_IDS[1] }))
/** the chat panel of the listing page: each row is a button */
export const Buttons: Story = formOf(() => ({ onOpen: () => {} }))
/** more chats than one page holds */
export const WithPages: Story = formOf(() => ({ onOpen: () => {}, total: 65 }))
export const Empty: Story = formOf(() => ({ chats: [], total: 0 }))
