/** the window event a page dispatches after a chat changed for the person (marked, archived, blocked): the header count reads again (Task 1235) */
export const CHATS_CHANGED_EVENT = 'lero:chats-changed'

export function dispatchChatsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHATS_CHANGED_EVENT))
}
