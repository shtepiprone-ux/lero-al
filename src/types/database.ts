export type UserRole = 'admin' | 'moderator' | 'agent' | 'user'
export type UserType = 'private' | 'agent' | 'developer'
export type UserStatus = 'active' | 'blocked' | 'inactive'
export type PreferredCurrency = string

export interface LocationRequest {
  city: string
  region?: string
}

export interface UserChangeLog {
  id: string
  user_id: string
  changed_by: string | null
  field_name: string
  old_value: string | null
  new_value: string | null
  changed_at: string
}

export type LandLegalStatus = 'agricultural' | 'urban' | 'forest' | 'pasture'
export type LandZoning = 'residential' | 'commercial' | 'tourism' | 'industrial' | 'mixed_use'
export type LandDevelopmentPotential = 'buildable' | 'change_of_use_required' | 'non_buildable'

export type ListingType = 'sale' | 'rent'
export type PropertyType = 'apartment' | 'house' | 'room' | 'land' | 'commercial' | 'office' | 'garage' | 'parking' | 'warehouse' | 'other'

export interface DBPropertyType {
  id: number
  slug: string
  name_sq: string
  name_en: string
  name_uk: string
  name_it: string
  is_active: boolean
  sort_order: number
  created_at: string
  updated_at: string
}
export type ListingCondition = 'new_build' | 'good' | 'needs_repair' | 'needs_renovation' | 'under_construction'
export type WallType = 'brick' | 'concrete' | 'panel' | 'wood' | 'other'
/** The kind of parking a listing has (Task 957 Revision 3, owner decision O1001-2): empty means none given. The floor (`parking_floor`) belongs to `underground` only. */
export type ParkingType = 'underground' | 'private_street' | 'city'
export type HeatingType = 'electric' | 'wood' | 'central' | 'gas' | 'none'
export type ListingStatus = 'active' | 'inactive' | 'sold' | 'rented' | 'archived' | 'pending' | 'expired'
export type ListingCurrency = 'ALL' | 'EUR'
export type LocationType = 'region' | 'city' | 'village' | 'district'
export type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed'
export type VerificationStatus = 'pending' | 'approved' | 'rejected'
export type ReportReason = 'spam' | 'fraud' | 'duplicate' | 'wrong_category' | 'offensive' | 'other'
export type ReportStatus = 'pending' | 'reviewed' | 'resolved' | 'dismissed'
export type NotificationType = 'new_message' | 'saved_search_match' | 'listing_status_change' | 'support_reply' | 'listing_expires_soon' | 'agent_verified' | 'marketing' | 'report_outcome' | 'price_change' | 'company_status'
export type ContactStatus = 'new' | 'in_progress' | 'closed'
export type ListingInquiryStatus = 'new' | 'read' | 'archived'

export interface ContactInquiry {
  id: string
  created_at: string
  topic: string
  custom_subject: string | null
  name: string
  email: string
  message: string
  target_mailbox: string
  requester_ip: string | null
  status: ContactStatus
  handled_by: string | null
  handled_at: string | null
  reply_count: number
  /** Task 1044: the contact form, or a mail received at support@ / sales@ */
  source: ContactInquirySource
  /** Task 1044: the Message-ID of the received mail (unique where set) */
  message_id: string | null
  /** Task 1044: names, sizes and declared types of the received mail's attachments; Task 1047: each file's object in the private mail bucket (rows before that task: none) */
  attachments: InquiryAttachment[]
}

export type ContactInquirySource = 'form' | 'email'
export type ContactReplyDirection = 'outbound' | 'inbound'

/** Task 1193: why a received file was not kept (the dialog shows a fixed text for each code) */
export type AttachmentRefusal = 'type_not_allowed' | 'office_legacy_or_protected' | 'active_content' | 'pdf_protected' | 'unreadable'

export interface InquiryAttachment {
  filename: string
  size: number
  /** the type the sender declared, kept as text only */
  content_type: string
  /** Task 1047: the object of the private mail bucket, `mail/<inquiry id>/<uuid v4>`; absent on rows written before that task, and on a file that was not kept (Task 1193) */
  key?: string
  /** Task 1047: true when the bytes are a JPEG, PNG, WebP or PDF, stored inline (opened in a new tab); absent on rows written before that task */
  preview?: boolean
  /** Task 1193: the reason the file was not kept; such a row has no `key`; absent on a stored file and on rows written before that task */
  refused?: AttachmentRefusal
}

export interface ContactInquiryReply {
  id: string
  inquiry_id: string
  /** null for an inbound answer (Task 1044: a check refuses an inbound row with a staff author) */
  replied_by: string | null
  body: string
  created_at: string
  /** Task 1044: a staff reply, or a customer's answer received by mail */
  direction: ContactReplyDirection
  /** Task 1044: the sender of an inbound answer */
  from_email: string | null
  /** Task 1044: the Message-ID of a received answer, or the one Resend gave a staff reply (unique where set) */
  message_id: string | null
  attachments: InquiryAttachment[]
}

export interface ListingInquiry {
  id: string
  listing_id: string
  listing_owner_id: string
  name: string
  email: string
  message: string
  requester_ip: string | null
  status: ListingInquiryStatus
  created_at: string
}

export interface RolePermission {
  role: string
  permission_key: string
  allowed: boolean
  updated_at: string
  updated_by_user_id: string | null
}

export interface RolePermissionEvent {
  id: string
  role: string
  permission_key: string
  old_allowed: boolean | null
  new_allowed: boolean
  actor_user_id: string | null
  created_at: string
  note: string | null
}

export type HistoryClearSource = 'user_change_log' | 'user_status_history'
export type HistoryClearScope = 'row' | 'entity'

export interface HistoryClearEvent {
  id: string
  actor_user_id: string | null
  entity_type: string
  entity_id: string
  history_source: HistoryClearSource
  clear_scope: HistoryClearScope
  cleared_row_ids: string[] | null
  cleared_row_count: number
  metadata: Record<string, unknown> | null
  created_at: string
}

export interface Company {
  id: string
  name: string
  logo_url: string | null
  created_at: string
  /** Task 949: pending, active, verified, rejected, suspended or archived (optional: only the reads that select it carry it) */
  status?: CompanyStatus
  /** Task 994: the company's city; null for the two Verified test companies. A company has no phone (owner, 2026-12-19). `getCompanies` does not select it: a visitor's list needs only the name and the status. */
  location_id?: number | null
}

export type CompanyStatus = 'pending' | 'active' | 'verified' | 'rejected' | 'suspended' | 'archived'

export interface Collection {
  id: string
  user_id: string
  name: string
  created_at: string
  updated_at: string
}

export interface CollectionWithCount extends Collection {
  item_count: number
}

export interface CollectionItem {
  collection_id: string
  listing_id: string
  created_at: string
}

export interface RecentlyViewed {
  id: string
  user_id: string
  listing_id: string
  viewed_at: string
}

export interface User {
  id: string
  public_id: number
  name: string | null
  last_name: string | null
  phone: string | null
  whatsapp: string | null
  avatar_url: string | null
  role: UserRole
  user_type: UserType
  status: UserStatus
  block_reason: string | null
  suspended_until: string | null
  company_name: string | null
  company_logo_url: string | null
  company_id: string | null
  website: string | null
  is_verified: boolean
  social_provider: string | null
  location_id: number | null
  position: string | null
  year_started: number | null
  deleted_at: string | null
  location_request: LocationRequest | null
  preferred_currency: PreferredCurrency
  pending_email: string | null
  last_seen_at: string | null
  inactivity_warning_sent_at: string | null
  preferred_locale: string
  created_at: string
}

export interface UserStatusHistory {
  id: string
  user_id: string
  old_status: string | null
  new_status: string
  reason: string | null
  changed_by: string | null
  changed_at: string
}

export interface EmailChangeToken {
  id: string
  user_id: string
  new_email: string
  token_hash: string
  expires_at: string
  consumed_at: string | null
  created_at: string
}

export interface EmailTemplate {
  id: string
  key: string
  locale: string
  subject: string
  html_body: string
  variables: string[]
  is_active: boolean
  created_at: string
  updated_at: string
  updated_by: string | null
}

export interface Location {
  id: number
  name_al: string
  name_en: string | null
  name_uk: string | null
  name_it: string | null
  slug: string
  type: LocationType
  parent_id: number | null
  region_id: number | null
  lat: number | null
  lng: number | null
  image_url: string | null
  is_featured: boolean
  display_order: number
}

export interface Listing {
  id: string
  public_id: number
  user_id: string
  location_id: number | null
  slug: string
  title: string
  description: string | null
  price: number
  price_old: number | null
  currency: ListingCurrency
  listing_type: ListingType
  property_type: PropertyType
  market_type: string | null
  condition: ListingCondition | null
  wall_type: WallType | null
  heating: HeatingType | null
  parking_type: ParkingType | null
  parking_floor: number | null
  rooms: number | null
  bedrooms: number | null
  bathrooms: number | null
  toilets: number | null
  area_gross: number | null
  area_net: number | null
  floor: number | null
  total_floors: number | null
  multi_storey_building: boolean
  land_legal_status: LandLegalStatus | null
  land_zoning: LandZoning | null
  land_development_potential: LandDevelopmentPotential | null
  offer_type: string | null
  purchase_conditions: string[]
  year_built: number | null
  address: string | null
  lat: number | null
  lng: number | null
  views_count: number
  is_premium: boolean
  premium_until: string | null
  status: ListingStatus
  expires_at: string
  created_at: string
  updated_at: string
  search_vector: unknown | null  // tsvector generated column — never SELECT-projected; filter-only via .textSearch()
}

/** Rows returned by the `public_user_profiles` view (safe column subset — no email/phone/whatsapp digits). */
export interface PublicUserProfile {
  id: string
  name: string | null
  avatar_url: string | null
  user_type: string
  is_verified: boolean
  company_name: string | null
  deleted_at: string | null
  has_phone: boolean
  has_whatsapp: boolean
}

export interface ListingContactEvent {
  id: string
  listing_id: string
  listing_owner_id: string
  actor_user_id: string | null
  actor_ip_hash: string | null
  channel: 'whatsapp'
  source: string
  locale: string | null
  is_owner_click: boolean
  created_at: string
}

// Task 923 R125 — one row per number reveal, service-role-only; never read from the client.
export interface ListingContactReveal {
  id: number
  viewer_id: string
  listing_id: string
  channel: 'call' | 'whatsapp'
  requester_ip: string | null
  created_at: string
}

// Task 849 — service-role-only aggregate; never read from the client.
export interface ListingActivityDaily {
  listing_id: string
  metric_date: string // Europe/Tirane local date, 'YYYY-MM-DD'
  recorded_views: number
  whatsapp_clicks: number
  listing_inquiry_submissions: number
  updated_at: string
  job_version: string
}

export interface ListingActivityRefresh {
  id: number
  ran_at: string
  from_date: string
  to_date: string
  status: 'success' | 'failure'
  rows_written: number | null
  job_version: string
  error: string | null
}

export interface ListingImage {
  id: string
  listing_id: string
  url: string
  order: number
  is_cover: boolean
}

export interface Amenity {
  id: number
  name_al: string
  name_en: string
  category: string
  icon: string | null
}

export interface ListingAmenity {
  listing_id: string
  amenity_id: number
}

export interface ListingView {
  id: string
  listing_id: string
  user_id: string | null
  ip_hash: string
  viewed_at: string
}

export interface Favorite {
  id: string
  user_id: string
  listing_id: string
  created_at: string
}

export interface FavoritePriceAlert {
  user_id: string
  listing_id: string
  last_notified_price: number
  /** the currency of that price; null = not known, so the price job compares nothing with it (Task 1277) */
  last_notified_currency: ListingCurrency | null
  last_notified_at: string
}

export interface SavedSearch {
  id: string
  user_id: string
  name: string
  filters: Record<string, unknown>
  filters_hash: string | null
  notify_email: boolean
  notify_frequency: 'instant' | 'daily' | 'weekly'
  last_checked_at: string | null
  last_viewed_at: string | null
  email_checked_at: string
  new_count: number
  updated_at: string
  created_at: string
}

export interface ListingReport {
  id: string
  listing_id: string
  user_id: string | null
  reason: ReportReason
  comment: string | null
  status: ReportStatus
  created_at: string
}

export interface ReportAction {
  id: string
  report_id: string
  actor_id: string
  actor_role: string
  old_status: string
  new_status: string
  notes: string | null
  created_at: string
}

export type ComplaintType =
  | 'fraud_or_scam'
  | 'fake_listing_or_profile'
  | 'harassment_or_abuse'
  | 'inappropriate_content'
  | 'spam'
  | 'payment_or_deposit_issue'
  | 'duplicate_or_impersonation'
  | 'other'

export interface SupportTicket {
  id: string
  user_id: string
  subject: string
  status: TicketStatus
  assigned_to: string | null
  created_at: string
  // added Task 199 — R.5
  reported_user_id: string | null
  reason: string | null
  created_by_admin_id: string | null
  ticket_type: 'support' | 'user_complaint'
  updated_at: string
  // added Task 314 — complaint classification
  complaint_type: ComplaintType | null
}

export interface SupportTicketEvent {
  id: string
  ticket_id: string
  actor_user_id: string | null
  actor_role: string | null
  event_type: 'created' | 'status_changed' | 'note_added' | 'assigned' | 'updated'
  old_status: string | null
  new_status: string | null
  note: string | null
  created_at: string
}

export interface Notification {
  id: string
  user_id: string
  type: NotificationType
  title: string
  body: string
  link: string | null
  is_read: boolean
  created_at: string
  // added Task 319 — Epic II render-time locale-binding fix
  template_id: string | null
  template_params: Record<string, unknown> | null
}

export interface NotificationSettings {
  id: string
  user_id: string
  new_message: boolean
  saved_search_match: boolean
  listing_status_change: boolean
  support_reply: boolean
  listing_expires_soon: boolean
  marketing: boolean
  channel_email: boolean
  channel_push: boolean
}

export interface CurrencyRate {
  id: number
  from_currency: string
  to_currency: string
  rate: number
  source_url: string
  fetched_at: string
}

export interface DBCurrency {
  id: number
  code: string
  symbol: string
  name_sq: string
  name_en: string
  name_uk: string
  name_it: string
  is_active: boolean
  is_default: boolean
  decimals: number
  created_at: string
  updated_at: string
}

export interface PageLocaleContent {
  title: string
  body: string
}

export interface PageContent {
  sq: PageLocaleContent
  en: PageLocaleContent
  uk: PageLocaleContent
  it: PageLocaleContent
}

export interface Page {
  id: number
  title: string
  slug: string
  content: PageContent | Record<string, unknown>
  is_published: boolean
  updated_by: string | null
  updated_at: string
}

export interface Language {
  id: number
  code: string
  name_native: string
  name_en: string
  is_active: boolean
  is_default: boolean
}

export interface FooterLink {
  id: string
  label: string
  url: string        // relative (/listings) or absolute (https://...)
  enabled: boolean
  order: number
}

export interface SiteFooter {
  locale: string
  brand_title: string
  tagline: string
  nav_section_title: string
  nav_links: FooterLink[]
  info_section_title: string
  info_links: FooterLink[]
  social_section_title: string
  social_links: FooterLink[]
  copyright_template: string  // use {year} as placeholder
  updated_at: string
  updated_by: string | null
}

export interface SiteSetting {
  key: string
  value: string
  updated_at: string
}

export interface VerificationRequest {
  id: string
  user_id: string
  document_url: string
  status: VerificationStatus
  reviewed_by: string | null
  reviewed_at: string | null
  created_at: string
}