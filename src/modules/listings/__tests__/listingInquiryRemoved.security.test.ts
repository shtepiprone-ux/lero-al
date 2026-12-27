// @vitest-environment node
/**
 * Security (Task 1256 AC3, case SEC-1256-REMOVED-DENY): the listing inquiry is gone. A visitor could make the site send a letter with their own text to a listing's owner; the form,
 * its Server Action (a public endpoint), the letter, the envelope button, the two notification templates and the statistics metric that counted the letters are removed. This test
 * reads the REAL source tree and the four message files: none of them names a removed part, and the removed files are gone. The scan is the same function on the real tree and on
 * the planted inputs below, so it is proved to detect what it claims to.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')
/**
 * the action, the dialog, the letter, the envelope and its texts, the human-check action, the inquirer's props, the two templates and the metric, as they were named in code.
 * The contact page's own names (`contact_inquiries`, `contact_inquiry_replies`, the `contacts` module) and the database's (`listing_inquiries`, `listing_inquiry_submissions`,
 * Task 1257) are none of these.
 */
const REMOVED_NAMES = new RegExp([
  '[Ss]ubmitListingInquiry', 'ListingInquiryDialog', 'sendListingInquiryNotification', 'emails/listingInquiry',
  'ListingContactEmailTrigger', 'inquiryTrigger', 'send_email_message', 'contact_owner', '\\binquiry_(?:dialog|name|email|message|submit|success|error)',
  'contact_inquiry(?![_a-z])', 'CONTACT_ACTIONS\\.inquiry',
  'inquirerName', 'inquirerEmail', 'inquiryListingId', 'canSendInquiry',
  'listing_inquiry(?!_submissions)',
  'listingInquirySubmissions', 'form_inquiries', 'inquiries_(?:asc|desc)', 'activity_(?:series|desc)_form',
  'agt05_card_title', 'agt05_tooltip(?!_aria)', 'agt05_sparkline_aria', 'agt10_(?:col|sort)_inquiries',
].join('|'))
/** the metric's colour name, which the theme and five generic chart Stories keep until Task 1257 renames it; anywhere else it is the metric */
const COLOUR_NAME = /formInquiries/
const COLOUR_NAME_FILES = new Set([
  'src/design-system/mantine/theme.ts',
  ...['ChartLegend', 'Donut', 'LineChart', 'Radar', 'SemiDonut'].map((name) => `src/stories/patterns/mantine/Dashboard${name}.stories.tsx`),
])
/** tests (they name the removed parts to prove they are gone) are not production code */
const isTestFile = (path: string) => /(?:^|[\\/])__tests__[\\/]/.test(path) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)

function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return productionFiles(full)
    return /\.(?:[cm]?[jt]sx?|json|css|sql)$/.test(name) && !isTestFile(full) ? [full] : []
  })
}

/** the lines of a text that name something removed; `file` is its path from the project root */
function removedNamesIn(text: string, file = 'src/any.ts'): string[] {
  return text.split(/\r?\n/).filter((line) => REMOVED_NAMES.test(line) || (!COLOUR_NAME_FILES.has(file) && COLOUR_NAME.test(line)))
}

/** every offending line of the files, as `path: line`; a scan of no file is a failure, not a pass */
function offendersIn(files: string[]): string[] {
  if (files.length === 0) throw new Error('the scan read no file')
  return files.flatMap((full) => {
    const file = relative(ROOT, full).replaceAll('\\', '/')
    return removedNamesIn(readFileSync(full, 'utf8'), file).map((line) => `${file}: ${line.trim().slice(0, 100)}`)
  })
}

describe('listingInquiryRemoved', () => {
  it('[SEC-1256-REMOVED-DENY] the scan finds planted lines, passes the names that stay, and fails on no file', () => {
    for (const planted of [
      `import { submitListingInquiry } from '@/modules/listings/actions/submitListingInquiry'`,
      `<ListingInquiryDialog listingId={id} />`,
      `await sendListingInquiryNotification({ to })`,
      `<ListingContactEmailTrigger label={t('send_email_message')} />`,
      `export const CONTACT_ACTIONS = { inquiry: 'contact_inquiry' } as const`,
      `inquirerEmail={inquirerEmail}`,
      `"inquiry_submit": "Send",`,
      `templateId: 'listing_inquiry_email_failed',`,
      `"listing_inquiry_title": "New message: {listingName}",`,
      `listingInquirySubmissions: Number(row.listing_inquiry_submissions),`,
      `inquiries_desc: { sort: 'form_inquiries', direction: 'desc' },`,
      `{ key: 'formInquiries', label: t('activity_series_form') },`,
    ]) expect(removedNamesIn(planted), planted).toHaveLength(1)
    for (const kept of [
      `const { data } = await db.from('contact_inquiries').select('id')`,
      `.from('contact_inquiry_replies').eq('inquiry_id', id)`,
      `"inquiries_title": "Contact Inquiries",`,
      `await admin.from('listing_inquiries').delete()`,
      `  listing_inquiry_submissions: number`,
      `<ActionIcon aria-label={t('agt05_tooltip_aria')}>`,
    ]) expect(removedNamesIn(kept), kept).toHaveLength(0)
    expect(removedNamesIn(`formInquiries: 'mutedLilac.4',`, 'src/design-system/mantine/theme.ts')).toHaveLength(0)
    expect(() => offendersIn([])).toThrow('the scan read no file')
  })

  it('[SEC-1256-REMOVED-DENY] the removed files are gone, and no production file or message names a removed part', () => {
    for (const file of [
      'modules/listings/actions/submitListingInquiry.ts',
      'modules/listings/components/ListingInquiryDialog.tsx',
      'modules/listings/components/ListingInquiryDialogView.tsx',
      'modules/notifications/lib/emails/listingInquiry.ts',
      'stories/patterns/mantine/ListingInquiryDialogView.stories.tsx',
    ]) expect(existsSync(join(SRC, file)), `src/${file} is removed`).toBe(false)

    const messages = ['sq', 'en', 'uk', 'it'].map((locale) => join(ROOT, 'messages', `${locale}.json`))
    const offenders = offendersIn([...productionFiles(SRC), ...messages])
    expect(offenders, `these production lines still name the removed listing inquiry:\n${offenders.join('\n')}`).toEqual([])
  })
})
