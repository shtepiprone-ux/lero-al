'use client'

import type { ChangeEvent, ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Search, Star } from 'lucide-react'
import { ActionIcon, Anchor, Button, Flex, Group, ScrollArea, Stack, Tabs, Text, TextInput, UnstyledButton, useMantineTheme } from '@mantine/core'
import { MantineDeleteConfirmModal } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { MantinePagination } from '@/design-system/mantine/patterns/MantinePagination'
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
  /** Search field state from `useAdminSearchQuery` (controlled, debounced URL write in the container), as `AdminListingsView`. */
  search: { value: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void }
  /** The page shown (from 1) and the number of pages: the page reads 200 locations a page (owner O1152-16). */
  page: number
  totalPages: number
  onPageChange: (page: number) => void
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
 * horizontal row that scrolls sideways), the search and the add button (the row of `AdminCurrenciesView`), the list on the shared `AdminTable` adapter
 * (canonical `MantineDataTableToCards`), its pages (`MantinePagination`, as `AdminListingsView`) and the delete confirmation in `MantineDeleteConfirmModal`.
 * The name is the edit button and looks it (the theme's link colour, underlined on hover; owner O1152-15 d); a city row has the featured star, a 44px target in
 * the card (O1152-14). An empty list is the canonical empty state with the Add action (O1152-15 c). No server action, no `toast`.
 */
export function AdminLocationsView({
  locations,
  activeType,
  onTypeChange,
  search,
  page,
  totalPages,
  onPageChange,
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

  // The name opens the edit dialog, so it looks interactive: the theme's link colour, underlined on hover, as the code of `AdminCurrenciesView` (owner
  // O1152-15 d); 600, the strongest text of its card (Review 1 F7, as `AdminCurrenciesView`'s card title). While its row is deleted it is dimmed and
  // disabled (O1152-9).
  function nameButton(l: Location) {
    const deleting = deletingId === l.id
    return (
      <UnstyledButton type="button" onClick={() => onEdit(l)} disabled={deleting}>
        <Anchor component="span" size="sm" fw={600} underline="hover" c={deleting ? 'dimmed' : undefined}>{l.name_al}</Anchor>
      </UnstyledButton>
    )
  }

  function typeBadge(l: Location) {
    return <MantineBadge variant="tone" tone="neutral">{typeLabels[l.type] ?? l.type}</MantineBadge>
  }

  // The table keeps the compact star of its row; in the card it is the card's action, a 44px target (`xl`, the card's actions slot; O1152-14, WCAG 2.5.8).
  function featuredStar(l: Location, inCard = false) {
    if (l.type !== 'city') return null
    return (
      <ActionIcon
        variant={l.is_featured ? 'light' : 'default'}
        color="yellow"
        size={inCard ? 'xl' : 'md'}
        loading={togglingId === l.id}
        aria-label={t('featured_toggle_title')}
        title={t('featured_toggle_title')}
        onClick={() => onToggleFeatured(l)}
      >
        <Star size={inCard ? theme.other.iconSize.standard : theme.other.iconSize.compact} fill={l.is_featured ? 'currentColor' : 'none'} aria-hidden="true" />
      </ActionIcon>
    )
  }

  const addButton = (
    <Button w={{ base: '100%', sm: 'auto' }} leftSection={<Plus size={theme.other.iconSize.compact} />} onClick={onAdd}>
      {t('add_btn')}
    </Button>
  )

  const columns: AdminTableColumn<Location>[] = [
    { key: 'id', header: 'ID', cell: l => <Text size="xs" c="dimmed">{l.id}</Text> },
    { key: 'name_al', header: t('name_al_label'), wrap: true, cell: nameButton },
    { key: 'name_en', header: t('name_en_label'), visibility: 'md', wrap: true, cell: l => <Text size="sm" c="dimmed">{l.name_en ?? '—'}</Text> },
    { key: 'type', header: t('type_label'), cell: typeBadge },
    { key: 'featured', header: t('featured_col'), visibility: 'sm', cell: l => featuredStar(l) },
  ]

  return (
    <Stack gap="md" data-testid="admin-locations-manager">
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

      <Flex direction={{ base: 'column', sm: 'row' }} gap="sm">
        <TextInput
          flex={1}
          value={search.value}
          onChange={search.onChange}
          placeholder={t('search_placeholder')}
          aria-label={t('search_placeholder')}
          leftSection={<Search size={theme.other.iconSize.compact} />}
        />
        {addButton}
      </Flex>

      {locations.length === 0 ? (
        <MantineEmptyLoadingErrorState state="empty" title={t('nothing_found')} description={t('empty_description')} action={addButton} />
      ) : (
        <AdminTable
          rows={locations}
          columns={columns}
          rowKey={l => String(l.id)}
          emptyState={t('nothing_found')}
          cardRow={l => ({
            title: nameButton(l),
            badges: typeBadge(l),
            fields: [{ label: t('name_en_label'), value: l.name_en ?? '—' }],
            trailing: featuredStar(l, true),
          })}
        />
      )}

      {totalPages > 1 && (
        <Group justify="center">
          <MantinePagination total={totalPages} value={page} onChange={onPageChange} previousLabel={t('prev_page')} nextLabel={t('next_page')} />
        </Group>
      )}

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
