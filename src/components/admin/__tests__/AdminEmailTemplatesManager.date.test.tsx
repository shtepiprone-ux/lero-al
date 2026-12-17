// @vitest-environment node
/**
 * The "last updated" date of an e-mail template is the same text on the server and in the browser: the language is the page's and the day is the UTC day of the
 * stored value. `toLocaleDateString()` without a language takes both from the runtime, so React reported "Hydration failed" on `/uk/admin/email-templates`
 * (2026-12-16: 11/24/2026 against 24/11/2026). The scan keeps that call out of every product module.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/modules/notifications/actions/emailTemplates', () => ({ upsertEmailTemplateAction: vi.fn(), deleteEmailTemplateGroupAction: vi.fn() }))

import { AdminEmailTemplatesManager } from '../AdminEmailTemplatesManager'
import type { EmailTemplate } from '@/types/database'

const ROOT = process.cwd()

function html(locale: string, updatedAt: string): string {
  const messages = JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'))
  const template = { id: 't1', key: 'welcome', locale: 'sq', subject: 'S', html_body: '<p>B</p>', variables: [], is_active: true, created_at: updatedAt, updated_at: updatedAt } as unknown as EmailTemplate
  return renderToString(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <AdminEmailTemplatesManager templates={[template]} isAdmin />
    </NextIntlClientProvider>,
  )
}

describe('AdminEmailTemplatesManager — the date of the last change', () => {
  const expected = { sq: '24.11.2026', en: '11/24/2026', uk: '24.11.2026', it: '24/11/2026' }

  it.each(Object.entries(expected))('%s: the page language orders the date, and no time zone moves the day', (locale, text) => {
    // half an hour from both ends of the UTC day: a runtime east or west of UTC would show the next or the previous day
    for (const updatedAt of ['2026-11-24T00:30:00+00:00', '2026-11-24T23:30:00.123456+00:00']) expect(html(locale, updatedAt)).toContain(`>${text}</span>`)
  })
})

/** a date, time or number formatted in the runtime's own language: no argument, `undefined` or an empty list */
const RUNTIME_LANGUAGE = /\.toLocale(?:Date|Time)?String\(\s*(?:\)|undefined\b|\[\s*\])/

function sources(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && path !== join(ROOT, 'src', 'stories')) sources(path, acc)
    } else if (/\.tsx?$/.test(name) && !/\.(test|stories)\./.test(name)) acc.push(path)
  }
  return acc
}

describe('no product module formats in the language of the runtime', () => {
  it('every toLocale…String call of src names its language', () => {
    const files = sources(join(ROOT, 'src'))
    expect(files.length, 'the scan found the product modules').toBeGreaterThan(300)
    expect(files.filter((path) => RUNTIME_LANGUAGE.test(readFileSync(path, 'utf8'))).map((path) => relative(ROOT, path))).toEqual([])
  })

  it('the scan recognises each form and lets a named language pass', () => {
    for (const bad of ['d.toLocaleDateString()', 'd.toLocaleTimeString( )', 'n.toLocaleString(undefined, o)', 'd.toLocaleDateString([], o)']) expect(RUNTIME_LANGUAGE.test(bad), bad).toBe(true)
    for (const good of ['n.toLocaleString(locale)', "d.toLocaleDateString('en-US', o)"]) expect(RUNTIME_LANGUAGE.test(good), good).toBe(false)
  })
})
