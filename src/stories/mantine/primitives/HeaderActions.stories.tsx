import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Stack, Text } from '@mantine/core'
import { storyT } from '../../_storyI18n'
import { HeaderActions } from '@/components/layout/HeaderActions'
import { MantineStoryShell } from '../_MantineStoryShell'
import { ChatHeaderButtonView } from '@/modules/chats/components/ChatHeaderButtonView'
import { NotificationBellView } from '@/modules/notifications/components/NotificationBellView'
import { notificationRows } from '../../fixtures/notifications.fixture'

/**
 * Title under `Mantine/Primitives/` (Task 575 correction, owner 2026-07-11): the rendered-assert
 * harness (`scripts/check-stories-rendered.mjs`) only gives PERMANENT, standing enforcement under
 * `--mantine-only` to stories whose title matches this exact prefix — same rationale as
 * `FiltersPanelShell`/`PhoneField`. `HeaderActions` is app-shell layout, not a design-system
 * primitive, but this title is a display-grouping choice for gate enforcement, not a taxonomy claim.
 *
 * `HeaderActions` is NOT in the harness's `MANTINE_OVERLAY_PRIMITIVES` open-trigger set, so it
 * renders inline with no auto-click needed — both fixture states are always visible for capture.
 *
 * Task 878: `notificationSlot` now renders the real, presentational `NotificationBellView` fed from
 * the shared `notifications.fixture.ts` rows, replacing the previous hand-made `ActionIcon` stand-in
 * — same fix and rationale as `HeaderView.stories.tsx`.
 */
const meta: Meta = {
  title: 'Mantine/Primitives/HeaderActions',
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    const t = (key: string) => storyT(locale, `storybook.mantine.${key}`)
    const rows = notificationRows(locale)
    const realBell = (
      <NotificationBellView
        notifications={rows}
        unreadCount={rows.filter(row => !row.is_read).length}
        onRead={() => {}}
      />
    )

    return (
      <MantineStoryShell>
        <Stack gap="xl">
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              {t('header_actions_guest_caption')}
            </Text>
            <HeaderActions
              isAuthenticated={false}
              favoritesHref={`/${locale}/favorites`}
              onOpenAuth={() => {}}
            />
          </Stack>

          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              {t('header_actions_authed_caption')}
            </Text>
            <HeaderActions
              isAuthenticated
              favoritesHref={`/${locale}/favorites`}
              onOpenAuth={() => {}}
              chatSlot={<ChatHeaderButtonView count={3} href={`/${locale}/messages`} />}
              notificationSlot={realBell}
            />
          </Stack>
        </Stack>
      </MantineStoryShell>
    )
  },
}
