/**
 * Task 1145 (O1145-1): no text can forge a line in the server log. Node writes a string argument and the message and stack of an `Error` as they are, so a line break
 * in text from a request, a mail or a provider would start a line of its own, and a terminal escape sequence would reach `vercel logs`. `installLogEncoding` makes every
 * `console.log`, `info`, `warn`, `error` and `debug` call write ONE line in which each line break and control character is an escape (OWASP Logging, Nodejs_Security).
 * `src/instrumentation.ts` installs it before Sentry starts: Sentry's console instrumentation then wraps the encoder and still receives the call's own arguments.
 */
import { formatWithOptions } from 'node:util'

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

// marks the function this module installed; `Symbol.for` so a second copy of the module (a test that resets its modules) finds it too
const ENCODER = Symbol.for('lero.al.logEncoder')

// the escape of one UTF-16 code unit, or null when the character is written as it is: U+0000-U+001F, U+007F, U+0080-U+009F, U+2028 and U+2029
function escapeOf(code: number): string | null {
  if (code > 0x1f && code < 0x7f) return null
  if (code > 0x9f && code !== 0x2028 && code !== 0x2029) return null
  switch (code) {
    case 0x0a: return '\\n'
    case 0x0d: return '\\r'
    case 0x09: return '\\t'
    case 0x2028: return '\\u2028'
    case 0x2029: return '\\u2029'
    default: return `\\x${code.toString(16).toUpperCase().padStart(2, '0')}`
  }
}

/** Writes every line break and control character of `text` as an escape and leaves every other character, the backslash included, as it is. One linear pass. */
export function encodeLogText(text: string): string {
  let out = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const escape = escapeOf(text.charCodeAt(i))
    if (escape === null) continue
    out += text.slice(start, i) + escape
    start = i + 1
  }
  return start === 0 ? text : out + text.slice(start)
}

/** Replaces `log`, `info`, `warn`, `error` and `debug` of `target` by a function that calls the replaced one with one encoded line; a method already replaced by it is left as it is. */
export function installLogEncoding(target: Console = console): void {
  const methods = target as unknown as Record<string, unknown>
  for (const method of METHODS) {
    const replaced = methods[method]
    if (typeof replaced !== 'function' || (replaced as unknown as Record<symbol, unknown>)[ENCODER]) continue
    const encoder = (...args: unknown[]) => {
      replaced.call(target, encodeLogText(formatWithOptions({}, ...args)))
    }
    Object.defineProperty(encoder, ENCODER, { value: true })
    methods[method] = encoder
  }
}
