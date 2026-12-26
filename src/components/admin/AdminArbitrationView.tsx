'use client'

import { useId, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Button, Flex, Group, Input, ScrollArea, Stack, Tabs, Text, TextInput, useMantineTheme } from '@mantine/core'
import { Search } from 'lucide-react'
import { AdminTable, type AdminTableColumn } from '@/components/admin/AdminTable'
import type { ArbitrationRow } from '@/components/admin/AdminArbitrationManager'
import { RelativeTime } from '@/components/shared/RelativeTime'
import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'

export const ARBITRATION_FILTERS: readonly ArbitrationStatusValue[] = ['open', 'in_review', 'done']

export interface AdminArbitrationViewProps {
  /** Rows of the active tab (already filtered by the container). */
  rows: ArbitrationRow[]
  filter: ArbitrationStatusValue
  /** Rows per tab, over every loaded arbitration; a tab with 0 shows no count. */
  counts: Record<ArbitrationStatusValue, number>
  onFilterChange: (filter: ArbitrationStatusValue) => void
  onSelect: (row: ArbitrationRow) => void
  searchValue: string
  onSearchChange: (value: string) => void
  onSearch: () => void
  /** the chat of the ID is being read */
  searching: boolean
  /** the ID found no chat: said under the field, the typed text stays */
  notFound: boolean
  /** The server's `now` (ISO): relative times are measured against it. */
  now?: string
}

/**
 * Presentational View of the `/admin/arbitration` list (Task 1238): status tabs with counts, then a field that finds a chat by its ID, then the shared `AdminTable` (table from 768px,
 * record cards below). `useTranslations` only: no state, no server action. The chat itself is the separate `ArbitrationDetailDialogView`.
 */
export function AdminArbitrationView({ rows, filter, counts, onFilterChange, onSelect, searchValue, onSearchChange, onSearch, searching, notFound, now }: AdminArbitrationViewProps) {
  const t = useTranslations('admin.arbitration')
  const tStatus = useTranslations('chats')
  const theme = useMantineTheme()
  const searchId = useId()

  const statusBadge = (row: ArbitrationRow) => (
    <MantineBadge variant="status" entity="arbitration" value={row.status}>{tStatus(`arbitration_status_${row.status}`)}</MantineBadge>
  )
  const people = (row: ArbitrationRow) => (
    <Stack gap="micro">
      <Text size="xs" c="dimmed">{t('visitor')}: {row.visitorName ?? t('deleted_account')}</Text>
      <Text size="xs" c="dimmed">{t('owner')}: {row.ownerName ?? t('deleted_account')}</Text>
    </Stack>
  )
  const time = (row: ArbitrationRow) => <Text size="xs" c="dimmed" component="div"><RelativeTime date={row.createdAt} baseDate={now} /></Text>

  const columns: AdminTableColumn<ArbitrationRow>[] = [
    {
      key: 'listing',
      header: t('col_listing'),
      width: theme.other.layout.tableTitleColumnWidth,
      wrap: true,
      cell: (row) => (
        <Stack gap="sm" align="flex-start">
          <Text size="sm" fw={500} c="gray.7">{row.listingTitle}</Text>
          {statusBadge(row)}
        </Stack>
      ),
    },
    { key: 'people', header: t('col_people'), wrap: true, cell: people },
    { key: 'date', header: t('col_date'), cell: time },
  ]

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSearch()
  }

  return (
    <Stack gap="md" data-testid="admin-arbitration-manager">
      <Tabs value={filter} onChange={(value) => { if (value) onFilterChange(value as ArbitrationStatusValue) }}>
        <ScrollArea type="auto" scrollbars="x" scrollbarSize={0}>
          <Tabs.List>
            {ARBITRATION_FILTERS.map((status) => (
              <Tabs.Tab
                key={status}
                value={status}
                rightSection={counts[status] > 0 ? <MantineBadge variant="count" emphasis={filter === status ? 'brand' : 'neutral'}>{counts[status]}</MantineBadge> : null}
              >
                {t(`filter_${status}`)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </ScrollArea>
      </Tabs>

      <form onSubmit={submit} noValidate>
        {/* the label stands above the row: the row is aligned to its top, so the button stays level with the field when the refusal appears under it */}
        <Input.Label htmlFor={searchId}>{t('search_label')}</Input.Label>
        <Flex direction={{ base: 'column', sm: 'row' }} align={{ base: 'stretch', sm: 'flex-start' }} gap="sm">
          <TextInput
            id={searchId}
            flex={{ sm: 1 }}
            value={searchValue}
            onChange={(event) => onSearchChange(event.currentTarget.value)}
            leftSection={<Search size={theme.other.iconSize.compact} />}
            error={notFound ? t('not_found') : undefined}
            errorProps={{ role: 'alert' }}
            styles={{ input: { minHeight: theme.other.touchTarget } }}
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" variant="default" mih={theme.other.touchTarget} loading={searching}>{t('search_submit')}</Button>
        </Flex>
      </form>

      <AdminTable<ArbitrationRow>
        rows={rows}
        columns={columns}
        rowKey={(row) => row.id}
        onRowClick={onSelect}
        cardRow={(row) => ({
          title: <Text size="sm" fw={500} c="gray.7" component="div">{row.listingTitle}</Text>,
          badges: (
            <Group gap="xs" wrap="wrap">
              {statusBadge(row)}
              <Text size="xs" c="dimmed" component="span"><RelativeTime date={row.createdAt} baseDate={now} /></Text>
            </Group>
          ),
          meta: people(row),
        })}
        emptyState={<Text size="sm" c="dimmed" ta="center">{t('empty')}</Text>}
      />
    </Stack>
  )
}
