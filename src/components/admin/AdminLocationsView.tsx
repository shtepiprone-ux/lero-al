'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Star } from 'lucide-react'
import { ActionIcon, Button, Flex, ScrollArea, Stack, Tabs, Text, UnstyledButton, useMantineTheme } from '@mantine/core'
import { MantineDeleteConfirmModal } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { AdminTable, type AdminTableColumn } from '@/components/admin/AdminTable'
import type { Location } from '@/components/admin/AdminLocationsManager'

/** The type filter of the list: `''` is every type. */
const TYPE_FILTERS = ['', 'region', 'city', 'village', 'district'] as const
/** A tab needs a non-empty value; `''` (every type) is this tab. */
const ALL_TAB = 'all'

export interface AdminLocationsViewProps {
  locations: Location[]
  /** The type filter of the page (`?type=`), `''` for every type. */
  activeType: string
  /** Opens the list of one type (`''` for every type). */
  onTypeChange: (type: string) => void
  onAdd: () => void
  onEdit: (location: Location) => void
  onToggleFeatured: (location: Location) => void
  /** The city whose featured mark is being saved. */
  togglingId: number | null
  /** The location being deleted. */
  deletingId: number | null
  deleteTarget: Location | null
  onCancelDelete: () => void
  onConfirmDelete: () => void
  /** Slot for the create/edit dialog (rendered by the container). */
  formSlot?: ReactNode
}

/**
 * Presentational View of `/admin/locations` (Task 1152, Container/Presentational split of `AdminLocationsManager`, as `AdminCurrenciesView`): the type tabs (one
 * horizontal row that scrolls sideways), the add button, the list on the shared `AdminTable` adapter (canonical `MantineDataTableToCards`) and the delete
 * confirmation in `MantineDeleteConfirmModal`. The name is the edit button; a city row has the featured star. No server action, no `toast`.
 */
export function AdminLocationsView({
  locations,
  activeType,
  onTypeChange,
  onAdd,
  onEdit,
  onToggleFeatured,
  togglingId,
  deletingId,
  deleteTarget,
  onCancelDelete,
  onConfirmDelete,
  formSlot,
}: AdminLocationsViewProps) {
  const t = useTranslations('admin.locations')
  const tc = useTranslations('common')
  const theme = useMantineTheme()

  const typeLabels: Record<string, string> = {
    region: t('type_region'),
    city: t('type_city'),
    village: t('type_village'),
    district: t('type_district'),
  }

  function nameButton(l: Location) {
    const deleting = deletingId === l.id
    return (
      <UnstyledButton type="button" onClick={() => onEdit(l)} disabled={deleting}>
        <Text component="span" size="sm" fw={500} c={deleting ? 'dimmed' : undefined}>{l.name_al}</Text>
      </UnstyledButton>
    )
  }

  function typeBadge(l: Location) {
    return <MantineBadge variant="tone" tone="neutral">{typeLabels[l.type] ?? l.type}</MantineBadge>
  }

  function featuredStar(l: Location) {
    if (l.type !== 'city') return null
    return (
      <ActionIcon
        variant={l.is_featured ? 'light' : 'default'}
        color="yellow"
        size="md"
        loading={togglingId === l.id}
        aria-label={t('featured_toggle_title')}
        title={t('featured_toggle_title')}
        onClick={() => onToggleFeatured(l)}
      >
        <Star size={theme.other.iconSize.compact} fill={l.is_featured ? 'currentColor' : 'none'} aria-hidden="true" />
      </ActionIcon>
    )
  }

  const columns: AdminTableColumn<Location>[] = [
    { key: 'id', header: 'ID', cell: l => <Text size="xs" c="dimmed">{l.id}</Text> },
    { key: 'name_al', header: t('name_al_label'), wrap: true, cell: nameButton },
    { key: 'name_en', header: t('name_en_label'), visibility: 'md', wrap: true, cell: l => <Text size="sm" c="dimmed">{l.name_en ?? '—'}</Text> },
    { key: 'type', header: t('type_label'), cell: typeBadge },
    { key: 'featured', header: t('featured_col'), visibility: 'sm', cell: featuredStar },
  ]

  return (
    <Stack gap="md" data-testid="admin-locations-manager">
      <Flex direction={{ base: 'column', sm: 'row' }} justify="space-between" align={{ base: 'stretch', sm: 'center' }} gap="sm">
        <Tabs value={activeType || ALL_TAB} onChange={value => { if (value) onTypeChange(value === ALL_TAB ? '' : value) }}>
          <ScrollArea type="auto" scrollbars="x" scrollbarSize={0}>
            <Tabs.List>
              {TYPE_FILTERS.map(key => (
                <Tabs.Tab key={key || ALL_TAB} value={key || ALL_TAB}>
                  {key ? typeLabels[key] : t('filter_all')}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </ScrollArea>
        </Tabs>
        <Button w={{ base: '100%', sm: 'auto' }} leftSection={<Plus size={theme.other.iconSize.compact} />} onClick={onAdd}>
          {t('add_btn')}
        </Button>
      </Flex>

      <AdminTable
        rows={locations}
        columns={columns}
        rowKey={l => String(l.id)}
        emptyState={t('nothing_found')}
        cardRow={l => ({
          title: nameButton(l),
          badges: typeBadge(l),
          fields: [{ label: t('name_en_label'), value: l.name_en ?? '—' }],
          trailing: featuredStar(l),
        })}
      />

      <MantineDeleteConfirmModal
        opened={deleteTarget !== null}
        onClose={onCancelDelete}
        title={t('delete_confirm')}
        message={deleteTarget?.name_al ?? null}
        confirmLabel={tc('delete')}
        cancelLabel={tc('cancel')}
        loading={deletingId !== null}
        onConfirm={onConfirmDelete}
      />

      {formSlot}
    </Stack>
  )
}
