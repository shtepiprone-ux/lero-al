/**
 * Typed admin story fixtures — deterministic, no Date.now()/random.
 * All dates are frozen (same render every run → screenshots:assert stable).
 * These objects supply prop-driven admin components in Storybook stories.
 * Locale-reactive text comes from the component's useTranslations() internally
 * via the global withLocale decorator. Only structural/data fields are literal here.
 *
 * Task 410 — Admin Storybook render harness.
 */

import type {
  DBCurrency,
  DBPropertyType,
  EmailTemplate,
  Company,
  UserRole,
  UserStatus,
  UserType,
  TicketStatus,
  ComplaintType,
  UserChangeLog,
  UserStatusHistory,
  SiteFooter,
} from '@/types/database'

import type { AdminListing } from '@/components/admin/AdminListingsTable'
import type { AdminUser, VerifiedAgent } from '@/components/admin/AdminUsersTable'
import type { SupportTicketRow, SupportTicketEventRow } from '@/components/admin/AdminSupportManager'
import type { AllSettings } from '@/components/admin/AdminSettings'
import type { InquiryRow, ReplyRow } from '@/components/admin/AdminInquiriesManager'
import type { Location } from '@/components/admin/AdminLocationsManager'

// ── CompanyRow (internal type mirrors AdminCompaniesManager.tsx) ──────────────

export interface CompanyRow extends Company {
  agentCount: number
}

// ── Frozen timestamp constants ────────────────────────────────────────────────

const D1 = '2026-01-15T09:00:00Z'
const D2 = '2026-02-20T14:30:00Z'
const D3 = '2026-03-05T11:00:00Z'
const D4 = '2026-04-10T08:45:00Z'
const D5 = '2026-05-01T16:00:00Z'

// Frozen anchor "today" (no Date.now()/new Date() wall-clock in fixtures per Storybook
// governance §14, Task 697) — a cross-day capture must render byte-identical PNGs. Anchor is
// 2026-07-30 (Task 697 kickoff date). expires_at values below are derived from this single
// constant, preserving the original +30d valid / -10d expired relationship (A3).
const FIXTURE_TODAY_MS = Date.parse('2026-07-30T00:00:00.000Z')
const FIXTURE_EXPIRES_VALID = new Date(FIXTURE_TODAY_MS + 30 * 86_400_000).toISOString()
const FIXTURE_EXPIRES_PAST = new Date(FIXTURE_TODAY_MS - 10 * 86_400_000).toISOString()

// ── DBCurrency fixtures ───────────────────────────────────────────────────────

export const FIXTURE_CURRENCIES: DBCurrency[] = [
  {
    id: 1,
    code: 'ALL',
    symbol: 'L',
    name_sq: 'Lekë shqiptarë',
    name_en: 'Albanian Lek',
    name_uk: 'Албанський лек',
    name_it: 'Lek albanese',
    is_active: true,
    is_default: true,
    decimals: 0,
    created_at: D1,
    updated_at: D1,
  },
  {
    id: 2,
    code: 'EUR',
    symbol: '€',
    name_sq: 'Euro',
    name_en: 'Euro',
    name_uk: 'Євро',
    name_it: 'Euro',
    is_active: true,
    is_default: false,
    decimals: 2,
    created_at: D2,
    updated_at: D2,
  },
  {
    id: 3,
    code: 'USD',
    symbol: '$',
    name_sq: 'Dollar amerikan',
    name_en: 'US Dollar',
    name_uk: 'Долар США',
    name_it: 'Dollaro statunitense',
    is_active: false,
    is_default: false,
    decimals: 2,
    created_at: D3,
    updated_at: D3,
  },
]

// ── DBPropertyType fixtures ───────────────────────────────────────────────────

export const FIXTURE_PROPERTY_TYPES: DBPropertyType[] = [
  {
    id: 1,
    slug: 'apartment',
    name_sq: 'Apartament',
    name_en: 'Apartment',
    name_uk: 'Квартира',
    name_it: 'Appartamento',
    is_active: true,
    sort_order: 1,
    created_at: D1,
    updated_at: D1,
  },
  {
    id: 2,
    slug: 'house',
    name_sq: 'Shtëpi',
    name_en: 'House',
    name_uk: 'Будинок',
    name_it: 'Casa',
    is_active: true,
    sort_order: 2,
    created_at: D1,
    updated_at: D1,
  },
  {
    id: 3,
    slug: 'commercial',
    name_sq: 'Lokal tregtar',
    name_en: 'Commercial',
    name_uk: 'Комерційна нерухомість',
    name_it: 'Commerciale',
    is_active: true,
    sort_order: 3,
    created_at: D2,
    updated_at: D2,
  },
  {
    id: 4,
    slug: 'land',
    name_sq: 'Tokë',
    name_en: 'Land',
    name_uk: 'Земельна ділянка',
    name_it: 'Terreno',
    is_active: false,
    sort_order: 4,
    created_at: D3,
    updated_at: D3,
  },
]

// ── CompanyRow fixtures ───────────────────────────────────────────────────────

export const FIXTURE_COMPANIES: CompanyRow[] = [
  {
    id: 'co-001',
    name: 'Tirana Real Estate Group',
    logo_url: null,
    created_at: D1,
    agentCount: 12,
  },
  {
    id: 'co-002',
    name: 'Adriatik Properties',
    logo_url: null,
    created_at: D2,
    agentCount: 5,
  },
  {
    id: 'co-003',
    name: 'Blloku Premium Homes',
    logo_url: null,
    created_at: D3,
    agentCount: 0,
  },
]

// ── EmailTemplate fixtures ────────────────────────────────────────────────────

export const FIXTURE_EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    id: 'et-001',
    key: 'account_verification',
    locale: 'sq',
    subject: 'Verifikoni llogarinë tuaj',
    html_body: '<p>Kliko linkun për të verifikuar.</p>',
    variables: ['user_name', 'verify_url'],
    is_active: true,
    created_at: D1,
    updated_at: D2,
    updated_by: null,
  },
  {
    id: 'et-002',
    key: 'account_verification',
    locale: 'en',
    subject: 'Verify your account',
    html_body: '<p>Click the link to verify your account.</p>',
    variables: ['user_name', 'verify_url'],
    is_active: true,
    created_at: D1,
    updated_at: D2,
    updated_by: null,
  },
  {
    id: 'et-003',
    key: 'account_verification',
    locale: 'uk',
    subject: 'Підтвердіть свій акаунт',
    html_body: '<p>Натисніть посилання для підтвердження.</p>',
    variables: ['user_name', 'verify_url'],
    is_active: true,
    created_at: D1,
    updated_at: D2,
    updated_by: null,
  },
  {
    id: 'et-004',
    key: 'account_verification',
    locale: 'it',
    subject: 'Verifica il tuo account',
    html_body: '<p>Clicca il link per verificare.</p>',
    variables: ['user_name', 'verify_url'],
    is_active: true,
    created_at: D1,
    updated_at: D2,
    updated_by: null,
  },
  {
    id: 'et-005',
    key: 'listing_approved',
    locale: 'sq',
    subject: 'Njoftimi juaj u aprovua',
    html_body: '<p>Njoftimi juaj është aktiv tani.</p>',
    variables: ['user_name', 'listing_title', 'listing_url'],
    is_active: true,
    created_at: D3,
    updated_at: D3,
    updated_by: null,
  },
  {
    id: 'et-006',
    key: 'listing_approved',
    locale: 'en',
    subject: 'Your listing has been approved',
    html_body: '<p>Your listing is now active.</p>',
    variables: ['user_name', 'listing_title', 'listing_url'],
    is_active: true,
    created_at: D3,
    updated_at: D3,
    updated_by: null,
  },
  {
    id: 'et-007',
    key: 'listing_approved',
    locale: 'uk',
    subject: 'Ваше оголошення схвалено',
    html_body: '<p>Ваше оголошення тепер активне.</p>',
    variables: ['user_name', 'listing_title', 'listing_url'],
    is_active: true,
    created_at: D3,
    updated_at: D3,
    updated_by: null,
  },
  {
    id: 'et-008',
    key: 'listing_approved',
    locale: 'it',
    subject: 'Il tuo annuncio è stato approvato',
    html_body: '<p>Il tuo annuncio è ora attivo.</p>',
    variables: ['user_name', 'listing_title', 'listing_url'],
    is_active: true,
    created_at: D3,
    updated_at: D3,
    updated_by: null,
  },
]

// ── AdminListing fixtures ─────────────────────────────────────────────────────

export const FIXTURE_LISTINGS: AdminListing[] = [
  {
    id: 'lst-001',
    public_id: 1001,
    title: '3+1 apartament në qendër të Tiranës — kati i 5-të, pamje panoramike',
    status: 'active',
    is_premium: true,
    listing_type: 'sale',
    property_type: 'apartment',
    price: 95000,
    currency: 'EUR',
    slug: 'apartament-3-1-tirane-qender-1001',
    created_at: D1,
    expires_at: FIXTURE_EXPIRES_VALID,
    owner: { name: 'Arben Krasniqi' },
  },
  {
    id: 'lst-002',
    public_id: 1002,
    title: 'Shtëpi 250 m² me kopsht — Kombinat, Tirana',
    status: 'pending',
    is_premium: false,
    listing_type: 'sale',
    property_type: 'house',
    price: 180000,
    currency: 'EUR',
    slug: 'shtepi-250m2-kombinat-1002',
    created_at: D2,
    expires_at: null,
    owner: { name: 'Oksana Petrenko' },
  },
  {
    id: 'lst-003',
    public_id: 1003,
    title: 'Lokal tregtar 120 m² — Rruga e Kavajës',
    status: 'inactive',
    is_premium: false,
    listing_type: 'rent',
    property_type: 'commercial',
    price: 1200,
    currency: 'EUR',
    slug: 'lokal-tregtar-120m2-kavajes-1003',
    created_at: D3,
    expires_at: null,
    owner: { name: 'Marco Rossi' },
  },
  {
    id: 'lst-004',
    public_id: 1004,
    title: 'Apartament 2+1 — Durrës, pranë bregdetit',
    status: 'sold',
    is_premium: false,
    listing_type: 'sale',
    property_type: 'apartment',
    price: 62000,
    currency: 'EUR',
    slug: 'apartament-2-1-durres-bregdet-1004',
    created_at: D4,
    expires_at: FIXTURE_EXPIRES_PAST,
    owner: { name: 'Arben Krasniqi' },
  },
  {
    id: 'lst-005',
    public_id: 1005,
    title: 'Tokë 500 m² — Vlorë, zonë rezidenciale me leje ndërtimi',
    status: 'archived',
    is_premium: false,
    listing_type: 'sale',
    property_type: 'land',
    price: 45000,
    currency: 'EUR',
    slug: 'toke-500m2-vlore-rezidenciale-1005',
    created_at: D5,
    expires_at: null,
    owner: null,
  },
]

// ── AdminUser fixtures ────────────────────────────────────────────────────────

export const FIXTURE_USERS: AdminUser[] = [
  {
    id: 'usr-001',
    public_id: 101,
    name: 'Arben',
    last_name: 'Krasniqi',
    phone: '+355691234567',
    role: 'agent' as UserRole,
    user_type: 'agent' as UserType,
    is_verified: true,
    company_name: 'Tirana Real Estate Group',
    status: 'active' as UserStatus,
    location_request: null,
    created_at: D1,
    last_seen_at: D5,
    avatar_url: null,
  },
  {
    id: 'usr-002',
    public_id: 102,
    name: 'Oksana',
    last_name: 'Petrenko',
    phone: '+380509876543',
    role: 'user' as UserRole,
    user_type: 'private' as UserType,
    is_verified: false,
    company_name: null,
    status: 'active' as UserStatus,
    location_request: { city: 'Tirana' },
    created_at: D2,
    last_seen_at: D4,
    avatar_url: null,
  },
  {
    id: 'usr-003',
    public_id: 103,
    name: 'Marco',
    last_name: 'Rossi',
    phone: null,
    role: 'moderator' as UserRole,
    user_type: 'private' as UserType,
    is_verified: false,
    company_name: null,
    status: 'active' as UserStatus,
    location_request: null,
    created_at: D3,
    last_seen_at: D3,
    avatar_url: null,
  },
  {
    id: 'usr-004',
    public_id: 104,
    name: 'Gentiana',
    last_name: 'Hoxha',
    phone: '+355695557777',
    role: 'user' as UserRole,
    user_type: 'private' as UserType,
    is_verified: false,
    company_name: null,
    status: 'blocked' as UserStatus,
    location_request: null,
    created_at: D4,
    last_seen_at: null,
    avatar_url: null,
  },
]

export const FIXTURE_VERIFIED_AGENTS: VerifiedAgent[] = [
  { id: 'usr-001', name: 'Arben Krasniqi', company_name: 'Tirana Real Estate Group', created_at: D1 },
]

// ── SupportTicketRow fixtures ─────────────────────────────────────────────────

export const FIXTURE_TICKETS: SupportTicketRow[] = [
  {
    id: 'tkt-001',
    subject: 'Nuk mund të redaktoj njoftimin pas publikimit',
    status: 'open' as TicketStatus,
    ticket_type: 'support',
    complaint_type: null,
    reason: null,
    assigned_to: null,
    created_at: D1,
    updated_at: D2,
    reporter: { id: 'usr-002', name: 'Oksana Petrenko' },
    reported: null,
    created_by_admin: null,
  },
  {
    id: 'tkt-002',
    subject: 'Ankesë për foto false të pronës',
    status: 'in_progress' as TicketStatus,
    ticket_type: 'user_complaint',
    complaint_type: 'fake_listing_or_profile' as ComplaintType,
    reason: null,
    assigned_to: 'usr-003',
    created_at: D2,
    updated_at: D3,
    reporter: { id: 'usr-004', name: 'Gentiana Hoxha' },
    reported: { id: 'usr-001', name: 'Arben Krasniqi' },
    created_by_admin: null,
  },
  {
    id: 'tkt-003',
    subject: 'Disputa pagese për depozitën e qirasë',
    status: 'resolved' as TicketStatus,
    ticket_type: 'support',
    complaint_type: null,
    reason: null,
    assigned_to: null,
    created_at: D3,
    updated_at: D4,
    reporter: { id: 'usr-002', name: 'Oksana Petrenko' },
    reported: null,
    created_by_admin: null,
  },
]

export const FIXTURE_TICKET_EVENTS: SupportTicketEventRow[] = [
  {
    id: 'ev-001',
    ticket_id: 'tkt-002',
    actor_user_id: 'usr-003',
    actor_role: 'moderator',
    event_type: 'status_change',
    old_status: 'open',
    new_status: 'in_progress',
    note: null,
    created_at: D3,
    actor: { name: 'Marco Rossi' },
  },
]

// ── AllSettings fixture ───────────────────────────────────────────────────────

/** Task 989: one value per key of the settings form (`SETTINGS_FORM_KEYS`); the contacts and the footer switches are on the Footer page (`FIXTURE_FOOTER_SHARED`) */
export const FIXTURE_SETTINGS: AllSettings = {
  site_name: 'Lero.al',
  logo_url: 'https://res.cloudinary.com/lero/image/upload/v1/Lero/logo.svg',
  favicon_url: 'https://res.cloudinary.com/lero/image/upload/v1/Lero/favicon.png',
  meta_title_sq: 'Lero.al — Imobiliare në Shqipëri',
  meta_title_en: 'Lero.al — Real estate in Albania',
  meta_title_uk: '',
  meta_title_it: '',
  meta_desc_sq: 'Gjeni shtëpinë tuaj të ëndrrave në Shqipëri.',
  meta_desc_en: '',
  meta_desc_uk: '',
  meta_desc_it: '',
  og_image: '',
  archived_noindex_days: '90',
  default_locale: 'sq',
}

/** Task 989: the shared block of the Footer page — the phone on, the support e-mail off, the sales e-mail empty, the text switch absent (on) */
export const FIXTURE_FOOTER_SHARED: Record<string, string> = {
  contact_phone: '+355 69 123 4567',
  contact_email: 'support@lero.al',
  contact_email_sales: '',
  footer_show_phone: 'true',
  footer_show_email_support: 'false',
}

/** Task 989: the four language rows of the Footer page; the social list (one for all languages) is read from the `sq` row */
export const FIXTURE_FOOTER_ROWS: Record<string, SiteFooter> = Object.fromEntries((['sq', 'en', 'uk', 'it'] as const).map((locale) => [locale, {
  locale,
  brand_title: 'Lero.al',
  tagline: { sq: 'Tregu kryesor i pasurive të paluajtshme në Shqipëri.', en: 'The leading real estate marketplace in Albania.', uk: 'Головний ринок нерухомості Албанії.', it: 'Il principale mercato immobiliare in Albania.' }[locale],
  nav_section_title: '',
  nav_links: [{ id: `${locale}-nav-1`, label: 'Listings', url: '/listings', enabled: true, order: 0 }],
  info_section_title: '',
  info_links: [{ id: `${locale}-info-1`, label: 'About', url: '/about', enabled: true, order: 0 }, { id: `${locale}-info-2`, label: 'Draft', url: '/not-a-page', enabled: false, order: 1 }],
  social_section_title: '',
  social_links: [
    { id: 'social-1', label: 'Facebook', url: 'https://www.facebook.com/lero.al', enabled: true, order: 0 },
    { id: 'social-2', label: 'Instagram', url: 'https://www.instagram.com/lero.al', enabled: false, order: 1 },
  ],
  copyright_template: '© {year} Lero.al',
  updated_at: '2026-11-27T10:00:00Z',
  updated_by: null,
} as SiteFooter]))

// ── AdminUserProfile fixtures ─────────────────────────────────────────────────

export const FIXTURE_PROFILE_USER = {
  id: 'usr-001',
  public_id: 101,
  name: 'Arben',
  last_name: 'Krasniqi',
  phone: '+355691234567',
  whatsapp: null,
  avatar_url: null,
  role: 'agent' as UserRole,
  user_type: 'agent' as UserType,
  status: 'active' as UserStatus,
  block_reason: null,
  suspended_until: null,
  company_name: 'Tirana Real Estate Group',
  company_logo_url: null,
  company_id: 'co-001',
  website: null,
  is_verified: true,
  social_provider: null,
  location_id: null,
  position: null,
  year_started: null,
  deleted_at: null,
  location_request: null,
  preferred_currency: 'EUR',
  pending_email: null,
  last_seen_at: D5,
  inactivity_warning_sent_at: null,
  preferred_locale: 'sq',
  created_at: D1,
  location: null,
}

export const FIXTURE_CHANGE_LOG: UserChangeLog[] = [
  {
    id: 'chg-001',
    user_id: 'usr-001',
    changed_by: 'usr-admin',
    field_name: 'profile_type',
    old_value: 'private',
    new_value: 'agent',
    changed_at: D3,
  },
]

export const FIXTURE_STATUS_HISTORY: UserStatusHistory[] = [
  {
    id: 'sth-001',
    user_id: 'usr-001',
    old_status: 'active',
    new_status: 'inactive',
    reason: 'Requested by user',
    changed_by: 'usr-admin',
    changed_at: D4,
  },
  {
    id: 'sth-002',
    user_id: 'usr-001',
    old_status: 'inactive',
    new_status: 'active',
    reason: null,
    changed_by: 'usr-admin',
    changed_at: D5,
  },
]

export const FIXTURE_CITIES = [
  { id: 1, name_al: 'Tirana', region_id: 1 },
  { id: 2, name_al: 'Durrës', region_id: 2 },
  { id: 3, name_al: 'Vlorë', region_id: 3 },
]

export const FIXTURE_REGIONS = [
  { id: 1, name_al: 'Qarku i Tiranës' },
  { id: 2, name_al: 'Qarku i Durrësit' },
  { id: 3, name_al: 'Qarku i Vlorës' },
]

// Task 893 — AdminUserProfileView fixtures, derived from FIXTURE_PROFILE_USER (frozen dates, no wall clock).
export const FIXTURE_PROFILE_LOCATION = {
  id: 1,
  name_al: 'Tirana',
  region_id: 1,
  parent: { id: 1, name_al: 'Qarku i Tiranës' },
}

export const FIXTURE_PROFILE_USER_PRIVATE = {
  ...FIXTURE_PROFILE_USER,
  role: 'user' as UserRole,
  user_type: 'private' as UserType,
  company_name: null,
  is_verified: false,
  location_id: 1,
  location: FIXTURE_PROFILE_LOCATION,
}

export const FIXTURE_PROFILE_USER_AGENT = {
  ...FIXTURE_PROFILE_USER,
  website: 'https://tirana-realestate.example',
  position: 'Broker',
  year_started: 2015,
  location_id: 1,
  location: FIXTURE_PROFILE_LOCATION,
}

export const FIXTURE_PROFILE_USER_BLOCKED = {
  ...FIXTURE_PROFILE_USER_PRIVATE,
  status: 'blocked' as UserStatus,
  block_reason: 'Repeated policy violations',
  suspended_until: '2026-12-31',
}

export const FIXTURE_PROFILE_USER_LOCATION_REQUEST = {
  ...FIXTURE_PROFILE_USER_PRIVATE,
  location_id: null,
  location: null,
  location_request: { city: 'Shkodër', region: 'Qarku i Shkodrës' },
}

// ── Inquiries (Task 894) ───────────────────────────────────────────────────────

export const FIXTURE_INQUIRIES: InquiryRow[] = [
  {
    id: 'inq-1',
    created_at: '2026-09-28T10:30:00Z',
    topic: 'sales',
    custom_subject: null,
    name: 'Blerina Hoxha',
    email: 'blerina.hoxha@example.com',
    message: 'Hello,\nI would like to promote three listings in Tiranë.\nWhich package do you recommend?',
    target_mailbox: 'sales@lero.al',
    status: 'new',
    reply_count: 0,
    handled_at: null,
  },
  {
    id: 'inq-2',
    created_at: '2026-09-27T08:00:00Z',
    topic: 'other',
    custom_subject: 'Invoice for the October promotion package',
    name: 'Agim Krasniqi',
    email: 'agim.krasniqi@example.com',
    message: 'Please send the invoice to our company address.',
    target_mailbox: 'sales@lero.al',
    status: 'in_progress',
    reply_count: 2,
    handled_at: null,
  },
  {
    id: 'inq-3',
    created_at: '2026-09-20T12:00:00Z',
    topic: 'partnership',
    custom_subject: null,
    name: 'Fatmir Gashi',
    email: 'fatmir.gashi@example.com',
    message: 'We run a notary office and would like to partner with Lero.al.',
    target_mailbox: 'sales@lero.al',
    status: 'closed',
    reply_count: 1,
    handled_at: '2026-09-21T09:00:00Z',
  },
]

export const FIXTURE_INQUIRY_REPLIES: ReplyRow[] = [
  {
    id: 'rep-1',
    inquiry_id: 'inq-2',
    body: 'Thank you for your message. We will prepare the invoice today.',
    created_at: '2026-09-27T09:15:00Z',
    replied_by: 'u-admin',
    replier: { name: 'Elira Dervishi' },
  },
  {
    id: 'rep-2',
    inquiry_id: 'inq-2',
    body: 'The invoice is attached.\nPlease confirm the company address.',
    created_at: '2026-09-27T14:40:00Z',
    replied_by: 'u-admin',
    replier: null,
  },
]

// ── Task 1044: an inquiry received by mail, with attachment names and a customer's answer (labelled fixture data) ──

export const FIXTURE_EMAIL_INQUIRY: InquiryRow = {
  id: 'inq-mail-1',
  created_at: '2026-11-20T09:10:00Z',
  topic: 'other',
  custom_subject: 'Apartament me qira në Tiranë',
  name: 'Ardit Leka',
  email: 'ardit.leka@example.com',
  message: 'Përshëndetje,\nA është ende i lirë apartamenti në rrugën e Durrësit?\nBashkëngjit kontratën time të mëparshme.',
  target_mailbox: 'support@lero.al',
  status: 'new',
  reply_count: 1,
  handled_at: null,
  source: 'email',
  attachments: [
    { filename: 'kontrata-e-meparshme.pdf', size: 248_320, content_type: 'application/pdf' },
    { filename: 'dokument-identifikimi.jpg', size: 1_203_456, content_type: 'image/jpeg' },
  ],
}

export const FIXTURE_EMAIL_INQUIRY_REPLIES: ReplyRow[] = [
  {
    id: 'rep-mail-1',
    inquiry_id: 'inq-mail-1',
    body: 'Faleminderit për mesazhin. Apartamenti është ende i lirë.',
    created_at: '2026-11-20T10:00:00Z',
    replied_by: 'u-admin',
    replier: { name: 'Elira Dervishi' },
    direction: 'outbound',
    from_email: null,
    attachments: [],
  },
  {
    id: 'rep-mail-2',
    inquiry_id: 'inq-mail-1',
    body: 'Shumë mirë. Mund ta shoh nesër në orën 17:00?\nJu dërgoj edhe planimetrinë.',
    created_at: '2026-11-20T11:25:00Z',
    replied_by: null,
    replier: null,
    direction: 'inbound',
    from_email: 'ardit.leka@example.com',
    attachments: [{ filename: 'planimetria.png', size: 512_000, content_type: 'image/png' }],
  },
]

/** a long sender address (Task 1044 Revision 1, F1), to show it wraps inside its row and is never clipped */
const FIXTURE_LONG_SENDER_EMAIL = 'ardit.leka.customer.with.a.very.long.mailbox.name@subdomain.of-a-long-example-domain.com'

/** a 200-character file name without a space (the longest the route keeps), to show it wraps and is never clipped */
export const FIXTURE_LONG_ATTACHMENT_INQUIRY: InquiryRow = {
  ...FIXTURE_EMAIL_INQUIRY,
  id: 'inq-mail-2',
  email: FIXTURE_LONG_SENDER_EMAIL,
  reply_count: 1,
  attachments: [{ filename: `${'kontrata-e-qirase-per-apartamentin-'.repeat(6).slice(0, 196)}.pdf`, size: 96_256, content_type: 'application/pdf' }],
}

/** the customer's answer from the long address (Task 1044 Revision 1, F1) */
export const FIXTURE_LONG_ATTACHMENT_INQUIRY_REPLIES: ReplyRow[] = [
  {
    id: 'rep-mail-3',
    inquiry_id: 'inq-mail-2',
    body: 'Faleminderit. Ju dërgova kontratën edhe një herë.',
    created_at: '2026-11-20T12:05:00Z',
    replied_by: null,
    replier: null,
    direction: 'inbound',
    from_email: FIXTURE_LONG_SENDER_EMAIL,
    attachments: [],
  },
]

// ── Task 1047: an inquiry received by mail whose files are stored in the mail bucket (labelled fixture data) ──

const FIXTURE_STORED_INQUIRY_ID = '6a2f9c41-3d7e-4b58-9c0a-2e4f6b8d1a37'

/** a PNG and a PDF that open in a new tab (`preview`), a DOCX that is downloaded, and a PNG without a name (Review 1, F1: its link reads "Unnamed file") */
export const FIXTURE_STORED_ATTACHMENT_INQUIRY: InquiryRow = {
  ...FIXTURE_EMAIL_INQUIRY,
  id: FIXTURE_STORED_INQUIRY_ID,
  attachments: [
    { filename: 'fotografia-e-sallonit.png', size: 734_208, content_type: 'image/png', key: `mail/${FIXTURE_STORED_INQUIRY_ID}/1b7e4f20-8c3a-4d91-a6f5-0e2c9b8d7a61`, preview: true },
    { filename: 'kontrata-e-meparshme.pdf', size: 248_320, content_type: 'application/pdf', key: `mail/${FIXTURE_STORED_INQUIRY_ID}/2c8f5a31-9d4b-4ea2-b706-1f3d0c9e8b72`, preview: true },
    { filename: 'kerkesa-per-qira.docx', size: 41_984, content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', key: `mail/${FIXTURE_STORED_INQUIRY_ID}/3d9a6b42-0e5c-4fb3-8817-2a4e1d0f9c83`, preview: false },
    { filename: '', size: 18_432, content_type: 'image/png', key: `mail/${FIXTURE_STORED_INQUIRY_ID}/33f886d2-951f-4424-8851-891d8edc3423`, preview: true },
  ],
}

/** a staff reply and the customer's answer with one stored photo */
export const FIXTURE_STORED_ATTACHMENT_INQUIRY_REPLIES: ReplyRow[] = [
  { ...FIXTURE_EMAIL_INQUIRY_REPLIES[0], id: '4e0b7c53-1f6d-4ac4-9928-3b5f2e1a0d94', inquiry_id: FIXTURE_STORED_INQUIRY_ID },
  {
    ...FIXTURE_EMAIL_INQUIRY_REPLIES[1],
    id: '5f1c8d64-2a7e-4bd5-8a39-4c6a3f2b1ea5',
    inquiry_id: FIXTURE_STORED_INQUIRY_ID,
    attachments: [{ filename: 'planimetria.png', size: 512_000, content_type: 'image/png', key: `mail/${FIXTURE_STORED_INQUIRY_ID}/6a2d9e75-3b8f-4ce6-9b4a-5d7b4a3c2fb6`, preview: true }],
  },
]

// ── Task 1193: a received mail whose files were not all kept, one stored file and one file per reason code (labelled fixture data) ──

const FIXTURE_REFUSED_INQUIRY_ID = '8c3d0e65-2b4f-4d96-a1c7-3e5a7f9b2c48'

/** a stored photo, then each reason code once, the last with a 200-character file name without a space (the longest the route keeps) to show the reason wraps under it */
export const FIXTURE_REFUSED_ATTACHMENT_INQUIRY: InquiryRow = {
  ...FIXTURE_EMAIL_INQUIRY,
  id: FIXTURE_REFUSED_INQUIRY_ID,
  attachments: [
    { filename: 'fotografia-e-ballkonit.png', size: 612_352, content_type: 'image/png', key: `mail/${FIXTURE_REFUSED_INQUIRY_ID}/7b4e1a96-3c5d-4f08-b2a9-6d8c0e1f3a54`, preview: true },
    { filename: 'animacion-i-apartamentit.gif', size: 2_516_582, content_type: 'image/gif', refused: 'type_not_allowed' },
    { filename: 'kontrata-e-vjeter.doc', size: 87_040, content_type: 'application/msword', refused: 'office_legacy_or_protected' },
    { filename: 'kerkesa-me-makro.docx', size: 53_248, content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', refused: 'active_content' },
    { filename: 'kontrata-e-mbrojtur.pdf', size: 301_056, content_type: 'application/pdf', refused: 'pdf_protected' },
    { filename: `${'skeda-e-dëmtuar-e-apartamentit-'.repeat(7).slice(0, 196)}.pdf`, size: 4_096, content_type: 'application/pdf', refused: 'unreadable' },
  ],
}

// ── Task 859 additions: /admin/support Views (labelled fixture data) ─────────

export const FIXTURE_SUPPORT_TICKETS_EXTRA: SupportTicketRow[] = [
  {
    id: 'tkt-004',
    subject: 'Fatura e pagesës për paketën Premium nuk u gjenerua pas pagesës së kryer me kartë',
    status: 'open' as TicketStatus,
    ticket_type: 'support',
    complaint_type: null,
    reason: 'Pagesa u debitua dy herë dhe asnjë faturë nuk u dërgua në email.',
    assigned_to: null,
    created_at: D4,
    updated_at: D5,
    reporter: { id: 'usr-005', name: 'Driton Berisha' },
    reported: null,
    created_by_admin: { id: 'usr-003', name: 'Marco Rossi' },
  },
  {
    id: 'tkt-005',
    subject: 'Ankesë për ngacmim në mesazhet private',
    status: 'closed' as TicketStatus,
    ticket_type: 'user_complaint',
    complaint_type: 'harassment_or_abuse' as ComplaintType,
    reason: 'Përdoruesi dërgon mesazhe të përsëritura edhe pas bllokimit.',
    assigned_to: 'usr-003',
    created_at: D3,
    updated_at: D5,
    reporter: { id: 'usr-004', name: 'Gentiana Hoxha' },
    reported: { id: 'usr-006', name: null },
    created_by_admin: null,
  },
]

export const FIXTURE_SUPPORT_TIMELINE_EVENTS: SupportTicketEventRow[] = [
  {
    id: 'ev-s-001',
    ticket_id: 'tkt-002',
    actor_user_id: 'usr-004',
    actor_role: 'user',
    event_type: 'created',
    old_status: null,
    new_status: 'open',
    note: null,
    created_at: D2,
    actor: { name: 'Gentiana Hoxha' },
  },
  {
    id: 'ev-s-002',
    ticket_id: 'tkt-002',
    actor_user_id: 'usr-003',
    actor_role: 'moderator',
    event_type: 'status_changed',
    old_status: 'open',
    new_status: 'in_progress',
    note: 'Po verifikoj fotot me pronarin.',
    created_at: D3,
    actor: { name: 'Marco Rossi' },
  },
]

export const FIXTURE_PICKER_USERS = [
  { id: 'a1a1a1a1-0000-0000-0000-000000000001', name: 'Agim', last_name: 'Krasniqi', phone: '+355691234567', role: 'agent', status: 'active', company_name: 'Tirana Real Estate Group' },
  { id: 'b2b2b2b2-0000-0000-0000-000000000002', name: 'Blerina', last_name: 'Hoxha', phone: null, role: 'user', status: 'blocked', company_name: null },
  { id: 'c3c3c3c3-0000-0000-0000-000000000003', name: 'Driton', last_name: 'Berisha', phone: '+355697654321', role: 'moderator', status: 'inactive', company_name: 'Berisha Real Estate' },
]

// ── Location fixtures (Task 1152) ─────────────────────────────────────────────
// The /admin/locations list and form: a region, two cities (one featured, one with its image), a village and a district.
// The village carries the longest name of the four locales, so the wrapping of a long name is rendered.

export const FIXTURE_LOCATIONS: Location[] = [
  { id: 1, name_al: 'Qarku i Tiranës', name_en: 'Tirana County', name_uk: 'Область Тирана', name_it: 'Prefettura di Tirana', type: 'region', slug: 'qarku-i-tiranes', parent_id: null, image_url: null, is_featured: false, display_order: 99 },
  { id: 2, name_al: 'Tirana', name_en: 'Tirana', name_uk: 'Тирана', name_it: 'Tirana', type: 'city', slug: 'tirana', parent_id: 1, image_url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', is_featured: true, display_order: 1 },
  { id: 3, name_al: 'Durrës', name_en: 'Durres', name_uk: null, name_it: null, type: 'city', slug: 'durres', parent_id: null, image_url: null, is_featured: false, display_order: 2 },
  { id: 4, name_al: 'Fshati Shën Gjergj i Malësisë së Madhe', name_en: 'Saint George Village of Malësia e Madhe', name_uk: 'Село Святого Георгія у Великій Малесії', name_it: 'Villaggio di San Giorgio della Grande Malësia', type: 'village', slug: 'fshati-shen-gjergj', parent_id: 1, image_url: null, is_featured: false, display_order: 99 },
  { id: 5, name_al: 'Blloku', name_en: null, name_uk: null, name_it: null, type: 'district', slug: 'blloku', parent_id: 2, image_url: null, is_featured: false, display_order: 99 },
]
