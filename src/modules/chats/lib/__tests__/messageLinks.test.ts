/**
 * The web addresses of a chat message: which part of the text is a link, and which address the server may open for the card.
 */
import { describe, expect, it } from 'vitest'
import { messageParts, previewUrlOf } from '../messageLinks'

const linksOf = (body: string) => messageParts(body).filter((part) => part.href !== null).map((part) => [part.text, part.href])

describe('messageParts', () => {
  it.each([
    ['see https://lero.al/uk/listings/a-1?x=1#b now', [['https://lero.al/uk/listings/a-1?x=1#b', 'https://lero.al/uk/listings/a-1?x=1#b']]],
    ['www.lero.al', [['www.lero.al', 'https://www.lero.al/']]],
    ['http://a.example and https://b.example', [['http://a.example', 'http://a.example/'], ['https://b.example', 'https://b.example/']]],
    ['Look (https://a.example/x).', [['https://a.example/x', 'https://a.example/x']]],
    ['https://en.wikipedia.org/wiki/Tirana_(city), really?!', [['https://en.wikipedia.org/wiki/Tirana_(city)', 'https://en.wikipedia.org/wiki/Tirana_(city)']]],
    ['https://en.wikipedia.org/wiki/Tirana_(city))).', [['https://en.wikipedia.org/wiki/Tirana_(city)', 'https://en.wikipedia.org/wiki/Tirana_(city)']]],
    ['line\nhttps://a.example\nline', [['https://a.example', 'https://a.example/']]],
  ])('%s', (body, links) => {
    expect(linksOf(body)).toEqual(links)
    expect(messageParts(body).map((part) => part.text).join('')).toBe(body)
  })

  it.each(['', 'no address here', 'lero.al', 'me@www.site.example', 'javascript:alert(1)', 'xhttps://a.example', 'https://', 'https://user:pass@a.example/'])('%j holds no link', (body) => {
    expect(linksOf(body)).toEqual([])
    expect(messageParts(body).map((part) => part.text).join('')).toBe(body)
  })

  it('an invisible bidirectional character ends the address, so it cannot show another one', () => {
    const override = String.fromCharCode(0x202e)
    expect(linksOf(`https://a.example/${override}gpj.exe`)).toEqual([['https://a.example/', 'https://a.example/']])
  })

  it('a property of Object.prototype named like a character does not change where an address ends', () => {
    const address = 'https://en.wikipedia.org/wiki/Tirana_(city)'
    Object.defineProperty(Object.prototype, ')', { value: 5, writable: true, configurable: true })
    let links
    try {
      links = linksOf(address)
    } finally {
      Reflect.deleteProperty(Object.prototype, ')')
    }
    expect(links).toEqual([[address, address]])
  })

  it('the longest message of brackets and dots is cut without a long wait', () => {
    const started = performance.now()
    messageParts(`https://a.example/${')'.repeat(3980)}`)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it.each([
    ['one kind', ')'.repeat(200_000)],
    ['three kinds in turn', ')]}'.repeat(66_667)],
  ])('an address followed by 200 000 closing brackets of %s is cut in less than a second', (_name, tail) => {
    const started = performance.now()
    const parts = messageParts(`https://a.example/${tail}`)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(parts.map((part) => part.text)).toEqual(['https://a.example/', tail])
  })
})

describe('previewUrlOf', () => {
  it('is the first address, and only that one', () => {
    expect(previewUrlOf('a https://a.example/1 b https://b.example/2')).toBe('https://a.example/1')
    expect(previewUrlOf('a http://a.example/1 b https://b.example/2')).toBeNull()
  })

  it.each([
    'http://a.example/', 'https://a.example:8443/', 'https://localhost/', 'https://localhost./', 'https://intranet/', 'https://127.0.0.1/', 'https://127.1/', 'https://0x7f.1/', 'https://2130706433/',
    'https://169.254.169.254/latest/meta-data/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'no address',
  ])('%s is never opened by the server', (body) => {
    expect(previewUrlOf(body)).toBeNull()
  })
})
