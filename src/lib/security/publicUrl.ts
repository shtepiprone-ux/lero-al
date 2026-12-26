/**
 * The address the server may open for a link somebody wrote, or null. Only `https` on its own port, a host NAME with a dot, no credentials: an IP address in any spelling (the URL parser
 * writes `0x7f.1` and `2130706433` as `127.0.0.1`), `localhost` and a bare intranet name are refused here; the addresses a name resolves to are checked at the connection
 * (`publicFetch.ts`). No server-only import, so the browser asks for no preview the server would refuse.
 */
export function publicHttpsUrl(raw: string, base?: string): URL | null {
  if (raw.length > 2048) return null
  let url: URL
  try {
    url = new URL(raw, base)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return null
  const host = url.hostname
  if (host.startsWith('[') || /^[\d.]+$/.test(host) || !host.replace(/\.$/, '').includes('.')) return null
  return url
}
