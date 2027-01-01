// ── AppImage internal configuration ──────────────────────────────────────────
//
// This file is an implementation detail of AppImage.tsx.
// Do NOT import from this file outside of:
//   src/design-system/media/AppImage.tsx
//   src/design-system/media/useAdaptiveImageConfig.ts
//
// To add a new image variant: add an entry to VARIANTS below.
// To add a new grid layout context: see src/lib/imageDelivery.ts.
//
// Task 763 (Sprint 63 Phase 1): `containerClass`/`imageClass`/`hoverClass` are CSS Module class
// names from AppImage.module.css, not Tailwind utility strings — see that file's header for the
// I1-extracted source of every declaration.
// Task 763 Revision 1: the CSS Module class names below are role names (`.frame`, `.frameRatio4x3`,
// etc.), not the utility-shaped names (`.relative`, `.aspect4x3`, etc.) the original submission
// used — see AppImage.module.css's header for the full rename mapping. No declaration changed.
// Task 764: `listing`'s `hoverClass` (formerly the one exception, a literal Tailwind
// `'group-hover:scale-105'` string) is REMOVED, not migrated. Its effect is folded into
// `MantineListingCardPattern.module.css`'s `.cardGrid:hover .imageSection img` rule instead —
// see that file's header for the fold rationale and the measured 1.1025 product. `hoverClass`
// stays on `VariantConfig` as an API (`gallery-main`/`gallery-side` still use it via
// `styles.hoverBrightness`); `listing` simply no longer sets it.

import type { MantineThemeOther } from '@mantine/core'
import { cn } from '@/lib/utils'
import { r2ThumbUrl } from '@/lib/uploads/imageUrl'
import styles from './AppImage.module.css'

export type ImageVariant =
  | 'listing'
  | 'listing-thumb'
  | 'gallery-main'
  | 'gallery-side'
  | 'gallery-strip'
  | 'lightbox'
  | 'preview'
  | 'upload'
  | 'avatar'
  | 'brand-logo'

export interface SrcsetEntry {
  w: number
  h?: number
}

export interface VariantConfig {
  containerClass: string
  /** object-fit class only — no hover effects. */
  imageClass: string
  /** Hover-effect classes applied only on medium/high performance tier. */
  hoverClass?: string
  /** sizes attribute — listing variant uses LISTING_LAYOUT_SIZES['default'] as fallback. */
  sizes: string
  /** Full Cloudinary transform for the main src (fallback for browsers without srcset). */
  cloudinaryTransform: string
  /** Cloudinary transform base for srcset entries — no w/h, no dpr_auto. */
  srcsetBase: string
  /** Width (and optional height) candidates. Covers 1× and 2× DPR range. */
  srcsetEntries: SrcsetEntry[]
  /** Whether to show the LQIP blur background while the main image loads. */
  useLqip: boolean
  /**
   * Task 886 R21: whether the frame shows the canonical `MediaPlaceholder` when there is no `src`
   * or the image fails to load. `false` for the form/management variants (`preview`, `upload`,
   * `avatar`), which own their own empty state.
   */
  placeholder: boolean
  /** Theme icon-size key for the placeholder glyph (`theme.other.iconSize`). */
  placeholderIconSize: keyof MantineThemeOther['iconSize']
}

// ── Variant taxonomy ──────────────────────────────────────────────────────────
//
// Self-contained — variant owns its aspect-ratio container; no external sizing
//                  wrapper needed. Zero CLS guaranteed by the internal container.
//   listing       aspect-[4/3]   real estate card image
//   preview       aspect-[16/9]  listing create/edit form preview
//   upload        aspect-[4/3]   upload management grid thumbnail
//   avatar        aspect-square  circular user avatar
//
// Fill-parent — variant fills a caller-sized container; the caller provides
//               a defined height (px-based, grid-track, or flex-stretch).
//   listing-thumb horizontal card / cabinet row (caller sets h-*)
//   gallery-main  main gallery hero (caller is grid cell)
//   gallery-side  gallery side cell (caller is grid cell)
//   gallery-strip lightbox bottom strip (caller is button w-20 h-14)
//   lightbox      lightbox full screen (caller is max-h-[85vh] container)
//
// Natural width — the image keeps its own aspect ratio inside a caller-sized height.
//   brand-logo    the saved site logo in the header, the footer and the admin (Task 989; caller sets the height
//                 `theme.other.boxSize.siteLogo`, 28px); Cloudinary fits it into 84px of
//                 height (3× DPR) and keeps its width; no srcset (the width is the logo's own)

export const VARIANTS: Record<ImageVariant, VariantConfig> = {
  'brand-logo': {
    containerClass: cn(styles.frame, styles.frameLogo),
    imageClass: styles.logoImage,
    sizes: '240px',
    cloudinaryTransform: 'h_84,c_fit,f_auto,q_auto',
    srcsetBase: 'c_fit,f_auto,q_auto',
    srcsetEntries: [],
    useLqip: false,
    placeholder: false,
    placeholderIconSize: 'standard',
  },
  listing: {
    containerClass: cn(styles.frame, styles.frameRatio4x3, styles.frameWidth, styles.frameClip, styles.framePlaceholder),
    imageClass: styles.fitCover,
    sizes: '(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw',
    cloudinaryTransform: 'w_800,h_600,c_fill,g_auto,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,g_auto,f_auto,q_auto',
    srcsetEntries: [
      { w: 400, h: 300 },
      { w: 640, h: 480 },
      { w: 800, h: 600 },
    ],
    useLqip: true,
    placeholder: true,
    placeholderIconSize: 'prominent',
  },
  preview: {
    containerClass: cn(styles.frame, styles.frameRatio16x9, styles.frameWidth, styles.frameClip, styles.framePlaceholder),
    imageClass: styles.fitCover,
    sizes: '(min-width: 768px) 50vw, 100vw',
    cloudinaryTransform: 'w_800,h_450,c_fill,g_auto,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,g_auto,f_auto,q_auto',
    srcsetEntries: [
      { w: 640, h: 360 },
      { w: 800, h: 450 },
    ],
    useLqip: true,
    placeholder: false,
    placeholderIconSize: 'prominent',
  },
  upload: {
    containerClass: cn(styles.frame, styles.frameRatio4x3, styles.frameWidth, styles.frameClip, styles.framePlaceholder),
    imageClass: styles.fitCover,
    sizes: '(min-width: 768px) 25vw, (min-width: 640px) 33vw, 50vw',
    cloudinaryTransform: 'w_400,h_300,c_fill,g_auto,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,g_auto,f_auto,q_auto',
    srcsetEntries: [
      { w: 200, h: 150 },
      { w: 400, h: 300 },
    ],
    useLqip: true,
    placeholder: false,
    placeholderIconSize: 'prominent',
  },
  avatar: {
    containerClass: cn(styles.frame, styles.frameRatioSquare, styles.frameWidth, styles.frameClip, styles.frameCircle, styles.framePlaceholder),
    imageClass: styles.fitCover,
    sizes: '96px',
    cloudinaryTransform: 'w_192,h_192,c_fill,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,f_auto,q_auto',
    srcsetEntries: [
      { w: 96, h: 96 },
      { w: 192, h: 192 },
    ],
    useLqip: false,
    placeholder: false,
    placeholderIconSize: 'standard',
  },
  'listing-thumb': {
    containerClass: cn(styles.frame, styles.frameFill, styles.frameClip),
    imageClass: styles.fitCover,
    sizes: '(min-width: 640px) 176px, 128px',
    cloudinaryTransform: 'w_400,h_300,c_fill,g_auto,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,g_auto,f_auto,q_auto',
    srcsetEntries: [
      { w: 256, h: 192 },
      { w: 352, h: 264 },
      { w: 400, h: 300 },
    ],
    useLqip: true,
    placeholder: true,
    placeholderIconSize: 'decorative',
  },
  'gallery-main': {
    containerClass: cn(styles.frame, styles.frameFill, styles.frameClip),
    imageClass: styles.fitCover,
    hoverClass: styles.hoverBrightness,
    sizes: '(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 34vw',
    cloudinaryTransform: 'w_1200,h_675,c_fill,g_auto,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,g_auto,f_auto,q_auto',
    // Heights cap the download size to the gallery container's visible area
    // (mobile h-[340px], desktop h-[500px]) using a 16:9 ratio maximum.
    // Without heights, Cloudinary serves full-ratio tall images even when the
    // container clips them — wasting bandwidth on invisible pixels.
    srcsetEntries: [
      { w: 640,  h: 360 },
      { w: 960,  h: 540 },
      { w: 1200, h: 675 },
      { w: 1600, h: 900 },
    ],
    useLqip: true,
    placeholder: true,
    placeholderIconSize: 'hero',
  },
  'gallery-side': {
    containerClass: cn(styles.frame, styles.frameFill, styles.frameClip),
    imageClass: styles.fitCover,
    hoverClass: styles.hoverBrightness,
    sizes: '25vw',
    cloudinaryTransform: 'w_400,h_300,c_fill,g_auto,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,g_auto,f_auto,q_auto',
    srcsetEntries: [
      { w: 320, h: 200 },
      { w: 480, h: 300 },
      { w: 640, h: 400 },
    ],
    useLqip: true,
    placeholder: true,
    placeholderIconSize: 'prominent',
  },
  'gallery-strip': {
    containerClass: cn(styles.frame, styles.frameFill, styles.frameClip),
    imageClass: styles.fitCover,
    sizes: '80px',
    cloudinaryTransform: 'w_160,h_112,c_fill,f_auto,q_auto,dpr_auto',
    srcsetBase: 'c_fill,f_auto,q_auto',
    srcsetEntries: [
      { w: 80, h: 56 },
      { w: 160, h: 112 },
    ],
    useLqip: false,
    placeholder: true,
    placeholderIconSize: 'decorative',
  },
  lightbox: {
    // Task 886 R43: `frameClip` like every other photo-filling variant, so the frame clips whatever it holds.
    containerClass: cn(styles.frame, styles.frameFill, styles.frameClip),
    imageClass: styles.fitContain,
    sizes: '(max-width: 768px) 100vw, 90vw',
    cloudinaryTransform: 'w_1920,f_auto,q_auto,dpr_auto',
    srcsetBase: 'f_auto,q_auto',
    srcsetEntries: [
      { w: 1200 },
      { w: 1600 },
      { w: 1920 },
    ],
    useLqip: false,
    placeholder: true,
    placeholderIconSize: 'hero',
  },
}

// ── Cloudinary URL builders ───────────────────────────────────────────────────
// These functions are the ONLY permitted place to construct Cloudinary URLs.
// Never inline Cloudinary transform strings in component code.

const UPLOAD_MARKER = '/upload/'
const CLOUDINARY_DELIVERY_HOST = 'res.cloudinary.com'

/**
 * Is this address a Cloudinary delivery address? Exactly https on the host res.cloudinary.com, read from the parsed URL: a text that merely CONTAINS the host name
 * (in a path, a longer host, a user-info part, a query) is not one (Task 951 AC5, CodeQL js/incomplete-url-substring-sanitization).
 */
export function isCloudinaryDeliveryUrl(src: string): boolean {
  try {
    const url = new URL(src)
    return url.protocol === 'https:' && url.hostname === CLOUDINARY_DELIVERY_HOST && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

/**
 * The value for an <img src>, or undefined when it is not safe to render: only https:, blob:, data:image/ and a root-relative /path pass. Everything else (javascript:,
 * data:text/html, http:, a protocol-relative //host, a relative path) gives undefined, and the element then has no src attribute (Task 951 AC7, CodeQL js/xss-through-dom).
 */
export function safeImageSrc(src: string | null | undefined): string | undefined {
  if (typeof src !== 'string' || src === '') return undefined
  // a root-relative path: one leading slash, and not "//host" or "/\host", which browsers read as another host
  if (src.startsWith('/')) return src.startsWith('//') || src.startsWith('/\\') ? undefined : src
  let url: URL
  try {
    url = new URL(src)
  } catch {
    return undefined
  }
  if (url.protocol === 'https:' || url.protocol === 'blob:') return src
  if (url.protocol === 'data:' && src.startsWith('data:image/')) return src
  return undefined
}

// ── R2 listing photos (Task 1038) ─────────────────────────────────────────────
// A photo on the platform's media host has two objects, `full` (1920 px) and `thumb` (640 px), made by the browser before the upload; there is no transformation service. The variant is
// not known to `insertTransform` / `buildSrcset`, only what it asks for: a variant whose largest requested width is at most `R2_THUMB_MAX_WIDTH` (the cards, the form tiles, the strip)
// renders `thumb`; a wider one (the gallery, the lightbox) renders `full` and gets a `srcset` of `thumb 640w, full 1920w`.

/** the widest request a `thumb` object (640 px) serves: the card variants ask for 800 px at most, the gallery for 1200 px and more */
const R2_THUMB_MAX_WIDTH = 800

/** the width a Cloudinary transformation string asks for (`w_800,h_600,...`), or null */
function requestedWidth(transform: string): number | null {
  const match = /(?:^|,)w_(\d+)(?:,|$)/.exec(transform)
  return match ? Number(match[1]) : null
}

/** `thumb 640w, full 1920w` for the address of an R2 listing photo's `full` object, or null when the address is not one */
export function r2GallerySrcset(src: string): string | null {
  const thumb = r2ThumbUrl(src)
  return thumb === null ? null : `${thumb} 640w, ${src} 1920w`
}

export function insertTransform(src: string, transform: string): string {
  const thumb = r2ThumbUrl(src)
  if (thumb !== null) {
    const width = requestedWidth(transform)
    return width !== null && width <= R2_THUMB_MAX_WIDTH ? thumb : src
  }
  if (!transform || !isCloudinaryDeliveryUrl(src)) return src
  const idx = src.indexOf(UPLOAD_MARKER)
  if (idx === -1) return src
  const at = idx + UPLOAD_MARKER.length
  return src.slice(0, at) + transform + '/' + src.slice(at)
}

export function buildSrcset(src: string, base: string, entries: SrcsetEntry[]): string {
  const gallery = r2GallerySrcset(src)
  if (gallery !== null) return entries.length > 0 && Math.max(...entries.map((entry) => entry.w)) > R2_THUMB_MAX_WIDTH ? gallery : ''
  if (!isCloudinaryDeliveryUrl(src)) return ''
  return entries
    .map(({ w, h }) => {
      const dims = h !== undefined ? `w_${w},h_${h}` : `w_${w}`
      return `${insertTransform(src, `${dims},${base}`)} ${w}w`
    })
    .join(', ')
}

// ── LQIP blur placeholder ─────────────────────────────────────────────────────
//
// Cloudinary src  → tiny Cloudinary URL (w_20,q_1) served as container
//                   background-image while the main <img> loads. ~200 bytes,
//                   HTTP/2 multiplexed, CDN-cached. Shows blurred content.
// Other src       → STATIC_BLUR: a 4×3 slate-200 SVG, encoded as data URI.
//                   Zero HTTP requests; consistent neutral placeholder.

export const STATIC_BLUR: string = (() => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect fill="#e2e8f0" width="4" height="3"/></svg>'
  try {
    const b64 =
      typeof globalThis.btoa === 'function'
        ? globalThis.btoa(svg)
        : Buffer.from(svg).toString('base64')
    return `data:image/svg+xml;base64,${b64}`
  } catch {
    return ''
  }
})()

export function buildBlurUrl(src: string): string {
  if (!isCloudinaryDeliveryUrl(src)) return STATIC_BLUR
  const idx = src.indexOf(UPLOAD_MARKER)
  if (idx === -1) return STATIC_BLUR
  const at = idx + UPLOAD_MARKER.length
  return src.slice(0, at) + 'w_20,h_20,c_fill,f_auto,q_1' + '/' + src.slice(at)
}
