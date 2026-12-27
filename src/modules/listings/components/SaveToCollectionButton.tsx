'use client'

import { useRef, useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { FolderOpen, Folder } from 'lucide-react'
import { toast } from '@/lib/toast'
import { Button as MantineButton, Checkbox, Loader, Stack, Text, TextInput, Flex, useMantineTheme } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { useResponsiveDropdown } from '@/design-system/mantine/patterns/responsiveBottomSheet'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import {
  getCollectionsWithMembership,
  createCollection,
  addToCollection,
  removeFromCollection,
} from '@/modules/listings/actions/collectionActions'
import { useAuth } from '@/modules/auth/context/AuthContext'
import type { CollectionWithCount } from '@/types/database'

interface Props {
  listingId: string
}

export function SaveToCollectionButton({ listingId }: Props) {
  const t = useTranslations('collections')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [collections, setCollections] = useState<CollectionWithCount[]>([])
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set())
  const [isPending, startTransition] = useTransition()
  const [newName, setNewName] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  // Focus stays in the dialog while a request is in flight (WCAG 2.4.3): the Create button turns `disabled` when it starts, and a disabled
  // focused control drops the focus to `body`. Below 640px focus moves to Close, which stays enabled (Task 923, R33, owner D6). From 640px
  // the header's X closes the dialog and the footer has no Close (owner, 2026-12-25), so the name field keeps the focus, read-only.
  const { isMobile } = useResponsiveDropdown()
  const closeRef = useRef<HTMLButtonElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  if (!user) return null

  async function handleOpen() {
    setOpen(true)
    setLoading(true)
    const result = await getCollectionsWithMembership(listingId)
    setCollections(result.collections)
    setMemberIds(new Set(result.memberIds))
    setLoading(false)
  }

  function handleTriggerClick(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    handleOpen()
  }

  function toggleCollection(col: CollectionWithCount) {
    if (isPending) return // a request in flight ignores a second toggle; the checkbox stays focusable (no native `disabled`)
    const isMember = memberIds.has(col.id)
    startTransition(async () => {
      const result = isMember
        ? await removeFromCollection(col.id, listingId)
        : await addToCollection(col.id, listingId)

      if ('error' in result) {
        toast.error(t('error_generic'))
        return
      }

      setMemberIds(prev => {
        const next = new Set(prev)
        if (isMember) next.delete(col.id)
        else next.add(col.id)
        return next
      })
      toast.success(isMember ? t('removed') : t('added'))
    })
  }

  async function handleCreate() {
    const trimmed = newName.trim()
    if (!trimmed || isCreating) return
    setIsCreating(true)
    const focusTarget = closeRef.current ?? nameRef.current
    focusTarget?.focus()
    const result = await createCollection(trimmed)
    if ('error' in result) {
      toast.error(t('error_generic'))
      setIsCreating(false)
      return
    }
    // Add the listing to the newly created collection in one flow
    const addResult = await addToCollection(result.collection.id, listingId)
    if ('error' in addResult) {
      // Collection created but listing not added — show collection with item_count: 0
      setCollections(prev => [{ ...result.collection, item_count: 0 }, ...prev])
      setNewName('')
      setIsCreating(false)
      toast.warning(t('error_add_after_create'))
      return
    }
    setCollections(prev => [{ ...result.collection, item_count: 1 }, ...prev])
    setMemberIds(prev => new Set([...prev, result.collection.id]))
    setNewName('')
    setIsCreating(false)
    toast.success(t('created'))
  }

  // Task 886 R35 (owner O83-1): one shape only — the canonical Mantine secondary CTA, the same shape
  // as the sibling contact-card buttons (`variant="default" fullWidth leftSection`), with the theme's own
  // size/radius/border. Save-to-collection lives only on the listing-detail page, never on cards.
  return (
    <>
      <MantineButton
        type="button"
        onClick={handleTriggerClick}
        aria-label={t('save_to')}
        variant="default"
        fullWidth
        leftSection={<FolderOpen size={theme.other.iconSize.standard} />}
      >
        {t('save_to')}
      </MantineButton>

      <MantineModal
        structured
        opened={open}
        onClose={() => setOpen(false)}
        title={t('save_to')}
        footer={
          <MantineDialogFooter
            secondary={isMobile ? <MantineButton ref={closeRef} type="button" variant="default" onClick={() => setOpen(false)}>{tc('close')}</MantineButton> : null}
            primary={
              <MantineButton
                type="button"
                onClick={handleCreate}
                disabled={!newName.trim() || isCreating}
                loading={isCreating}
              >
                {t('create')}
              </MantineButton>
            }
          />
        }
      >
        <div onClick={e => e.stopPropagation()}>
          <MantineDialogSections>
            <MantineDialogSection>
              {loading ? (
                <Flex justify="center" align="center" py="xl">
                  <Loader color="gray" size="sm" />
                </Flex>
              ) : collections.length === 0 ? (
                <Stack align="center" gap="xs" pt="sm" pb="xs">
                  <Folder size={theme.other.iconSize.feature} color="var(--mantine-color-gray-6)" />
                  <Text size="sm" c="dimmed">{t('no_collections')}</Text>
                </Stack>
              ) : (
                <Stack gap="xs">
                  {collections.map(col => {
                    const isMember = memberIds.has(col.id)
                    return (
                      <Checkbox
                        key={col.id}
                        checked={isMember}
                        onChange={() => toggleCollection(col)}
                        aria-busy={isPending || undefined}
                        label={
                          <Stack gap={0}>
                            <Text size="sm" fw={500} truncate>{col.name}</Text>
                            <Text size="xs" c="dimmed">{t('item_count', { count: col.item_count })}</Text>
                          </Stack>
                        }
                      />
                    )
                  })}
                </Stack>
              )}
            </MantineDialogSection>
            {/* Inline create-and-add: the name field here, the Create action in the footer */}
            {!loading && (
              <MantineDialogSection>
                <TextInput
                  ref={nameRef}
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder={t('name_placeholder')}
                  maxLength={100}
                  onKeyDown={e => { if (e.key === 'Enter') handleCreate() }}
                  disabled={isCreating && isMobile}
                  readOnly={isCreating && !isMobile}
                />
              </MantineDialogSection>
            )}
          </MantineDialogSections>
        </div>
      </MantineModal>
    </>
  )
}
