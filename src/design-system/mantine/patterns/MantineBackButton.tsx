'use client'

import { Button, type ButtonProps } from '@mantine/core'
import { ArrowLeft } from 'lucide-react'
import { theme } from '@/design-system/mantine/theme'

export interface MantineBackButtonProps {
  /** The visible text: where Back leads. */
  label: string
  onClick: () => void
  /** Mantine's visibility prop, for a Back that only a narrow screen needs. */
  hiddenFrom?: ButtonProps['hiddenFrom']
}

/**
 * Canonical Back button: a text button with a small left arrow, the look of the Back of the listing page (owner, 2026-12-23), shared by the messages pages, the list-and-pane pattern and the admin user pages. It says where Back leads and
 * calls `onClick`; the page decides where that is. As wide as its text, so in a stretched column it stays at the start.
 */
export function MantineBackButton({ label, onClick, hiddenFrom }: MantineBackButtonProps) {
  return (
    <Button variant="transparent" size="xs" w="max-content" hiddenFrom={hiddenFrom} onClick={onClick} leftSection={<ArrowLeft size={theme.other!.iconSize!.badge} />}>
      {label}
    </Button>
  )
}
