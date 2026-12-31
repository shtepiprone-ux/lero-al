import 'server-only'
import { AwsClient, AwsV4Signer } from 'aws4fetch'
import { MEDIA_HOST, parseR2ListingPhotoUrl } from '@/lib/uploads/imageUrl'

/**
 * The server's Cloudflare R2 client (Task 1038). R2 speaks the S3 protocol; `aws4fetch` signs every call with AWS Signature V4 using the `R2_*` variables of the server environment.
 * This module is the only code that reads them. It makes calls to `R2_ENDPOINT` only, for keys it has checked (`assertKey`), so an address that comes from a browser can never
 * make the server call another host (Server_Side_Request_Forgery_Prevention).
 *
 * Cloudflare (read 2026-11-25): a presigned URL supports GET, HEAD, PUT and DELETE, expires in 1 second to 7 days, and cannot be used with a custom domain, so the PUT goes to the
 * S3 endpoint and the photos are read from the public address of the bucket (`R2_PUBLIC_URL`); a signed `Content-Type` that differs from the one the browser sends is refused with
 * `SignatureDoesNotMatch`; the region is `auto`.
 *
 * Two stores (Task 1046, owner decision O1046-1): `'listing'`, the public bucket of listing photos (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`), and `'mail'`, the private
 * bucket of received mail (`R2_MAIL_ACCESS_KEY_ID`, `R2_MAIL_SECRET_ACCESS_KEY`, `R2_MAIL_BUCKET_NAME`, a token for that bucket only); both on `R2_ENDPOINT`. A store never reads the
 * other store's variables, so one token never reaches the other bucket (Key_Management: one key, one purpose).
 */

/** what the browser sends, and what the CDN keeps (owner decision O1038-5): a visitor's browser keeps a photo an hour, the CDN a year until a purge */
export const CACHE_CONTROL = 'public, max-age=3600, s-maxage=31536000'
/** how long a presigned PUT address is valid: long enough for one photo on a slow phone, short enough that a leaked address is of little use */
export const PRESIGN_EXPIRES_SECONDS = 300
/** how long a presigned GET address of a stored mail attachment is valid (Task 1047): the staff route redirects to it at once, so a leaked address is of little use */
export const MAIL_GET_EXPIRES_SECONDS = 300
/** every stored mail attachment: no shared cache keeps it, and a browser keeps no copy (Web_Cache_Security) */
const MAIL_CACHE_CONTROL = 'private, no-store'

/** the server has no complete R2 configuration: nothing is signed or called */
export class R2ConfigError extends Error {
  constructor() {
    super('R2 is not configured')
    this.name = 'R2ConfigError'
  }
}

function value(name: string): string {
  const text = process.env[name]
  if (!text) throw new R2ConfigError()
  return text
}

/** an object of the mail bucket is longer than the caller's limit; its bytes were not kept */
export class R2TooLargeError extends Error {
  constructor() {
    super('R2 object too large')
    this.name = 'R2TooLargeError'
  }
}

type Store = 'listing' | 'mail'

const VARIABLES = {
  listing: { accessKeyId: 'R2_ACCESS_KEY_ID', secretAccessKey: 'R2_SECRET_ACCESS_KEY', bucket: 'R2_BUCKET_NAME' },
  mail: { accessKeyId: 'R2_MAIL_ACCESS_KEY_ID', secretAccessKey: 'R2_MAIL_SECRET_ACCESS_KEY', bucket: 'R2_MAIL_BUCKET_NAME' },
} as const

function settings(store: Store) {
  const names = VARIABLES[store]
  const endpoint = new URL(value('R2_ENDPOINT'))
  if (endpoint.protocol !== 'https:') throw new R2ConfigError()
  return { accessKeyId: value(names.accessKeyId), secretAccessKey: value(names.secretAccessKey), origin: endpoint.origin, bucket: value(names.bucket) }
}

/** the key rule: letters, digits, `.`, `_`, `-` in segments joined by one `/`; no empty, `.` or `..` segment, no leading slash, no query, fragment, backslash or percent sign */
const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/

function assertKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0 || key.length > 1024 || !KEY.test(key) || key.split('/').some((segment) => segment === '.' || segment === '..')) {
    throw new Error('R2 key refused')
  }
}

function objectUrl(key: string, store: Store): { url: string; settings: ReturnType<typeof settings> } {
  assertKey(key)
  const s = settings(store)
  return { url: `${s.origin}/${s.bucket}/${key}`, settings: s }
}

/** how many times a call is sent again after a 429 or a 5xx */
const RETRIES = 2

function client(s: ReturnType<typeof settings>): AwsClient {
  return new AwsClient({ accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey, service: 's3', region: 'auto', retries: RETRIES })
}

/**
 * A presigned PUT address for one object, valid `PRESIGN_EXPIRES_SECONDS`. `Content-Type`, `Content-Length`, `Cache-Control` and `If-None-Match: *` are SIGNED headers, so R2 accepts the
 * upload only when the browser sends exactly this type, exactly this many bytes and this cache policy, and only while the key holds no file: a photo the server has checked cannot be exchanged
 * with the same address (Task 1245). A browser sets `Content-Length` itself from the blob it sends.
 */
export async function presignPut(key: string, contentType: string, contentLength: number): Promise<string> {
  if (contentType !== 'image/webp' && contentType !== 'image/jpeg') throw new Error('R2 content type refused')
  if (!Number.isSafeInteger(contentLength) || contentLength < 1) throw new Error('R2 content length refused')
  const { url, settings: s } = objectUrl(key, 'listing')
  const address = new URL(url)
  address.searchParams.set('X-Amz-Expires', String(PRESIGN_EXPIRES_SECONDS))
  const signer = new AwsV4Signer({
    method: 'PUT',
    url: address.toString(),
    headers: { 'Content-Type': contentType, 'Content-Length': String(contentLength), 'Cache-Control': CACHE_CONTROL, 'If-None-Match': '*' },
    accessKeyId: s.accessKeyId,
    secretAccessKey: s.secretAccessKey,
    service: 's3',
    region: 'auto',
    signQuery: true,
    allHeaders: true,   // `aws4fetch` leaves `Content-Type` and `Content-Length` unsigned unless asked
  })
  return (await signer.sign()).url.toString()
}

/** the length and type R2 holds for a key, or null when there is no such object; any other answer throws (an unreadable bucket is never read as "missing") */
export async function headObject(key: string): Promise<{ contentLength: number; contentType: string | null } | null> {
  const { url, settings: s } = objectUrl(key, 'listing')
  const res = await client(s).fetch(url, { method: 'HEAD' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`R2 HEAD failed: ${res.status}`)
  const length = Number(res.headers.get('content-length'))
  return { contentLength: Number.isFinite(length) ? length : 0, contentType: res.headers.get('content-type') }
}

/** the longest range `readHead` takes: the largest listing photo (`MAX_PHOTO_BYTES` of `listingPhoto.ts`, which imports this file) */
const MAX_HEAD_BYTES = 819_200

/** the first `length` bytes of an object (a ranged GET), to read what the file really is */
export async function readHead(key: string, length: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(length) || length < 1 || length > MAX_HEAD_BYTES) throw new Error('R2 range refused')
  const { url, settings: s } = objectUrl(key, 'listing')
  const res = await client(s).fetch(url, { method: 'GET', headers: { Range: `bytes=0-${length - 1}` } })
  if (res.status !== 200 && res.status !== 206) throw new Error(`R2 GET failed: ${res.status}`)
  return new Uint8Array(await res.arrayBuffer()).slice(0, length)
}

async function deleteIn(store: Store, keys: readonly string[]): Promise<void> {
  const calls = keys.map((key) => ({ key, ...objectUrl(key, store) }))
  const outcomes = await Promise.allSettled(calls.map(async ({ url, settings: s }) => {
    const res = await client(s).fetch(url, { method: 'DELETE' })
    if (!res.ok && res.status !== 404) throw new Error(`R2 DELETE failed: ${res.status}`)
  }))
  const failed = outcomes.filter((outcome) => outcome.status === 'rejected').length
  if (failed > 0) throw new Error(`R2 DELETE failed for ${failed} of ${keys.length} objects`)
}

/** deletes the objects of the listing bucket; one that is already gone is not a failure, any other failure throws after every delete was tried */
export async function deleteObjects(keys: readonly string[]): Promise<void> {
  await deleteIn('listing', keys)
}

/** deletes the objects of the mail bucket, as `deleteObjects` does for the listing bucket */
export async function deleteMailObjects(keys: readonly string[]): Promise<void> {
  await deleteIn('mail', keys)
}

const FOLDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const LIST_KEYS_PER_ROUND = 100
const FOLDER_ROUNDS = 20
const LISTED_KEY = /<Key>([^<]*)<\/Key>/g
const LISTED_COUNT = /<KeyCount>([^<]*)<\/KeyCount>/g

/**
 * The keys of one ListObjectsV2 answer as written, or a throw when the answer cannot be read (Task 1048). Readable: status 200, a `<ListBucketResult` body, exactly one `<KeyCount>` that is
 * a whole number and equals the number of `<Key>` elements; an unreadable answer is never "empty". No error text holds a key or the id.
 */
function readKeys(status: number, body: string): string[] {
  if (status !== 200) throw new Error(`R2 LIST failed: ${status}`)
  if (!body.includes('<ListBucketResult')) throw new Error('R2 LIST unreadable')
  const counts = [...body.matchAll(LISTED_COUNT)]
  if (counts.length !== 1 || !/^[0-9]{1,9}$/.test(counts[0][1])) throw new Error('R2 LIST unreadable')
  const keys = [...body.matchAll(LISTED_KEY)].map((match) => match[1])
  if (keys.length !== Number(counts[0][1])) throw new Error('R2 LIST unreadable')
  return keys
}

/** `readKeys` for a folder of the mail bucket: every key must sit under `prefix` and pass `assertKey`. */
function listedKeys(status: number, body: string, prefix: string): string[] {
  const keys = readKeys(status, body)
  for (const key of keys) {
    if (!key.startsWith(prefix)) throw new Error('R2 LIST key outside the folder')
    assertKey(key)
  }
  return keys
}

/** the folders of the mail bucket that are listed and emptied: a conversation's (`mail/<inquiry id>/`) or a chat's (`chat/<chat id>/`); never a caller's text */
type FolderRoot = 'mail' | 'chat'

/**
 * Deletes every object under `<root>/<id>/` of the mail bucket (Task 1048; chats, Task 1239). Only a listing finds them all: the keys in a database row are not all of them (an answer received
 * during the deletion puts its files before its row, and a failed discard leaves a file no row names). Cloudflare: ListObjectsV2 takes `list-type`, `prefix` and `max-keys`, and the list is
 * strongly consistent (developers.cloudflare.com/r2/api/s3/api/, /r2/reference/consistency/).
 * A round lists up to 100 keys and deletes them. It returns only after a round whose listing is readable and holds no key; a folder that still holds keys after 20 rounds throws. A bad id
 * or a missing mail variable throws before any call.
 */
async function deleteFolder(root: FolderRoot, id: string): Promise<void> {
  if (typeof id !== 'string' || !FOLDER_ID.test(id)) throw new Error('R2 folder refused')
  const s = settings('mail')
  const prefix = `${root}/${id}/`
  const query = new URLSearchParams({ 'list-type': '2', 'max-keys': String(LIST_KEYS_PER_ROUND), prefix })
  const listUrl = `${s.origin}/${s.bucket}?${query.toString()}`
  for (let round = 0; round < FOLDER_ROUNDS; round += 1) {
    const res = await client(s).fetch(listUrl, { method: 'GET' })
    const keys = listedKeys(res.status, await res.text(), prefix)
    if (keys.length === 0) return
    await deleteIn('mail', keys)
  }
  throw new Error('R2 folder still holds files')
}

/** deletes every object under `mail/<inquiryId>/` (Task 1048) */
export async function deleteMailFolder(inquiryId: string): Promise<void> {
  await deleteFolder('mail', inquiryId)
}

/** deletes every object under `chat/<chatId>/`, the chat's files and the pictures of its PDFs (Task 1239) */
export async function deleteChatFolder(chatId: string): Promise<void> {
  await deleteFolder('chat', chatId)
}

const LISTED_DATE = /<LastModified>([^<]*)<\/LastModified>/g
const LISTED_TRUNCATED = /<IsTruncated>([^<]*)<\/IsTruncated>/g
const FOLDER_LIST_KEYS_PER_PAGE = 1000
const FOLDER_LIST_PAGES = 20

/**
 * The dates of the keys of one page and whether more keys follow. Readable only when there is exactly one `<IsTruncated>`, `true` or `false`, as many `<LastModified>` as `<Key>`, each a
 * date `Date.parse` reads, and a truncated page holds a key (a page without one would never advance). No error text holds a key.
 */
function pageEnd(body: string, keys: readonly string[]): { dates: number[]; truncated: boolean } {
  const flags = [...body.matchAll(LISTED_TRUNCATED)].map((match) => match[1])
  if (flags.length !== 1 || (flags[0] !== 'true' && flags[0] !== 'false')) throw new Error('R2 LIST unreadable')
  const dates = [...body.matchAll(LISTED_DATE)].map((match) => Date.parse(match[1]))
  if (dates.length !== keys.length || dates.some((date) => !Number.isFinite(date))) throw new Error('R2 LIST unreadable')
  const truncated = flags[0] === 'true'
  if (truncated && keys.length === 0) throw new Error('R2 LIST unreadable')
  return { dates, truncated }
}

/** one page of the listing of one root of the mail bucket: the keys (read by `listedKeys`, all under `<root>/`), the date of each, and whether more keys follow (`pageEnd`) */
function listedPage(status: number, body: string, root: FolderRoot): { keys: string[]; dates: number[]; truncated: boolean } {
  const keys = listedKeys(status, body, `${root}/`)
  return { keys, ...pageEnd(body, keys) }
}

/** one object of a listing photo in the listing bucket: `folder` holds the photo's two objects, `date` (ms) is when this one was written */
export interface ListedPhoto {
  key: string
  folder: string
  ext: 'webp' | 'jpg'
  date: number
}

/**
 * The parts of a key that is `full` or `thumb` of a listing photo of either path, or null for any other key; the path rule is that of the address (`parseR2ListingPhotoUrl`). The owner of a
 * photo folder is an account (`FOLDER_ID`): a key under any other first segment is not a listing photo.
 */
function photoOfKey(key: string): { folder: string; ext: 'webp' | 'jpg' } | null {
  const parts = parseR2ListingPhotoUrl(`https://${MEDIA_HOST}/${key.replace('/thumb.', '/full.')}`)
  return parts && FOLDER_ID.test(parts.ownerId) ? { folder: parts.folder, ext: parts.ext } : null
}

/**
 * One page of up to 1,000 keys of the LISTING bucket, the keys after `startAfter` in the bucket's order (Task 1278). Only the `full` and `thumb` objects of listing photos are returned;
 * every other key (a file of the brand, an avatar) is skipped and is never an error. `truncated` says that more keys follow, `last` is the key to ask after, null when the page is empty or
 * its last key does not pass the key rule. A page that cannot be read in every part throws; a missing listing variable throws before any call.
 */
export async function listPhotoPage(startAfter: string | null): Promise<{ photos: ListedPhoto[]; truncated: boolean; last: string | null }> {
  const s = settings('listing')
  const query = new URLSearchParams({ 'list-type': '2', 'max-keys': String(FOLDER_LIST_KEYS_PER_PAGE) })
  if (startAfter !== null) query.set('start-after', startAfter)
  const res = await client(s).fetch(`${s.origin}/${s.bucket}?${query.toString()}`, { method: 'GET' })
  const body = await res.text()
  const keys = readKeys(res.status, body)
  const { dates, truncated } = pageEnd(body, keys)
  const photos = keys.flatMap((key, index) => {
    const photo = photoOfKey(key)
    return photo ? [{ key, ...photo, date: dates[index] }] : []
  })
  const last = keys.length > 0 ? keys[keys.length - 1] : null
  return { photos, truncated, last: last !== null && KEY.test(last) ? last : null }
}

/** the folder id of a key `<root>/<lower-case uuid>/<name>`, or null for any other key */
function folderOf(key: string, root: FolderRoot): string | null {
  const parts = key.split('/')
  return parts.length >= 3 && parts[0] === root && FOLDER_ID.test(parts[1]) ? parts[1] : null
}

/**
 * The folders `<root>/<id>/` of the mail bucket with the date of the newest file of each, in ms (Task 1049; chats, Task 1239). Pages of up to 1,000 keys, the next one after the last key of the
 * page before (`start-after`, developers.cloudflare.com/r2/api/s3/api/), at most 20 pages. A key that is not `<root>/<lower-case uuid>/<name>` is skipped. When the 20th page is still truncated,
 * `complete` is false and the folder of its last key is left out, because a younger file of it may be on the next page. A page that cannot be read in every part throws, never an empty or complete
 * bucket; a missing mail variable throws before any call.
 */
async function listFolders(root: FolderRoot): Promise<{ folders: { id: string; newest: number }[]; complete: boolean }> {
  const s = settings('mail')
  const newest = new Map<string, number>()
  let startAfter: string | null = null
  for (let page = 1; page <= FOLDER_LIST_PAGES; page += 1) {
    const query = new URLSearchParams({ 'list-type': '2', 'max-keys': String(FOLDER_LIST_KEYS_PER_PAGE), prefix: `${root}/` })
    if (startAfter !== null) query.set('start-after', startAfter)
    const res = await client(s).fetch(`${s.origin}/${s.bucket}?${query.toString()}`, { method: 'GET' })
    const { keys, dates, truncated } = listedPage(res.status, await res.text(), root)
    keys.forEach((key, index) => {
      const id = folderOf(key, root)
      if (id !== null) newest.set(id, Math.max(newest.get(id) ?? 0, dates[index]))
    })
    if (!truncated) return { folders: [...newest].map(([id, date]) => ({ id, newest: date })), complete: true }
    startAfter = keys[keys.length - 1]
  }
  const last = folderOf(startAfter as string, root)
  if (last !== null) newest.delete(last)
  return { folders: [...newest].map(([id, date]) => ({ id, newest: date })), complete: false }
}

/** the folders of the conversations, `mail/<inquiry id>/` (Task 1049) */
export async function listMailFolders(): Promise<{ folders: { id: string; newest: number }[]; complete: boolean }> {
  return listFolders('mail')
}

/** the folders of the chats, `chat/<chat id>/` (Task 1239) */
export async function listChatFolders(): Promise<{ folders: { id: string; newest: number }[]; complete: boolean }> {
  return listFolders('chat')
}

/**
 * Stores one file, an attachment of a received mail (Task 1047) or a file of a chat (Task 1234), in the mail bucket. Cloudflare does not list the `response-content-*` overrides of
 * GetObject, so the type and the disposition the browser gets are fixed here, at PUT time; `Cache-Control: private, no-store` goes with them. A non-2xx answer throws.
 * The signed call goes out as an address and an init, not as the `Request` of `AwsClient.fetch`: the `fetch` of Next.js builds a `Request` again from its body stream
 * (`next/dist/server/lib/patch-fetch.js`), the length of the file is lost and R2 answers 411 `MissingContentLength`.
 */
export async function putMailObject(key: string, bytes: Uint8Array<ArrayBuffer>, options: { contentType: string; contentDisposition: string }): Promise<void> {
  const { url, settings: s } = objectUrl(key, 'mail')
  const headers = { 'Content-Type': options.contentType, 'Content-Disposition': options.contentDisposition, 'Cache-Control': MAIL_CACHE_CONTROL }
  for (let attempt = 0; ; attempt += 1) {
    const signed = await client(s).sign(url, { method: 'PUT', headers, body: bytes })
    const res = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body: bytes })
    if (res.ok) return
    if (attempt === RETRIES || (res.status < 500 && res.status !== 429)) throw new Error(`R2 PUT failed: ${res.status}`)
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * 2 ** attempt))
  }
}

/** A presigned GET address for one object of the mail bucket, valid `MAIL_GET_EXPIRES_SECONDS` (Task 1047): only the staff route hands it out, after its own checks. */
export async function presignMailGet(key: string): Promise<string> {
  const { url, settings: s } = objectUrl(key, 'mail')
  const address = new URL(url)
  address.searchParams.set('X-Amz-Expires', String(MAIL_GET_EXPIRES_SECONDS))
  const signer = new AwsV4Signer({
    method: 'GET',
    url: address.toString(),
    accessKeyId: s.accessKeyId,
    secretAccessKey: s.secretAccessKey,
    service: 's3',
    region: 'auto',
    signQuery: true,
  })
  return (await signer.sign()).url.toString()
}

/**
 * The bytes of an object of the mail bucket, or null when there is no such object; any other answer throws. A declared length above `maxBytes` throws `R2TooLargeError` before the
 * body is read, and a body that grows past `maxBytes` throws it as soon as it does, so no more than `maxBytes` bytes are ever kept.
 */
export async function getMailObject(key: string, maxBytes: number): Promise<Uint8Array | null> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('R2 limit refused')
  const { url, settings: s } = objectUrl(key, 'mail')
  const res = await client(s).fetch(url, { method: 'GET' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`R2 GET failed: ${res.status}`)
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel()
    throw new R2TooLargeError()
  }
  if (!res.body) return new Uint8Array(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    total += read.value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new R2TooLargeError()
    }
    chunks.push(read.value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function publicOrigin(): string {
  const base = new URL(value('R2_PUBLIC_URL'))
  if (base.protocol !== 'https:') throw new R2ConfigError()
  return base.origin
}

/** the public address of an object: the bucket's custom domain and the key */
export function publicUrl(key: string): string {
  assertKey(key)
  return `${publicOrigin()}/${key}`
}

/**
 * The key of an address on the public host of the bucket, or null for anything else: another host, a scheme other than https, a port, credentials, a query, a fragment, a backslash, an
 * encoded dot or separator, a `.` or `..` segment, an empty segment. The text is judged as written (the URL parser would fold a `..` segment away and hide it).
 */
export function keyFromPublicUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null
  if (/[?#\\]|%2e|%2f|%5c/i.test(raw)) return null
  let origin: string
  let url: URL
  try {
    origin = publicOrigin()
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.origin !== origin || url.username || url.password || raw !== `${origin}${url.pathname}`) return null
  const key = url.pathname.slice(1)
  try {
    assertKey(key)
  } catch {
    return null
  }
  return key
}
