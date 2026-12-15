'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from '@/lib/toast'
import { Trash2 } from 'lucide-react'
import { Button, useMantineTheme } from '@mantine/core'
import { MantineDeleteConfirmModal } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import { clearRecentlyViewed } from '../actions/recentlyViewedActions'

/**
 * The clear-history action of the recently viewed block (Task 795): a quiet gray text trigger and the canonical delete confirmation (`MantineDeleteConfirmModal`, §23.7), whose red
 * primary shows its loader while the history is cleared.
 */
export function ClearRecentlyViewedButton() {
  const t = useTranslations('listing')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [clearing, setClearing] = useState(false)

  async function handleConfirm() {
    setClearing(true)
    try {
      await clearRecentlyViewed()
      setOpen(false)
      toast.success(t('recently_viewed_cleared'))
      router.refresh()
    } catch {
      toast.error(t('recently_viewed_clear_error'))
    } finally {
      setClearing(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="subtle"
        color="gray"
        size="sm"
        mih={theme.other.touchTarget}
        leftSection={<Trash2 size={theme.other.iconSize.standard} />}
        onClick={() => setOpen(true)}
      >
        {t('recently_viewed_clear')}
      </Button>

      <MantineDeleteConfirmModal
        opened={open}
        onClose={() => setOpen(false)}
        title={t('recently_viewed_clear_title')}
        message={t('recently_viewed_clear_body')}
        confirmLabel={t('recently_viewed_clear_confirm')}
        cancelLabel={tc('cancel')}
        onConfirm={handleConfirm}
        loading={clearing}
      />
    </>
  )
}
