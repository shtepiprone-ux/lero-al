/** the window event a page dispatches after a chat changed for the person (marked, archived, blocked): the header count reads again (Task 1235) */
export const CHATS_CHANGED_EVENT = 'lero:chats-changed'

export function dispatchChatsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHATS_CHANGED_EVENT))
}

/** the window event `useChatUnread` dispatches when a chat of the person was read on another device (Task 1235 R5-1): an open messages page reads its data again */
export const CHATS_READ_ELSEWHERE_EVENT = 'lero:chats-read-elsewhere'

export function dispatchChatsReadElsewhere(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHATS_READ_ELSEWHERE_EVENT))
}

let openChatId: string | null = null

/** A page holds the chat it shows on this tab's screen; the returned function lets it go. The header reads no count for a message of that chat: the page marks it read and dispatches then. */
export function holdOpenChat(chatId: string): () => void {
  openChatId = chatId
  return () => {
    if (openChatId === chatId) openChatId = null
  }
}

/** whether `chatId` is the chat held by `holdOpenChat` */
export const isOpenChat = (chatId: unknown): boolean => openChatId !== null && chatId === openChatId
