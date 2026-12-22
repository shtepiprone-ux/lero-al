'use client'

import Link from 'next/link'
import { useEffect, useRef, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ActionIcon, Alert, Anchor, Avatar, Box, Button, FileButton, Group, Stack, Text, Textarea, useMantineTheme } from '@mantine/core'
import { EllipsisVertical, Paperclip, SendHorizontal } from 'lucide-react'
import { MantineChatBubble } from '@/design-system/mantine/patterns/MantineChatBubble'
import { MantineDropdownMenu, type DropdownMenuItemDef } from '@/design-system/mantine/patterns/MantineDropdownMenu'
import { MantineTooltip } from '@/design-system/mantine/patterns/MantineTooltip'
import { RelativeTime } from '@/components/shared/RelativeTime'
import type { ChatListItem, ChatMessageItem } from '../lib/messagesPage'
import type { ChatNoticeKey } from '../lib/chatNotice'
import { messageParts } from '../lib/messageLinks'

/** what the chat menu asks the page to do */
export type ChatMenuAction = 'mark_unread' | 'archive' | 'unarchive' | 'block' | 'unblock'

/** the key of a refused send (`chats.error_<key>`): a refusal of a message or of a file */
export type ChatSendError = 'forbidden' | 'not_found' | 'own_listing' | 'listing_closed' | 'read_only' | 'rate_limited' | 'validation' | 'too_large' | 'unsupported_type' | 'save_failed'

export interface ChatThreadViewProps {
  chat: ChatListItem
  /** why the chat is read only; `null` when it is writable. A notice disables the composer. */
  notice: ChatNoticeKey | null
  /** oldest first */
  messages: ChatMessageItem[]
  hasEarlier: boolean
  earlierState: 'idle' | 'loading' | 'failed'
  sending: boolean
  sendError: ChatSendError | null
  draft: string
  onDraftChange: (value: string) => void
  onSend: () => void
  onPickFile: (file: File) => void
  onLoadEarlier: () => void
  onAction: (action: ChatMenuAction) => void
  /** the card under a text message that holds a web address; the page reads it, the view only places it */
  renderLinkPreview?: (message: ChatMessageItem) => ReactNode
}

/** the file types the route accepts (Task 1234); the route decides by the bytes, this only filters the picker */
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp'
/** the longest message, in characters; the table's check `char_length(body) between 1 and 4000` and `sendChatMessage` say the same */
const MAX_BODY = 4000

/**
 * The open chat (Task 1235): the other side and the listing, the chat menu, the messages oldest first, the one notice of a read-only chat and the composer. Every message and file name
 * is a React child, so markup in it is shown as text (OWASP React_Security); a file is a link to `/api/chats/files/<id>`, which checks the row and signs the address.
 * A web address in a message is a link (owner, 2026-12-22): its text is exactly what the person wrote and its `href` only `http` or `https` (`messageParts`).
 * The composer sticks to the bottom of the pane (below 640 px: of the screen) and is off while a notice is shown.
 */
export function ChatThreadView({ chat, notice, messages, hasEarlier, earlierState, sending, sendError, draft, onDraftChange, onSend, onPickFile, onLoadEarlier, onAction, renderLinkPreview }: ChatThreadViewProps) {
  const t = useTranslations('chats')
  const locale = useLocale()
  const theme = useMantineTheme()
  const endRef = useRef<HTMLDivElement>(null)
  const newestRef = useRef<HTMLDivElement>(null)
  const newestId = messages.length > 0 ? messages[messages.length - 1].id : null
  const locked = notice !== null

  // The end of the thread comes into view when the chat opens and when a newer message arrives; earlier ones loaded above leave the view where it is.
  // The scrolled element stands after the composer, not on the newest message: the sticky composer makes no room for itself and would cover what is aligned with the bottom edge.
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [newestId])

  // What grows after that scroll is followed too: the card of a web address arrives from another request and would end under the composer. Only the newest message is watched.
  useEffect(() => {
    const newest = newestRef.current
    if (!newest) return
    let height = newest.offsetHeight
    const observer = new ResizeObserver(() => {
      if (newest.offsetHeight > height) endRef.current?.scrollIntoView?.({ block: 'end' })
      height = newest.offsetHeight
    })
    observer.observe(newest)
    return () => observer.disconnect()
  }, [newestId])

  const items: DropdownMenuItemDef[] = [
    { label: t('menu_mark_unread'), onClick: () => onAction('mark_unread') },
    chat.box === 'archive'
      ? { label: t('menu_unarchive'), onClick: () => onAction('unarchive') }
      : { label: t('menu_archive'), onClick: () => onAction('archive') },
    ...(chat.blocked
      ? chat.blockedByMe ? [{ label: t('menu_unblock'), onClick: () => onAction('unblock') }] : []
      : [{ label: t('menu_block'), color: 'red', onClick: () => onAction('block') }]),
  ]

  const partnerName = chat.accountDeleted || chat.partnerName === null ? t('deleted_account') : chat.partnerName

  return (
    <Stack gap="md">
      <Group wrap="nowrap" align="flex-start" gap="sm">
        <Avatar src={chat.partnerAvatarUrl ?? undefined} name={chat.accountDeleted ? undefined : chat.partnerName ?? undefined} color="brand" size={theme.other.iconSize.banner} />
        <Box flex="1 1 0%" miw={0}>
          <Text size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>{partnerName}</Text>
          {chat.partnerCompany && <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{chat.partnerCompany}</Text>}
          {chat.hasListing && chat.listingSlug
            ? <Anchor component={Link} href={`/${locale}/listings/${chat.listingSlug}`} size="sm" style={{ overflowWrap: 'anywhere' }}>{chat.title}</Anchor>
            : <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{chat.title}</Text>}
        </Box>
        <MantineDropdownMenu
          iconOnlyTrigger
          items={items}
          trigger={
            <ActionIcon variant="subtle" aria-label={t('menu_label')} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
              <EllipsisVertical size={theme.other.iconSize.roomy} />
            </ActionIcon>
          }
        />
      </Group>

      {hasEarlier && (
        <Stack gap="xs" align="center">
          {earlierState === 'failed' && <Text size="sm" c="red.7" role="alert">{t('earlier_failed')}</Text>}
          <Button variant="default" loading={earlierState === 'loading'} onClick={onLoadEarlier}>{t('earlier')}</Button>
        </Stack>
      )}

      <Stack gap="xs">
        {messages.map((message) => (
          <Box key={message.id} ref={message.id === newestId ? newestRef : undefined}>
            <MantineChatBubble own={message.mine} meta={<RelativeTime date={message.createdAt} focusable={false} />}>
              {message.kind === 'file' && message.file
                ? (
                  <Anchor href={`/api/chats/files/${message.file.id}`} target="_blank" rel="noopener noreferrer" size="sm">
                    <Group component="span" gap="xs" wrap="nowrap" display="inline-flex">
                      <Paperclip size={theme.other.iconSize.compact} aria-hidden />
                      <span>{message.file.filename}</span>
                    </Group>
                  </Anchor>
                )
                : (
                  <>
                    {messageParts(message.body).map((part, at) => (part.href
                      ? <Anchor key={at} href={part.href} target="_blank" rel="noopener noreferrer nofollow" underline="always" c="inherit" inherit>{part.text}</Anchor>
                      : part.text))}
                    {renderLinkPreview?.(message)}
                  </>
                )}
            </MantineChatBubble>
          </Box>
        ))}
      </Stack>

      {notice && <Alert variant="light">{t(`notice_${notice}`)}</Alert>}

      <Box pos="sticky" bottom={0} bg="var(--mantine-color-body)" pt="xs">
        <Group wrap="nowrap" align="flex-end" gap="xs">
          <FileButton onChange={(file) => { if (file) onPickFile(file) }} accept={ACCEPT} disabled={locked}>
            {(fileProps) => (
              <MantineTooltip label={t('attach')}>
                <ActionIcon {...fileProps} variant="subtle" aria-label={t('attach')} disabled={locked} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
                  <Paperclip size={theme.other.iconSize.roomy} />
                </ActionIcon>
              </MantineTooltip>
            )}
          </FileButton>
          <Textarea
            flex="1 1 0%"
            miw={0}
            label={t('composer_label')}
            placeholder={t('composer_placeholder')}
            autosize
            minRows={1}
            maxRows={6}
            maxLength={MAX_BODY}
            value={draft}
            disabled={locked}
            error={sendError ? t(`error_${sendError}`) : undefined}
            onChange={(event) => onDraftChange(event.currentTarget.value)}
          />
          <MantineTooltip label={t('send')}>
            <ActionIcon aria-label={t('send')} loading={sending} disabled={locked || draft.trim() === ''} onClick={onSend} mih={theme.other.touchTarget} miw={theme.other.touchTarget}>
              <SendHorizontal size={theme.other.iconSize.roomy} />
            </ActionIcon>
          </MantineTooltip>
        </Group>
      </Box>
      <Box ref={endRef} />
    </Stack>
  )
}
