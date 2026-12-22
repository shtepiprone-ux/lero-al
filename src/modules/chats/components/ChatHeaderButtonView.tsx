'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ActionIcon, Indicator, useMantineTheme } from '@mantine/core'
import { MessageCircle } from 'lucide-react'

export interface ChatHeaderButtonViewProps {
  /** the number of the person's unread chats; 0 shows no number */
  count: number
  /** `/<locale>/messages` */
  href: string
}

/**
 * The header icon of the chats (Task 1235): an icon-only link to the messages page with the number of unread chats, in the same place and with the same tokens as the notification bell
 * (clause 11 icon-only exemption, 44 px target, `Indicator` size and offset of `theme.other.layout`, `red.5`). Its accessible name carries the count, so the number is not colour alone.
 * Above 99 the number reads `99+`, as the bell's does.
 */
export function ChatHeaderButtonView({ count, href }: ChatHeaderButtonViewProps) {
  const t = useTranslations()
  const theme = useMantineTheme()
  const shown = count > 99 ? '99+' : String(count)

  return (
    <Indicator
      inline
      label={shown}
      color="red.5"
      size={theme.other.layout.iconButtonIndicatorSize}
      offset={theme.other.layout.iconButtonIndicatorOffset}
      disabled={count === 0}
    >
      <ActionIcon
        component={Link}
        href={href}
        variant="subtle"
        aria-label={count === 0 ? t('nav.messages') : t('chats.header_unread', { count: shown })}
        mih={theme.other.touchTarget}
        miw={theme.other.touchTarget}
      >
        <MessageCircle size={theme.other.iconSize.roomy} />
      </ActionIcon>
    </Indicator>
  )
}
