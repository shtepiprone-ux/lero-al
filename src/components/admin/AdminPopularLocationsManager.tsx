'use client'

import { useEffect, useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { Button as MantineButton, FileInput, Input as MantineInput, NumberInput, useMantineTheme } from '@mantine/core'
import { toast } from '@/lib/toast'
import { Plus, MapPin, ImagePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AppImage } from '@/design-system/media/AppImage'
import { MantineCombobox } from '@/design-system/mantine/patterns/MantineCombobox'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineDeleteConfirmModal } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import type { Location } from '@/types/database'
import {
  setLocationFeatured,
  setLocationUnfeatured,
} from '@/modules/locations/actions/popularLocationActions'

interface Props {
  featured: Location[]
  allCities: Location[]
}

// ── Photo upload helper ───────────────────────────────────────────────────────

async function uploadPhoto(locationId: number, file: File): Promise<string | null> {
  const fd = new FormData()
  fd.append('photo', file)
  fd.append('locationId', String(locationId))
  try {
    const res = await fetch('/api/upload-popular-location-photo', { method: 'POST', body: fd })
    const data = await res.json() as { url?: string; error?: string }
    return data.url ?? null
  } catch {
    return null
  }
}

// ── Edit / Add Dialog ─────────────────────────────────────────────────────────

function LocationDialog({
  location,
  allCities,
  onClose,
  onDone,
}: {
  location?: Location
  allCities: Location[]
  onClose: () => void
  onDone: () => void
}) {
  const t = useTranslations('admin.popular_locations')
  const tc = useTranslations('common')
  const [isPending, startTransition] = useTransition()
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const theme = useMantineTheme()

  const isEdit = !!location
  const unfeaturedCities = allCities.filter(c => !c.is_featured || c.id === location?.id)

  const [selectedId, setSelectedId] = useState<string>(location ? String(location.id) : '')
  const [displayOrder, setDisplayOrder] = useState(location?.display_order ?? 1)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)

  // the preview's address is released when another photo replaces it and when the dialog closes (Task 1269)
  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview) }, [photoPreview])

  const cityOptions = (isEdit ? allCities : unfeaturedCities).map(c => ({
    value: String(c.id),
    label: c.name_al + (c.name_en ? ` / ${c.name_en}` : ''),
  }))

  function handlePhotoSelect(file: File) {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp']
    if (!validTypes.includes(file.type)) { toast.error(t('photo_invalid_type')); return }
    if (file.size > 5 * 1024 * 1024) { toast.error(t('photo_too_large')); return }
    setPhotoFile(file)
    setPhotoPreview(URL.createObjectURL(file))
  }

  function handleSave() {
    const locId = Number(selectedId)
    if (!locId) { toast.error(t('pick_location_required')); return }

    startTransition(async () => {
      const result = await setLocationFeatured(locId, displayOrder)
      if (result.error) { toast.error(t('error_save_failed')); return }

      if (photoFile) {
        setUploading(true)
        const url = await uploadPhoto(locId, photoFile)
        setUploading(false)
        if (!url) toast.error(t('photo_upload_failed'))
      }

      toast.success(t('saved'))
      onDone()
    })
  }

  function handleRemove() {
    const locId = Number(selectedId)
    startTransition(async () => {
      const result = await setLocationUnfeatured(locId)
      if (result.error) { toast.error(t('error_remove_failed')); return }
      toast.success(t('removed'))
      onDone()
    })
  }

  if (showDeleteConfirm) {
    return (
      <MantineDeleteConfirmModal
        opened
        onClose={() => setShowDeleteConfirm(false)}
        title={t('remove_confirm_title')}
        message={t('remove_confirm_body')}
        confirmLabel={t('confirm_remove')}
        cancelLabel={tc('cancel')}
        onConfirm={handleRemove}
        loading={isPending}
      />
    )
  }

  const shownPhoto = photoPreview ?? location?.image_url

  return (
    <MantineModal
      structured
      opened
      onClose={onClose}
      title={isEdit ? t('edit_dialog_title') : t('add_dialog_title')}
      footer={
        <MantineDialogFooter
          secondary={
            isEdit
              ? <MantineButton type="button" variant="default" c="red.7" disabled={isPending} onClick={() => setShowDeleteConfirm(true)}>{t('remove')}</MantineButton>
              : <MantineButton type="button" variant="default" disabled={isPending || uploading} onClick={onClose}>{tc('cancel')}</MantineButton>
          }
          primary={<MantineButton type="button" loading={isPending || uploading} onClick={handleSave}>{tc('save')}</MantineButton>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <MantineInput.Wrapper label={t('pick_location')}>
            <MantineCombobox
              options={cityOptions}
              value={selectedId}
              onChange={setSelectedId}
              placeholder={t('pick_location')}
              noResultsLabel={tc('no_results')}
              triggerAriaLabel={t('pick_location')}
              sheetTitle={t('pick_location')}
              triggerWidth="100%"
              disabled={isEdit}
            />
          </MantineInput.Wrapper>
          <NumberInput label={t('display_order')} min={1} value={displayOrder} onChange={v => setDisplayOrder(Number(v))} />
        </MantineDialogSection>
        <MantineDialogSection>
          {shownPhoto && (
            <AppImage
              variant="listing-thumb"
              src={shownPhoto}
              alt=""
              className="h-16 w-24 rounded-lg overflow-hidden shrink-0 object-cover"
            />
          )}
          {/* A field, not a button: a dialog's buttons stand only in its footer (check:dialog-canonical) */}
          <FileInput
            label={t('photo')}
            placeholder={t('upload_photo')}
            leftSection={<ImagePlus size={theme.other.iconSize.compact} />}
            accept="image/jpeg,image/png,image/webp"
            value={photoFile}
            onChange={file => { if (file) handlePhotoSelect(file) }}
          />
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}

// ── Main manager ──────────────────────────────────────────────────────────────

export function AdminPopularLocationsManager({ featured, allCities }: Props) {
  const t = useTranslations('admin.popular_locations')
  const rows = featured
  const [addOpen, setAddOpen] = useState(false)
  const [editLocation, setEditLocation] = useState<Location | null>(null)

  function handleDone() {
    setAddOpen(false)
    setEditLocation(null)
    // Page will revalidate; reload to pick up new data
    window.location.reload()
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header action */}
      <div className="flex justify-end">
        <Button onClick={() => setAddOpen(true)} className="gap-1.5">
          <Plus className="h-4 w-4" />
          {t('add')}
        </Button>
      </div>

      {/* List */}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-8">{t('no_locations')}</p>
      ) : (
        <div className="bg-card rounded-2xl border shadow-sm overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b bg-muted/40">
                <th className="text-left text-xs font-medium text-muted-foreground px-4 py-3">{t('col_name')}</th>
                <th className="text-left text-xs font-medium text-muted-foreground px-4 py-3 hidden sm:table-cell">{t('col_order')}</th>
                <th className="text-left text-xs font-medium text-muted-foreground px-4 py-3 hidden md:table-cell">{t('col_photo')}</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .slice()
                .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
                .map(loc => (
                  <tr
                    key={loc.id}
                    className="border-b last:border-0 hover:bg-muted/30 transition-colors"
                  >
                    {/* Clickable primary text → edit Dialog (§11 canonical) */}
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="flex items-center gap-2 text-sm font-medium hover:text-primary transition-colors text-left"
                        onClick={() => setEditLocation(loc)}
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span>{loc.name_al}</span>
                        {loc.name_en && (
                          <span className="text-muted-foreground font-normal hidden sm:inline">
                            / {loc.name_en}
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground hidden sm:table-cell">
                      #{loc.display_order}
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell">
                      {loc.image_url ? (
                        <AppImage
                          variant="listing-thumb"
                          src={loc.image_url}
                          alt={loc.name_al}
                          className="h-10 w-16 rounded-md overflow-hidden object-cover"
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Dialogs */}
      {addOpen && (
        <LocationDialog
          allCities={allCities}
          onClose={() => setAddOpen(false)}
          onDone={handleDone}
        />
      )}
      {editLocation && (
        <LocationDialog
          location={editLocation}
          allCities={allCities}
          onClose={() => setEditLocation(null)}
          onDone={handleDone}
        />
      )}
    </div>
  )
}
