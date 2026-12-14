'use client'

import Link from 'next/link'
import { CheckCircle2, MailCheck, XCircle } from 'lucide-react'
import { Button, Center, Stack, Text, ThemeIcon, Title, useMantineTheme } from '@mantine/core'
import { MantineAuthCard } from '@/design-system/mantine/patterns'
import { VARIANT_COLORS } from '@/design-system/mantine/notificationVariants'
import { TITLE_FZ } from '@/design-system/mantine/typography'

/**
 * The card of the e-mail link pages (`/auth/verified`, `/auth/confirm-email`), on the auth card chrome (`MantineAuthCard`) with the status layout of
 * `ResetPasswordView` (one meaning, one look). `confirm` is the step a link of an e-mail opens: its button submits `form`, and only that spends the
 * one-time token, so a mail scanner that opens the link first spends nothing (owner, 2026-12-13).
 */
export interface VerifiedCardForm {
  /** A route that takes the POST (`/auth/confirm`), or a Server Action. */
  action: string | ((formData: FormData) => Promise<void>)
  /** Sent as hidden fields. */
  fields: Record<string, string>
}

interface VerifiedCardProps {
  variant: 'success' | 'error' | 'syncfail' | 'confirm'
  title: string
  body: string
  ctaLabel: string
  /** The link of the button; a `confirm` card submits `form` instead. */
  ctaHref?: string
  /** The e-mail change page's error card keeps its outline button (as on `main`). */
  ctaVariant?: 'outline'
  form?: VerifiedCardForm
}

export function VerifiedCard({ variant, title, body, ctaLabel, ctaHref, ctaVariant, form }: VerifiedCardProps) {
  const theme = useMantineTheme()
  const Icon = variant === 'success' ? CheckCircle2 : variant === 'confirm' ? MailCheck : XCircle
  const color = variant === 'success' ? VARIANT_COLORS.success : variant === 'confirm' ? VARIANT_COLORS.info : VARIANT_COLORS.error
  return (
    <Center data-testid="verified-page" mih="60vh" p="md">
      <MantineAuthCard>
        <Stack align="center" gap="md" ta="center">
          <ThemeIcon size="hero" radius="xl" color={color} variant="light">
            <Icon size={theme.other.iconSize.feature} aria-hidden="true" />
          </ThemeIcon>
          <Title order={1} size="h3" fz={TITLE_FZ.h3}>{title}</Title>
          <Text size="sm" c="dimmed">{body}</Text>
          {form ? (
            <Stack component="form" w="100%" {...(typeof form.action === 'string' ? { method: 'post', action: form.action } : { action: form.action })}>
              {Object.entries(form.fields).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <Button type="submit" fullWidth>{ctaLabel}</Button>
            </Stack>
          ) : (
            <Button component={Link} href={ctaHref ?? '/'} fullWidth variant={ctaVariant}>{ctaLabel}</Button>
          )}
        </Stack>
      </MantineAuthCard>
    </Center>
  )
}
