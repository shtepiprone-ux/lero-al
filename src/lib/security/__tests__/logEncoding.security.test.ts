// @vitest-environment node
/**
 * Task 1145: no text can forge a line in the server log. `installLogEncoding` replaces `log`, `info`, `warn`, `error` and `debug` of a console by a function that writes
 * ONE line, with every line break and control character as an escape (OWASP Logging, Nodejs_Security), and is installed before Sentry so Sentry still gets the call's arguments.
 */
import { formatWithOptions } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeLogText, installLogEncoding } from '../logEncoding'

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
type Method = (typeof METHODS)[number]
type Recorded = Record<Method, ReturnType<typeof vi.fn>>

const recordingTarget = () => {
  const target = {} as Record<string, unknown>
  for (const method of METHODS) target[method] = vi.fn()
  return target as unknown as Recorded & Console
}

// every character the encoder must write as an escape, built from code points so no raw control character sits in this file
const ESC = String.fromCharCode(0x1b)
const NUL = String.fromCharCode(0)
const DEL = String.fromCharCode(0x7f)
const NEL = String.fromCharCode(0x85)
const LS = String.fromCharCode(0x2028)
const PS = String.fromCharCode(0x2029)
const FORBIDDEN = (text: string) => [...text].some((char) => {
  const code = char.codePointAt(0) ?? 0
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
})
// the expectation, written independently of the module: the same characters replaced one by one
const ESCAPES: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t', [LS]: '\\u2028', [PS]: '\\u2029' }
const expected = (text: string) => [...text].map((char) => {
  const code = char.codePointAt(0) ?? 0
  if (ESCAPES[char]) return ESCAPES[char]
  if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return `\\x${code.toString(16).toUpperCase().padStart(2, '0')}`
  return char
}).join('')

const withNewline = new Error('bad\n[auth] forged')

// the argument lists of AC1
const CASES: [string, unknown[]][] = [
  ['a string with a line break', ['x\n[auth] forged']],
  ['a string with a carriage return', ['x\r[auth] forged']],
  ['a string with ESC [31m', [`x${ESC}[31mred`]],
  ['a string with NUL', [`x${NUL}y`]],
  ['a string with DEL', [`x${DEL}y`]],
  ['a string with U+0085', [`x${NEL}y`]],
  ['a string with U+2028', [`x${LS}y`]],
  ['a string with U+2029', [`x${PS}y`]],
  ['a string with a tab', ['x\ty']],
  ['an Error whose message holds a line break', [withNewline]],
  ['an object holding that text', [{ reason: 'bad\n[auth] forged', nested: { value: `${ESC}[2J` } }]],
  ['a format string with two arguments', ['%s=%d', 'a\nb', 7]],
  ['a label and an Error', ['[upload] failed:', withNewline]],
]

describe('[SEC-1145-ENCODE] installLogEncoding writes one encoded line', () => {
  it.each(METHODS.flatMap((method) => CASES.map(([name, args]) => [method, name, args] as const)))('%s: %s', (method, _name, args) => {
    const target = recordingTarget()
    const replaced = target[method]
    installLogEncoding(target)
    ;(target[method] as (...a: unknown[]) => void)(...args)
    expect(replaced).toHaveBeenCalledTimes(1)
    const call = replaced.mock.calls[0]
    expect(call).toHaveLength(1)
    const line = call[0]
    expect(typeof line).toBe('string')
    expect(FORBIDDEN(line)).toBe(false)
    expect(line).toBe(expected(formatWithOptions({}, ...args)))
  })

  it('writes a line break as the two characters backslash and n, and leaves the backslash and every other character as it is', () => {
    expect(encodeLogText('a\nb')).toBe('a\\nb')
    expect(encodeLogText('a\\nb')).toBe('a\\nb')
    expect(encodeLogText('C:\\dir\\file "quote" \u0451\u0439 日本 \u{1F600}')).toBe('C:\\dir\\file "quote" \u0451\u0439 日本 \u{1F600}')
    expect(encodeLogText(`${NUL}${ESC}${DEL}${NEL}${LS}${PS}\r\t`)).toBe('\\x00\\x1B\\x7F\\x85\\u2028\\u2029\\r\\t')
  })

  it('does not write a forged entry on a line of its own', () => {
    const target = recordingTarget()
    const replaced = target.error
    installLogEncoding(target)
    target.error('upload failed\n[auth] sign-in ok for admin')
    expect(String(replaced.mock.calls[0][0]).split('\n')).toHaveLength(1)
  })

  it('does nothing on a target it already ran on: the method is not wrapped again and a line break is written once', () => {
    const target = recordingTarget()
    const replaced = target.log
    installLogEncoding(target)
    const first = target.log
    installLogEncoding(target)
    expect(target.log).toBe(first)
    target.log('x\ny')
    expect(replaced).toHaveBeenCalledTimes(1)
    expect(replaced).toHaveBeenCalledWith('x\\ny')
  })

  it('encodes one argument of 1 000 000 characters in one pass, within the test limit', () => {
    const target = recordingTarget()
    const replaced = target.log
    installLogEncoding(target)
    const text = 'ab\ncd\r'.repeat(Math.ceil(1_000_000 / 6)).slice(0, 1_000_000)
    const started = performance.now()
    target.log(text)
    expect(performance.now() - started).toBeLessThan(2_000)
    const line = String(replaced.mock.calls[0][0])
    expect(FORBIDDEN(line)).toBe(false)
    expect(line).toBe(expected(text))
  })

  it('leaves a console method that does not exist alone', () => {
    const target = { log: vi.fn() } as unknown as Console
    expect(() => installLogEncoding(target)).not.toThrow()
    expect(Object.keys(target)).toEqual(['log'])
  })
})

describe('[SEC-1145-SENTRY-ARGS] Sentry, started after the encoder, receives the call\'s own arguments', () => {
  const saved = {} as Record<Method, unknown>
  beforeEach(() => { for (const method of METHODS) saved[method] = console[method] })
  afterEach(() => { for (const method of METHODS) (console as unknown as Record<string, unknown>)[method] = saved[method] })

  it('the Sentry handler gets the same Error and object, the recording method gets the one encoded line', async () => {
    const recorders = {} as Recorded
    for (const method of METHODS) {
      recorders[method] = vi.fn()
      ;(console as unknown as Record<string, unknown>)[method] = recorders[method]
    }
    installLogEncoding()
    vi.resetModules()
    const { addConsoleInstrumentationHandler } = await import('@sentry/core')
    const seen: { args: unknown[]; level: string }[] = []
    addConsoleInstrumentationHandler((data) => { seen.push({ args: data.args, level: data.level }) })

    const object = { reason: 'bad\n[auth] forged' }
    console.error('[upload] failed:', withNewline, object)

    expect(seen).toHaveLength(1)
    expect(seen[0].level).toBe('error')
    expect(seen[0].args[0]).toBe('[upload] failed:')
    expect(seen[0].args[1]).toBe(withNewline)
    expect(seen[0].args[2]).toBe(object)
    expect((seen[0].args[1] as Error).message).toContain('\n')
    expect(recorders.error).toHaveBeenCalledTimes(1)
    expect(recorders.error.mock.calls[0]).toHaveLength(1)
    const line = recorders.error.mock.calls[0][0] as string
    expect(FORBIDDEN(line)).toBe(false)
    expect(line).toBe(expected(formatWithOptions({}, '[upload] failed:', withNewline, object)))
  })
})
