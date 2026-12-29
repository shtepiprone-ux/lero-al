'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ActionIcon, Box, Button, Flex, Group, Stack, VisuallyHidden, useMantineTheme } from '@mantine/core'
import { ArrowLeft, ChevronDown, X } from 'lucide-react'
import { MantineDrawer } from '@/design-system/mantine/patterns/MantineDrawer'
import { MantineDropdownMenu } from '@/design-system/mantine/patterns/MantineDropdownMenu'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { ChatList, type ChatListProps } from './ChatList'

/** what the panel shows below its header */
export type ChatDrawerScreen =
  | { kind: 'loading' }
  /** nothing could be read for what was asked */
  | { kind: 'error' }
  /** the chat asked for is not one of the person's */
  | { kind: 'notFound' }
  /** the open chat, built by the panel's data half */
  | { kind: 'thread'; thread: ReactNode }
  | { kind: 'list'; list: Omit<ChatListProps, 'hrefOf'> }

export interface ChatDrawerViewProps {
  opened: boolean
  /** the box of the list or of the open chat: the menu marks it */
  box: 'active' | 'archive'
  screen: ChatDrawerScreen
  /** the address of the chats page */
  allHref: string
  /** given while a chat is asked for, not the list: its header has this back arrow, to the list, and no box menu */
  onBack?: () => void
  /** what is asked for now (the chat, or the box, search and page of the list): after a change the panel keeps the focus */
  askedKey?: string
  onBox: (box: 'active' | 'archive') => void
  onRetry: () => void
  onClose: () => void
}

/**
 * The chat panel of the listing page (Task 1236 R1), with one header as prom.ua's panel has (owner, 2026-12-24). An open chat brings its own (`ChatThreadView`: back, the person, the menu,
 * the X), so this one draws none. A chat still being read, or not to be had, has the back arrow and the X. The list has the name of its box in the middle, a menu of the boxes and of the
 * link to the chats page, and the X. From 640px it is a panel at the right that leaves the page usable, below it the whole screen (`MantineDrawer`).
 */
export function ChatDrawerView({ opened, box, screen, allHref, onBack, askedKey, onBox, onRetry, onClose }: ChatDrawerViewProps) {
  const t = useTranslations('chats')
  const tc = useTranslations('common')
  const tr = useTranslations('dashboard.common')
  const theme = useMantineTheme()

  // the words of the box menu's trigger, and the name of its sheet below 640px
  const boxTitle = box === 'archive' ? t('archive_title') : t('active_title')

  const close = (
    <ActionIcon variant="subtle" color="gray" aria-label={tc('close')} onClick={onClose} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
      <X size={theme.other.iconSize.roomy} aria-hidden />
    </ActionIcon>
  )
  const header = screen.kind === 'thread' ? undefined : onBack ? (
    <Group justify="space-between" wrap="nowrap" gap="sm">
      <ActionIcon variant="subtle" color="gray" aria-label={t('back')} onClick={onBack} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
        <ArrowLeft size={theme.other.iconSize.roomy} aria-hidden />
      </ActionIcon>
      {close}
    </Group>
  ) : (
    <Group wrap="nowrap" gap="sm">
      {/* as wide as the X, so the name of the box is in the middle of the panel */}
      <Box w={theme.other.touchTarget} flex="0 0 auto" />
      <Flex flex="1 1 0%" miw={0} justify="center">
        {/* `iconOnlyTrigger` keeps the trigger at its own width on a phone */}
        <MantineDropdownMenu
          iconOnlyTrigger
          name={boxTitle}
          items={[
            { label: t('box_active'), active: box === 'active', onClick: () => onBox('active') },
            { label: t('archive_title'), active: box === 'archive', onClick: () => onBox('archive') },
            { label: t('all_chats'), href: allHref, separator: true },
          ]}
          trigger={
            <Button variant="subtle" color="gray" c="gray.8" fz="lg" fw={700} px="xs" mih={theme.other.touchTarget} rightSection={<ChevronDown size={theme.other.iconSize.standard} aria-hidden />}>
              {boxTitle}
            </Button>
          }
        />
      </Flex>
      {close}
    </Group>
  )

  return (
    <MantineDrawer opened={opened} onClose={onClose} modal={false} mobileFullScreen label={t('panel_title')} title={header} contentKey={askedKey}>
      {screen.kind === 'thread' && screen.thread}
      {screen.kind === 'list' && (
        <Stack gap="md" py="md" data-testid="chat-list">
          <ChatList {...screen.list} />
        </Stack>
      )}
      {screen.kind === 'loading' && (
        <Box role="status">
          <MantineEmptyLoadingErrorState state="loading" />
          <VisuallyHidden>{tc('loading')}</VisuallyHidden>
        </Box>
      )}
      {screen.kind === 'notFound' && <MantineEmptyLoadingErrorState state="empty" title={t('chat_not_found')} />}
      {screen.kind === 'error' && (
        <Box py="md">
          <MantineEmptyLoadingErrorState state="error" description={t('page_error')} action={<Button variant="default" onClick={onRetry}>{tr('retry')}</Button>} />
        </Box>
      )}
    </MantineDrawer>
  )
}
