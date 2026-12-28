'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useStateFromProp } from '@/hooks/useStateFromProp'
import { useTranslations, useLocale, useFormatter } from 'next-intl'
import { Search, Trash2, EllipsisVertical, Mail } from 'lucide-react'
import { ActionIcon, Anchor, Box, Button as MantineButton, Card, Group, SimpleGrid, Stack, Text, VisuallyHidden, useMantineTheme } from '@mantine/core'
import { toast } from '@/lib/toast'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { MantineDropdownMenu, type DropdownMenuItemDef } from '@/design-system/mantine/patterns/MantineDropdownMenu'
import { MantineDeleteConfirmModal } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import type { SavedSearch } from '@/types/database'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import {
  deleteSavedSearch,
  updateSavedSearchNotify,
  updateSavedSearchFrequency,
  updateLastViewed,
  deleteAllSavedSearches,
} from '@/modules/cabinet/actions'
import { canonicalToSearchParams, type CanonicalFilters } from '@/modules/listings/lib/savedSearchCanonicalize'
import classes from './SavedSearchesTab.module.css'

type Frequency = 'instant' | 'daily' | 'weekly'

interface Props {
  savedSearches: SavedSearch[]
  /** The cities, villages and regions a search may name: a card shows the place's name, not its number. */
  locations?: readonly { id: number; name_al: string }[]
}

/** How many criteria a card writes out; the rest are counted (owner, 2026-12-28) */
const SHOWN_CRITERIA = 3

/**
 * What the search looks for: the first three of its main criteria, in the order deal, property type, place, price, rooms, area, then
 * "+n" for every other filter it holds. The card keeps its height however many filters are set.
 */
function FilterSummary({ filters, locations }: { filters: Record<string, unknown>; locations: NonNullable<Props['locations']> }) {
  const t = useTranslations('saved_search')
  const tl = useTranslations('listing')
  const tc = useTranslations('common')
  const format = useFormatter()

  const range = (min: unknown, max: unknown) => {
    const from = min ? format.number(Number(min)) : ''
    const to = max ? format.number(Number(max)) : ''
    return from && to ? `${from}–${to}` : from ? `>${from}` : to ? `<${to}` : ''
  }
  // A place that is no longer there has no name to show, so it is counted with the others
  const place = locations.find(location => location.id === Number(filters.locationId))?.name_al
  const rooms = Array.isArray(filters.rooms) ? (filters.rooms as number[]).join(', ') : ''
  const area = range(filters.areaMin, filters.areaMax)

  const shown = [
    filters.listingType ? tl(String(filters.listingType)) : '',
    filters.propertyType ? tl(`property_type_${filters.propertyType}`) : '',
    place ?? '',
    range(filters.priceMin, filters.priceMax),
    rooms && `${tc('rooms_label')}: ${rooms}`,
    area && `${area} m²`,
  ].filter(Boolean).slice(0, SHOWN_CRITERIA)

  // One for each control of the search page the search has set, less those written out
  const others = [
    filters.listingType, filters.propertyType, filters.locationId,
    filters.priceMin || filters.priceMax,
    filters.rooms,
    filters.areaMin || filters.areaMax,
    filters.floorMin || filters.floorMax,
    filters.floorsTotalMin || filters.floorsTotalMax,
    filters.yearBuiltMin || filters.yearBuiltMax,
    filters.condition, filters.heating, filters.wallType, filters.marketType,
    filters.layoutFeatures, filters.offerType, filters.purchaseConditions,
  ].filter(value => Array.isArray(value) ? value.length > 0 : Boolean(value)).length - shown.length

  if (shown.length === 0) {
    return <Text size="sm" c="dimmed">{others > 0 ? t('more_filters', { count: others }) : t('all_listings')}</Text>
  }
  return (
    <Text size="sm" c="dimmed" lineClamp={2}>
      {shown.join(' · ')}
      {others > 0 && (
        <>
          {' ·\u00A0'}
          <Text span inherit fw={600} aria-hidden>+{others}</Text>
          <VisuallyHidden>{t('more_filters', { count: others })}</VisuallyHidden>
        </>
      )}
    </Text>
  )
}

export function SavedSearchesTab({ savedSearches: initial, locations = [] }: Props) {
  const t = useTranslations('saved_search')
  const tc = useTranslations('cabinet')
  const locale = useLocale()
  const theme = useMantineTheme()
  const [items, setItems] = useStateFromProp(initial)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // The search the confirmation asks about; kept while the dialog closes, so its title does not empty
  const [confirming, setConfirming] = useState<{ id: string; name: string; opened: boolean } | null>(null)
  const [showDeleteAll, setShowDeleteAll] = useState(false)
  const [isPendingDeleteAll, startDeleteAll] = useTransition()
  // Deleting the last search takes every actions button away, so the empty state takes the focus (APG, dialog)
  const emptyState = useRef<HTMLDivElement>(null)
  const deletedOne = useRef(false)
  useEffect(() => {
    if (items.length > 0 || !deletedOne.current) return
    deletedOne.current = false
    emptyState.current?.focus()
  }, [items.length])

  function buildUrl(filters: Record<string, unknown>): string {
    const params = canonicalToSearchParams(filters as CanonicalFilters)
    const qs = params.toString()
    return `/${locale}/listings${qs ? `?${qs}` : ''}`
  }

  // The card's link navigates; the visit is recorded (fire-and-forget) and the "new" badge is cleared at once.
  function handleOpen(id: string) {
    updateLastViewed(id).catch(() => {})
    setItems(prev => prev.map(s => s.id === id ? { ...s, new_count: 0 } : s))
  }

  /** The card's actions button: where the focus goes around the confirmation (APG, dialog) */
  const actionsButton = (id: string) => document.querySelector<HTMLElement>(`[data-search-actions="${id}"]`)

  async function handleDelete(id: string) {
    setDeletingId(id)
    const result = await deleteSavedSearch(id)
    if (result.error) {
      toast.error(tc('error_deleting'))
    } else {
      // The card that opened the confirmation goes away, so the focus moves to the next one, or to the one before
      const index = items.findIndex(s => s.id === id)
      const neighbour = items[index + 1] ?? items[index - 1]
      if (neighbour) actionsButton(neighbour.id)?.focus()
      else deletedOne.current = true
      setItems(prev => prev.filter(s => s.id !== id))
    }
    setDeletingId(null)
    setConfirming(prev => prev && { ...prev, opened: false })
  }

  // One choice for the e-mails: off, or how often. Choosing a frequency while they are off turns them on first. The card does not
  // show the choice, so both answers are said: saved, or not saved.
  async function handleEmail(search: SavedSearch, choice: 'off' | Frequency) {
    const enabled = choice !== 'off'
    const switches = enabled !== search.notify_email
    const retimes = choice !== 'off' && choice !== (search.notify_frequency ?? 'daily')
    if (!switches && !retimes) return
    if (switches) {
      const result = await updateSavedSearchNotify(search.id, enabled)
      if (result.error) { toast.error(tc('error_saving')); return }
      setItems(prev => prev.map(s => s.id === search.id ? { ...s, notify_email: enabled } : s))
    }
    if (choice !== 'off' && retimes) {
      const result = await updateSavedSearchFrequency(search.id, choice)
      if (result.error) { toast.error(tc('error_saving')); return }
      setItems(prev => prev.map(s => s.id === search.id ? { ...s, notify_frequency: choice } : s))
    }
    toast.success(t('email_updated'))
  }

  function menuItems(search: SavedSearch): DropdownMenuItemDef[] {
    const current = search.notify_email ? (search.notify_frequency ?? 'daily') : 'off'
    const choices = [
      { value: 'off', label: t('email_off') },
      { value: 'instant', label: t('frequency_instant') },
      { value: 'daily', label: t('frequency_daily') },
      { value: 'weekly', label: t('frequency_weekly') },
    ] as const
    return [
      ...choices.map(({ value, label }, index) => ({
        label,
        heading: index === 0 ? tc('notify_on_email') : undefined,
        active: value === current,
        onClick: () => { void handleEmail(search, value) },
      })),
      {
        label: t('delete_search'),
        icon: <Trash2 size={theme.other.iconSize.standard} aria-hidden />,
        color: 'red',
        separator: true,
        // The dialog returns the focus to what has it when it opens, and this item goes away with the menu
        onClick: () => {
          actionsButton(search.id)?.focus()
          setConfirming({ id: search.id, name: search.name || tc('unnamed_search'), opened: true })
        },
      },
    ]
  }

  function handleDeleteAll() {
    startDeleteAll(async () => {
      const result = await deleteAllSavedSearches()
      if (result.error) {
        toast.error(tc('error_deleting'))
      } else {
        setItems([])
      }
      setShowDeleteAll(false)
    })
  }

  if (items.length === 0) {
    return (
      <div ref={emptyState} tabIndex={-1} className="saved-searches-tab bg-card rounded-2xl border shadow-sm p-12 flex flex-col items-center gap-4 text-center">
        <div className="h-14 w-14 rounded-2xl bg-primary/10 flex items-center justify-center">
          <Search className="h-6 w-6 text-primary" />
        </div>
        <p className="font-semibold text-base">{t('empty_state')}</p>
      </div>
    )
  }

  return (
    <>
      <Dialog open={showDeleteAll} onOpenChange={(open) => !open && setShowDeleteAll(false)}>
        <DialogContent showCloseButton={false}>
          <p className="font-semibold text-base">{t('delete_all_confirm')}</p>
          <p className="text-sm text-destructive">{t('delete_all_warning')}</p>
          <p className="text-xs text-muted-foreground">{items.length} {tc('searches_tab')}</p>
          <div className="flex flex-col sm:flex-row sm:justify-end gap-3 pt-1">
            <Button variant="outline" size="sm" onClick={() => setShowDeleteAll(false)} disabled={isPendingDeleteAll}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={handleDeleteAll} disabled={isPendingDeleteAll}>
              {isPendingDeleteAll ? '...' : tc('delete')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <MantineDeleteConfirmModal
        opened={confirming?.opened ?? false}
        onClose={() => setConfirming(prev => prev && { ...prev, opened: false })}
        title={t('delete_one_title', { name: confirming?.name ?? '' })}
        message={t('delete_one_warning')}
        confirmLabel={tc('delete')}
        cancelLabel={t('cancel')}
        loading={deletingId !== null}
        onConfirm={() => { if (confirming) void handleDelete(confirming.id) }}
      />

      <Stack gap="sm" className="saved-searches-tab">
        <Group justify="flex-end">
          <MantineButton
            variant="subtle"
            color="gray"
            leftSection={<Trash2 size={theme.other.iconSize.standard} aria-hidden />}
            onClick={() => setShowDeleteAll(true)}
          >
            {t('delete_all')}
          </MantineButton>
        </Group>

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
          {items.map(search => {
            const filters = (search.filters ?? {}) as Record<string, unknown>
            const name = search.name || tc('unnamed_search')

            return (
              // The whole card opens the search; the actions button keeps its own press (owner, 2026-12-28).
              <Card key={search.id} component="article" padding="lg" shadow="sm" h="100%" className={classes.card}>
                {/* The name and the criteria are one group; the foot stands apart from it */}
                <Stack gap="micro" h="100%">
                  <Group wrap="nowrap" gap="xs" align="flex-start">
                    <Box className={classes.icon} c="gray.9" flex="none">
                      <Search size={theme.other.iconSize.standard} aria-hidden />
                    </Box>
                    <Anchor
                      component={Link}
                      href={buildUrl(filters)}
                      onClick={() => handleOpen(search.id)}
                      className={classes.link}
                      c="gray.9"
                      size="md"
                      fw={600}
                      underline="never"
                      flex={1}
                      miw={0}
                      lineClamp={2}
                    >
                      {name}
                    </Anchor>
                    {/* Positioned, and after the link in the source, so it stays above the link's stretched box. The negative margins keep
                        the 44px button from making the name's row taller, and set its dots on the card's right edge. */}
                    <Box pos="relative" flex="none" my="-xs" me="-xs">
                      <MantineDropdownMenu
                        iconOnlyTrigger
                        position="bottom-end"
                        focusCurrent
                        title={name}
                        items={menuItems(search)}
                        trigger={
                          <ActionIcon variant="subtle" color="gray" size={theme.other.touchTarget} aria-label={t('actions_label', { name })} data-search-actions={search.id}>
                            <EllipsisVertical size={theme.other.iconSize.roomy} aria-hidden />
                          </ActionIcon>
                        }
                      />
                    </Box>
                  </Group>

                  <FilterSummary filters={filters} locations={locations} />

                  {/* The foot holds what changes about a search: new listings at the left, its e-mails at the right. A search with neither
                      has none. It sits on the bottom edge of every card of a row. */}
                  {(search.new_count > 0 || search.notify_email) && (
                    <Box mt="auto" pt="md">
                      <Group justify="space-between" wrap="nowrap" gap="sm" mih={theme.other.iconSize.decorative}>
                        {search.new_count > 0 && (
                          // R58: the "N new" counter is the canonical brand count badge (GR-12)
                          <MantineBadge variant="count">{t('new_listings_badge', { count: search.new_count })}</MantineBadge>
                        )}
                        {/* The envelope alone would not say how often; its words do, and a screen reader hears what they are about */}
                        {search.notify_email && (
                          <Group gap="micro" wrap="nowrap" ml="auto" c="dimmed">
                            <Mail size={theme.other.iconSize.compact} aria-hidden />
                            <Text size="xs" c="dimmed">
                              <VisuallyHidden>{tc('notify_on_email')}: </VisuallyHidden>
                              {t(`frequency_${search.notify_frequency ?? 'daily'}`)}
                            </Text>
                          </Group>
                        )}
                      </Group>
                    </Box>
                  )}
                </Stack>
              </Card>
            )
          })}
        </SimpleGrid>
      </Stack>
    </>
  )
}
