import 'server-only'
import dns from 'node:dns'
import https from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { publicHttpsUrl } from './publicUrl'

/**
 * A GET of an address a person wrote (OWASP Server_Side_Request_Forgery_Prevention, case 2). The name is resolved inside the connection and the connection goes only to an address that was
 * checked there, so a name that answers differently the second time (DNS rebinding) gains nothing. The client follows no redirect: each `Location` passes the same checks as the first
 * address, at most `MAX_REDIRECTS` times. No cookie, no authorization and no `Referer` leave; the body is read up to a limit and the whole call has the caller's deadline.
 */

const MAX_REDIRECTS = 3
const REDIRECTS = new Set([301, 302, 303, 307, 308])

/** the IPv4 blocks that are not globally reachable (IANA IPv4 Special-Purpose Address Registry), the 6to4 relay and multicast */
const IPV4_REFUSED = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) IPV4_REFUSED.addSubnet(net, prefix, 'ipv4')

/** IPv6 is an allow-list: global unicast only, so a loopback, unique-local, link-local, IPv4-mapped or NAT64 address is outside it */
const IPV6_GLOBAL = new BlockList()
IPV6_GLOBAL.addSubnet('2000::', 3, 'ipv6')
/** inside global unicast: protocol assignments with Teredo, documentation, and 6to4, which carries an IPv4 address */
const IPV6_REFUSED = new BlockList()
for (const [net, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) IPV6_REFUSED.addSubnet(net, prefix, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !IPV4_REFUSED.check(address, 'ipv4')
  if (family === 6) return IPV6_GLOBAL.check(address, 'ipv6') && !IPV6_REFUSED.check(address, 'ipv6')
  return false
}

/** the lookup of the connection: one address that is not public refuses the name */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0)
    if (addresses.length === 0 || !addresses.every((entry) => isPublicAddress(entry.address))) return callback(new Error('address_refused'), '', 0)
    if (options.all) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

export interface PublicFetchOptions {
  accept: string
  maxBytes: number
  /** a longer body: `cut` keeps its first `maxBytes`, `refuse` gives nothing */
  overflow: 'cut' | 'refuse'
  signal: AbortSignal
}

interface Answer { status: number; headers: IncomingHttpHeaders; body: Uint8Array | null }

function getOnce(url: URL, { accept, maxBytes, overflow, signal }: PublicFetchOptions): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      { method: 'GET', agent: false, lookup: publicLookup, signal, headers: { Accept: accept, 'Accept-Encoding': 'identity', 'User-Agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)' } },
      (response) => {
        const status = response.statusCode ?? 0
        const finish = (body: Uint8Array | null) => {
          resolve({ status, headers: response.headers, body })
          response.destroy()
        }
        response.on('error', reject)
        // the body of a redirect, a failure or a compressed answer is not read
        if (status !== 200 || (response.headers['content-encoding'] ?? 'identity') !== 'identity') return finish(null)
        const chunks: Buffer[] = []
        let total = 0
        response.on('data', (chunk: Buffer) => {
          total += chunk.byteLength
          chunks.push(chunk)
          if (total > maxBytes) finish(overflow === 'cut' ? Buffer.concat(chunks).subarray(0, maxBytes) : null)
        })
        response.on('end', () => finish(Buffer.concat(chunks)))
      },
    )
    request.on('error', reject)
    request.end()
  })
}

/** the body, its type and the address it came from; null for every refusal, failure, timeout and answer other than 200 */
export async function fetchPublic(raw: string, options: PublicFetchOptions): Promise<{ url: string; contentType: string; body: Uint8Array } | null> {
  let url = publicHttpsUrl(raw)
  try {
    for (let hop = 0; url && hop <= MAX_REDIRECTS; hop += 1) {
      const answer = await getOnce(url, options)
      if (answer.body) return { url: url.href, contentType: answer.headers['content-type'] ?? '', body: answer.body }
      if (!REDIRECTS.has(answer.status) || !answer.headers.location) return null
      url = publicHttpsUrl(answer.headers.location, url.href)
    }
  } catch {
    return null
  }
  return null
}
