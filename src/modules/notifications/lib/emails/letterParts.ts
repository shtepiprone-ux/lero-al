/**
 * What every letter shares (Task 1277): the pages of the site a letter leads to, the words of its footer line, the grey of its small print, and the two pieces the
 * frames written as text are built from. `BaseEmail` takes the same pages, words and grey. No server import: a template can be drawn anywhere.
 */
import { BRAND_PRIMARY } from '@/design-system/brand'
import { escapeHtml } from '@/lib/security/escapeHtml'
import { SITE_URL } from '@/lib/siteUrl'

export const LETTER_LINKS = {
  home: SITE_URL,
  contact: `${SITE_URL}/contact`,
  privacy: `${SITE_URL}/privacy-policy`,
  signIn: `${SITE_URL}/sq/auth/login`,
}

/** the words of the site's footer (`messages/sq.json`): letters are in Albanian outside the page's translations */
export const LETTER_LABELS = {
  contact: 'Kontakt',
  privacy: 'Politika e privatësisë',
}

/** small print that can still be read: 4.83:1 on white */
export const LETTER_MUTED = '#71717a'

/** the head of a letter: the admin's logo, or the word without it; either one is the link to the home page */
export function letterLogoHtml(logoUrl: string | null): string {
  const mark = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="Lero.al" height="28" style="display:block;border:0;width:auto;height:28px;max-width:100%;object-fit:contain;object-position:left;" />`
    : `Lero<span style="color:${BRAND_PRIMARY}">.al</span>`
  // the look of the word is also the look of the image's text, which a mail program shows when it blocks images
  return `<a href="${LETTER_LINKS.home}" style="font-size:17px;font-weight:500;letter-spacing:-0.2px;color:#18181b;text-decoration:none;">${mark}</a>`
}

/** the footer line; a narrow screen breaks it between its parts and never inside "© <year> Lero.al" */
export function letterFooterHtml(): string {
  const link = (href: string, words: string) => `<a href="${href}" style="color:${LETTER_MUTED};text-decoration:underline;">${words}</a>`
  return `${link(LETTER_LINKS.contact, LETTER_LABELS.contact)}&nbsp;· ${link(LETTER_LINKS.privacy, LETTER_LABELS.privacy)}&nbsp;· ©&nbsp;${new Date().getFullYear()}&nbsp;${link(LETTER_LINKS.home, 'Lero.al')}`
}
