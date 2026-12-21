'use client'

import { useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import { useAdminAvatarUpload } from '@/components/admin/useAdminAvatarUpload'
import { CompanyLogoFieldView } from '@/modules/cabinet/components/CompanyLogoFieldView'

const AvatarCropModal = dynamic(
  () => import('@/components/shared/AvatarCropModal').then(m => m.AvatarCropModal),
  { ssr: false },
)

interface Props {
  /** the preview of a logo already chosen, for the Story of that state; the modal in production opens with none */
  previewUrl?: string | null
  /** the form's own refusal for this field (no logo chosen, the route's answer) */
  error?: string
  disabled?: boolean
  /** the cropped PNG, or `null` once it is removed */
  onLogoChange: (logo: Blob | null) => void
}

/**
 * Container of the company logo field (Task 994 Revision 3): the pick, check, crop and preview of the avatar flow (`useAdminAvatarUpload` in create mode, the one
 * implementation), the markup of `CompanyLogoFieldView`, and `AvatarCropModal` writing a PNG, so a transparent logo keeps its transparency (a JPEG has no alpha channel).
 */
export function CompanyLogoField({ previewUrl = null, error, disabled = false, onLogoChange }: Props) {
  const t = useTranslations('cabinet')
  const tco = useTranslations('common')
  const {
    inputRef, error: pickError, currentUrl, cropSrc,
    handleFileChange, handleCropConfirm, handleCropCancel, handleRemove,
  } = useAdminAvatarUpload({ userId: null, avatarUrl: previewUrl, mode: 'create', onAvatarChange: () => {}, onBlobReady: onLogoChange })

  return (
    <>
      <CompanyLogoFieldView
        imageUrl={currentUrl}
        disabled={disabled}
        error={pickError ?? error ?? null}
        inputRef={inputRef}
        onPick={() => inputRef.current?.click()}
        onFileChange={handleFileChange}
        onRemove={handleRemove}
      />
      {cropSrc && (
        <AvatarCropModal
          imageSrc={cropSrc}
          title={t('company_logo_crop_title')}
          hint={t('company_logo_crop_hint')}
          zoomLabel={t('avatar_zoom_label')}
          cancelLabel={tco('cancel')}
          saveLabel={tco('save')}
          outputType="image/png"
          onConfirm={handleCropConfirm}
          onCancel={handleCropCancel}
        />
      )}
    </>
  )
}
