import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useLocale, useTranslations } from 'next-intl'
import { Box, NavLink, Stack, Text, Title, useMantineTheme } from '@mantine/core'
import { MantineListDetailPattern } from '@/design-system/mantine/patterns/MantineListDetailPattern'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { MantineStoryFillColumn } from '@/stories/mantine/_MantineStoryShell'
import { longReportRow, notificationRows } from '../../fixtures/notifications.fixture'

// Task 993 — the list-and-reading-pane pattern. GR-3a: CREATE — no Story renders two coordinated panes (searched `src/stories/**` for list-detail, master-detail and
// inbox layouts: `DetailList` is a key-value list, `NavRowList` a link list). GR-3b: fluid, no width or viewport pin. GR-3d: no gutter of its own, so the export wraps in
// `StoryPageGutter`. The rows are the notification fixture (labelled data, frozen dates); the selection is local state, as the page keeps it in the address.
// Locale and viewport come from the Storybook toolbar.
const meta: Meta<typeof MantineListDetailPattern> = {
  title: 'Patterns/Mantine/ListDetailPattern',
  component: MantineListDetailPattern,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A list column and a reading pane. From 640px they stand side by side, each scrolling on its own; below 640px one pane shows at a time: the list, or the chosen item under a Back button that is the first control of the pane.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof MantineListDetailPattern>

function ListDetailDemo({ fill = false }: { fill?: boolean }) {
  const t = useTranslations('notifications')
  const locale = useLocale()
  const theme = useMantineTheme()
  const rows = [longReportRow(locale), ...notificationRows(locale).slice(0, 5)]
  const [selectedId, setSelectedId] = useState<string | null>(fill ? rows[1].id : null)
  const selected = rows.find(row => row.id === selectedId) ?? null
  const layout = (
    <MantineListDetailPattern
      list={
        <Box>
          {rows.map(row => (
            <NavLink key={row.id} label={row.title} description={row.body} active={row.id === selectedId} onClick={() => setSelectedId(row.id)} />
          ))}
        </Box>
      }
      detail={
        selected ? (
          <Stack flex={fill ? '1 0 auto' : undefined} justify={fill ? 'space-between' : undefined}>
            <Title order={5}>{selected.title}</Title>
            <Text>{selected.body}</Text>
          </Stack>
        ) : null
      }
      hasSelection={selected !== null}
      listWidth={theme.other.layout.notificationPanelWidth}
      backLabel={t('page_back')}
      onBack={() => setSelectedId(null)}
      fill={fill}
    />
  )
  return (
    <StoryPageGutter>
      {/* filled, the pattern takes the height of the column it stands in */}
      {fill ? <MantineStoryFillColumn>{layout}</MantineStoryFillColumn> : layout}
    </StoryPageGutter>
  )
}

// Nothing selected, then choose a row: ≥640 the pane fills beside the list; <640 the pane replaces the list and Back returns to it.
export const Default: Story = { render: () => <ListDetailDemo /> }
// `fill`: the pattern takes the height of its column and the pane's content can stand at its bottom (the open chat of the messages page).
export const Fill: Story = { render: () => <ListDetailDemo fill /> }
