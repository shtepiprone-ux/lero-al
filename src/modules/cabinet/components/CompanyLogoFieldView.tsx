'use client'

import type { ChangeEvent, RefObject } from 'react'
import { useTranslations } from 'next-intl'
import { Avatar, Button, Group, Input, Stack, Text, useMantineTheme } from '@mantine/core'
import { ImagePlus, Trash2, Upload } from 'lucide-react'
import { AppImage } from '@/design-system/media/AppImage'

export interface CompanyLogoFieldViewProps {
  /** the cropped logo (a `blob:` preview) or a stored one; `null` shows the empty tile */
  imageUrl: string | null
  /** the request is in flight: the tile and both buttons are inert */
  disabled: boolean
  /** the refusal that belongs under the field (a source the crop refused, or the form's "choose a logo") */
  error: string | null
  inputRef: RefObject<HTMLInputElement | null>
  onPick: () => void
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void
  onRemove: () => void
}

/**
 * Presentational View of the company logo field (Task 994 Revision 3). A logo is a square mark, not a face: the tile is a rounded square (`Avatar`, `radius="md"`),
 * a static preview and never a control, so choosing a file has exactly one trigger (Mantine Dropzone and GOV.UK file upload: one input with one way to start it; NN/g
 * heuristic 8: nothing irrelevant or duplicated). The button and one line of help stand beside the tile, so the help has a readable line length at every width.
 * Empty: the tile shows an add-image icon and the one button says "Choose a logo". Chosen: the tile shows the cropped logo; "Replace" and "Remove" are two different actions.
 * The label is the theme's `Input.Wrapper` label, the same as the name and the city; the error stands under the row. The crop itself is `AvatarCropModal`, opened by the container.
 */
export function CompanyLogoFieldView({ imageUrl, disabled, error, inputRef, onPick, onFileChange, onRemove }: CompanyLogoFieldViewProps) {
  const t = useTranslations('cabinet')
  const theme = useMantineTheme()

  return (
    <Input.Wrapper labelElement="div" label={t('company_add_logo')}>
      {/* the error is `Input.Error` (the theme's error text, the same element `Input.Wrapper` renders for the name and the city) under the row at the theme step `tight`
          (4px): the name and city errors keep that distance through `Input`'s margin (`calc(var(--mantine-spacing-xs) / 2)`), which this row, not being an `Input`, does not get */}
      <Stack gap="tight">
        <Group gap="md" wrap="nowrap" align="center" data-testid="company-logo-field">
          <Avatar size="xl" radius="md" color={error ? 'red' : 'gray'}>
            {imageUrl ? (
              <AppImage variant="listing-thumb" src={imageUrl} alt={t('company_logo_preview_alt')} />
            ) : (
              <ImagePlus size={theme.other.iconSize.hero} aria-hidden />
            )}
          </Avatar>
          <Stack gap="xs" align="flex-start" flex={1} miw={0}>
            <Group gap="xs">
              <Button
                type="button"
                variant="default"
                size="sm"
                leftSection={<Upload size={theme.other.iconSize.compact} />}
                disabled={disabled}
                onClick={onPick}
              >
                {imageUrl ? t('avatar_replace') : t('company_logo_pick')}
              </Button>
              {imageUrl && (
                <Button
                  type="button"
                  variant="subtle"
                  color="red"
                  size="sm"
                  leftSection={<Trash2 size={theme.other.iconSize.compact} />}
                  disabled={disabled}
                  onClick={onRemove}
                >
                  {t('avatar_remove')}
                </Button>
              )}
            </Group>
            <Text size="xs" c="dimmed">{t('company_add_logo_hint')}</Text>
          </Stack>
        </Group>
        {error && <Input.Error>{error}</Input.Error>}
      </Stack>
      <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp" hidden onChange={onFileChange} />
    </Input.Wrapper>
  )
}
