/**
 * The address of the messages page (Task 1235): `/<locale>/messages` or `/<locale>/messages/archive` with the three parts of its state, in the order chat, search, page. The page is
 * the first one when `page` is missing or 1; an empty part is left out. Each value is URL-encoded, so a search with `&` or `#` stays one value.
 */
export function messagesHref(locale: string, box: 'active' | 'archive', parts: { chat?: string; q?: string; page?: number } = {}): string {
  const params = [
    parts.chat ? `chat=${encodeURIComponent(parts.chat)}` : '',
    parts.q ? `q=${encodeURIComponent(parts.q)}` : '',
    parts.page && parts.page > 1 ? `page=${parts.page}` : '',
  ].filter(Boolean).join('&')
  return `/${locale}/messages${box === 'archive' ? '/archive' : ''}${params ? `?${params}` : ''}`
}
