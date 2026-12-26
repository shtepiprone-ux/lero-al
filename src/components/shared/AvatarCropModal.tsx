'use client'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import Cropper from 'react-easy-crop'
import type { Area } from 'react-easy-crop'
import { Paper, Slider, Text, Stack, Button, useMantineTheme } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'

// ── Canvas crop helper ────────────────────────────────────────────────────────

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

/** the type the crop is written in: JPEG for a photo (the default), PNG where transparency must survive (a company logo; a JPEG has no alpha channel) */
export type CropOutputType = 'image/jpeg' | 'image/png'

async function cropImageToBlob(src: string, pixelCrop: Area, outputType: CropOutputType): Promise<Blob> {
  const img = await loadImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas context unavailable')
  ctx.drawImage(img, pixelCrop.x, pixelCrop.y, pixelCrop.width, pixelCrop.height, 0, 0, 256, 256)
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => { if (blob) resolve(blob); else reject(new Error('toBlob returned null')) },
      outputType,
      0.92,
    )
  })
}

// ── Component ─────────────────────────────────────────────────────────────────
//
// onConfirm: async — the modal awaits the full upload before resetting its
// loading state. The parent MUST resolve (not reject) on upload error and
// handle error display itself (toast, inline), so the modal stays open for
// retry. Parent resolves on success after clearing cropSrc — the modal then
// unmounts naturally.

export interface AvatarCropModalProps {
  imageSrc: string
  title: string
  hint: string
  zoomLabel: string
  cancelLabel: string
  saveLabel: string
  /** the type of the cropped image; default `image/jpeg`, as every avatar */
  outputType?: CropOutputType
  onConfirm: (blob: Blob) => Promise<void>
  onCancel: () => void
}

export function AvatarCropModal({
  imageSrc, title, hint, zoomLabel, cancelLabel, saveLabel, outputType = 'image/jpeg',
  onConfirm, onCancel,
}: AvatarCropModalProps) {
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const [crop, setCrop] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null)
  const [saving, setSaving] = useState(false)

  const onCropComplete = useCallback((_: Area, pixels: Area) => {
    setCroppedAreaPixels(pixels)
  }, [])

  async function handleSave() {
    if (!croppedAreaPixels || saving) return
    // Both buttons are disabled while saving, and a disabled focused control drops the focus to `body`: it goes to the dialog, which stays
    // focusable (WCAG 2.4.3; Task 923 R33, owner D6)
    document.activeElement?.closest<HTMLElement>('[role="dialog"]')?.focus()
    setSaving(true)
    try {
      const blob = await cropImageToBlob(imageSrc, croppedAreaPixels, outputType)
      // Parent resolves on both success and error.
      // On SUCCESS: parent calls setCropSrc(null) → this component unmounts.
      // On FAILURE: parent shows toast, returns without clearing cropSrc → modal stays open.
      await onConfirm(blob)
    } catch (err) {
      // cropImageToBlob failed (canvas unavailable, toBlob null) — rare.
      console.log('[AvatarFlow] upload_exception', {
        error: String(err),
        stack: err instanceof Error ? err.stack : undefined,
        stage: 'cropImageToBlob',
      })
    } finally {
      // Always reset saving state. If parent unmounted us, React 18 ignores this silently.
      setSaving(false)
    }
  }

  return (
    <MantineModal
      opened
      structured
      onClose={() => { if (!saving) onCancel() }}
      title={title}
      footer={
        <MantineDialogFooter
          secondary={<Button type="button" variant="default" onClick={onCancel} disabled={saving}>{cancelLabel}</Button>}
          primary={
            // Also disabled when crop area not yet initialized (image still loading)
            <Button type="button" onClick={handleSave} loading={saving} disabled={!croppedAreaPixels}>{saveLabel}</Button>
          }
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
      <Stack gap="md">
        {/* Crop area — react-easy-crop fills the relative container */}
        <Paper
          radius="xl"
          bg="gray.1"
          pos="relative"
          h={theme.other.boxSize.avatarCropArea}
          w="100%"
          style={{ overflow: 'hidden' }}
          role="application"
          aria-label={tc('aria_avatar_crop')}
        >
          <Cropper
            image={imageSrc}
            crop={crop}
            zoom={zoom}
            aspect={1}
            minZoom={1}
            maxZoom={3}
            restrictPosition
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onCropComplete={onCropComplete}
            showGrid={false}
          />
        </Paper>

        {/* Zoom slider */}
        <Slider
          min={1}
          max={3}
          step={0.01}
          value={zoom}
          onChange={setZoom}
          label={null}
          thumbLabel={zoomLabel}
        />

        {/* Hint text */}
        <Text size="xs" c="dimmed" ta="center">{hint}</Text>
      </Stack>
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}
