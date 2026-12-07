'use client'

import { useState, useTransition, useMemo } from 'react'
import { useStateFromProp } from '@/hooks/useStateFromProp'
import { useTranslations } from 'next-intl'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { toast } from '@/lib/toast'
import { createLocation, updateLocation, deleteLocation, toggleLocationFeatured } from '@/modules/admin/actions'
import { useAdminSearchQuery } from '@/components/admin/useAdminSearchQuery'
import { AdminLocationsView } from '@/components/admin/AdminLocationsView'
import { LocationFormDialogView, toLocationData, toSlug, type LocationFormValues } from '@/components/admin/LocationFormDialogView'

export interface Location {
  id: number; name_al: string; name_en?: string | null; name_uk?: string | null; name_it?: string | null; type: string; slug?: string; parent_id?: number | null;
  image_url?: string | null; is_featured?: boolean; display_order?: number
}

// ── Form dialog (create / edit) ───────────────────────────────────────────────

function LocationFormDialog({
  location, parents, onClose, onDone, onDelete,
}: {
  location?: Location; parents: Location[]; onClose: () => void; onDone: () => void; onDelete?: () => void
}) {
  const t = useTranslations('admin.locations')
  const [values, setValues] = useState<LocationFormValues>({
    nameAl: location?.name_al ?? '',
    nameEn: location?.name_en ?? '',
    nameUk: location?.name_uk ?? '',
    nameIt: location?.name_it ?? '',
    type: location?.type ?? 'city',
    slug: location?.slug ?? '',
    parentId: location?.parent_id ? String(location.parent_id) : '',
    imageUrl: location?.image_url ?? '',
    displayOrder: location?.display_order ?? 99,
  })
  const [saving, setSaving] = useState(false)

  const parentOptions = useMemo(() => {
    const labelMap: Record<string, string> = {
      region: t('type_region'),
      city: t('type_city'),
      village: t('type_village'),
      district: t('type_district'),
    }
    return parents
      .filter(p => p.id !== location?.id)
      .map(p => ({
        value: String(p.id),
        label: p.name_al,
        description: labelMap[p.type] ?? p.type,
      }))
  }, [parents, location?.id, t])

  function handleFieldChange<K extends keyof LocationFormValues>(field: K, value: LocationFormValues[K]) {
    setValues(prev => ({
      ...prev,
      [field]: value,
      // the slug follows the AL name only while creating, as on main
      ...(field === 'nameAl' && !location && { slug: toSlug(value as string) }),
    }))
  }

  async function handleSave() {
    if (!values.nameAl.trim()) return
    setSaving(true)
    const data = toLocationData(values)
    const result = location
      ? await updateLocation(location.id, data)
      : await createLocation(data)

    setSaving(false)

    if (result.error) {
      toast.error(t('error_save_failed'))
      return
    }
    toast.success(location ? t('success_updated') : t('success_created'))
    onDone()
  }

  return (
    <LocationFormDialogView
      opened
      isEdit={!!location}
      values={values}
      onFieldChange={handleFieldChange}
      parentOptions={parentOptions}
      saving={saving}
      onSubmit={handleSave}
      onClose={onClose}
      onDelete={onDelete}
    />
  )
}

// ── Main manager ──────────────────────────────────────────────────────────────

interface Props {
  locations: Location[]; parents: Location[]; activeType: string
  /** The search text of the URL (`?q=`), as the page read it (owner O1152-16: every location is reachable). */
  searchQuery?: string
  /** The page shown (`?page=`), the number of locations the filter and the search match, and the rows a page. */
  page?: number; total?: number; perPage?: number
}

export function AdminLocationsManager({ locations: init, parents, activeType, searchQuery = '', page = 1, total, perPage }: Props) {
  const t = useTranslations('admin.locations')
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = useAdminSearchQuery(searchQuery)
  const totalPages = total && perPage ? Math.ceil(total / perPage) : 1
  const [, startTransition] = useTransition()
  const [modal, setModal] = useState<'create' | Location | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Location | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [togglingId, setTogglingId] = useState<number | null>(null)
  // Re-sync from server after router.refresh() delivers new props.
  const [items, setItems] = useStateFromProp(init)

  // The type, the search and the page live in the URL, as the admin listings (`AdminListingsTable`): a change keeps the other parameters.
  function navigate(updates: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString())
    Object.entries(updates).forEach(([k, v]) => v === null ? params.delete(k) : params.set(k, v))
    router.push(`${pathname}?${params.toString()}`)
  }

  function handleDone() {
    setModal(null)
    router.refresh()
  }

  async function handleDelete() {
    if (!deleteTarget) return
    setDeletingId(deleteTarget.id)
    startTransition(async () => {
      const result = await deleteLocation(deleteTarget.id)
      setDeletingId(null)
      if (result.error) { toast.error(result.error); return }
      toast.success(t('success_deleted'))
      setItems(prev => prev.filter(l => l.id !== deleteTarget!.id))
      setDeleteTarget(null)
    })
  }

  function handleToggleFeatured(loc: Location) {
    setTogglingId(loc.id)
    startTransition(async () => {
      await toggleLocationFeatured(loc.id, !loc.is_featured)
      setItems(prev => prev.map(l => l.id === loc.id ? { ...l, is_featured: !l.is_featured } : l))
      setTogglingId(null)
    })
  }

  return (
    <AdminLocationsView
      locations={items}
      activeType={activeType}
      onTypeChange={type => navigate({ type: type || null, page: null })}
      search={search}
      page={page}
      totalPages={totalPages}
      onPageChange={p => navigate({ page: String(p) })}
      onAdd={() => setModal('create')}
      onEdit={loc => setModal(loc)}
      onToggleFeatured={handleToggleFeatured}
      togglingId={togglingId}
      deletingId={deletingId}
      deleteTarget={deleteTarget}
      onCancelDelete={() => setDeleteTarget(null)}
      onConfirmDelete={handleDelete}
      formSlot={modal ? (
        <LocationFormDialog
          location={modal === 'create' ? undefined : modal}
          parents={parents}
          onClose={() => setModal(null)}
          onDone={handleDone}
          onDelete={modal !== 'create' ? () => { setModal(null); setDeleteTarget(modal) } : undefined}
        />
      ) : null}
    />
  )
}
