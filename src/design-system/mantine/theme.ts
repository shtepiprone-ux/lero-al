import { createElement } from 'react'
import { createTheme, darken, lighten, parseThemeColor, rem, type MantineColorsTuple, type MantineTheme, type ButtonProps, type BadgeProps, type AlertProps, type ProgressProps, type NotificationProps } from '@mantine/core'
import { brand } from '@/design-system/brand'

// Task 775 (D775-C = C1) — native Mantine typing for the two additive spacing keys below.
// MantineThemeSizesOverride lists ALL seven keys (not just the two new ones): omitting a default
// would retype theme.spacing for every existing consumer in src/ (§3.3c). The `(string & {})`
// escape hatch in Mantine's own _MantineSpacing type still accepts a mistyped key silently (it is
// NOT typo-proof) — AC12's rendered assertion is the actual guard, not this augmentation.
declare module '@mantine/core' {
  export interface MantineThemeSizesOverride {
    // Task 784 Revision 3 (D69-18) — three additive sub-`xs` rungs (`micro`/`tight`/`compact`),
    // each migrated exactly once from the pre-D69-16 source recorded in
    // docs/sessions/2026-09-04-task784-zero-raw-design-dimensions-scope-mode.md §4/§14.3: `micro`
    // = 2px (0.125rem), `tight` = 4px (0.25rem), `compact` = 6px (0.375rem) — the three distinct
    // below-8px values measured across the scoped compact-gap inventory. Ascending order by pixel
    // value, same naming convention as the existing `2xl`/`3xl` upper rungs.
    spacing: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | 'micro' | 'tight' | 'compact', string>
    // Task 784 Revision 3 (D69-18) — `micro` = 10px (0.625rem), the exact pre-D69-16
    // `MantineNotificationPattern.tsx` inline checkmark glyph `fontSize: 10` value. A DIFFERENT
    // semantic owner from `theme.other.iconSize.micro` (also 10px, but an icon/SVG-size role) —
    // this key is typography (a text glyph's font-size), never reused for a non-text dimension.
    fontSizes: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'micro', string>
    // Task 784 Revision 3 (D69-18) — `listingDescription` = 1.6, the exact pre-D69-16
    // `MantineListingDetailPattern.tsx` description-paragraph `lineHeight: 1.6` value. No existing
    // `lineHeights` rung (xs=1.5/sm=1.43/md=1.5/lg=1.56/xl=1.5) matches 1.6.
    lineHeights: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'listingDescription', string>
  }

  // Task 782 (D69-6) — `theme.other` is an untyped `Record<string, any>` by Mantine's own default
  // (verified: no `MantineThemeOther` augmentation existed anywhere in this file before this task),
  // so a typo in a consumer (`theme.other.touchTarge`) silently resolves to `undefined` and renders a
  // default-sized control with zero compile-time signal — exactly the failure this augmentation
  // closes (R1/AC1). Every existing AND new `other` key is listed here, matching the
  // `MantineThemeSizesOverride` precedent above (Task 775) of typing the WHOLE object, not just the
  // keys a given task adds.
  export interface MantineThemeOther {
    touchTarget: string
    mobileGate: string
    // Task 912 R21 — listing price colour when the price was not reduced (owner, 2026-10-03; D89-7).
    priceColor: { regular: string }
    // Icon/control dimension scale (Task 782, §3.1/§3.2) — the project's ONLY token source for a
    // lucide `size` prop, a Mantine `Avatar`/`Loader` numeric `size`, or any other plain-number
    // dimension prop. Named by role (Implementation requirement #3), not by pixel. `badge`/
    // `standard`/`decorative` cite globals.css:294-296's own legacy `--icon-sm`/`--icon-md`/
    // `--icon-lg` role comments as provenance (D775-C bars consuming those legacy tokens directly in
    // a migrated file, but their ROLE naming is still the right provenance to cite). Values are plain
    // numbers (px) — the exact convention a lucide `size` prop and every measured raw call site
    // already used; converting to rem strings here would be a value-representation change with no
    // behavioral upside for a non-Mantine SVG dimension prop.
    iconSize: Record<
      | 'micro'        // 10px — inline badge/pin marker (e.g. AdminUsersTable location pin)
      | 'badge'        // 12px — globals.css --icon-sm role: "tiny/badge icons"
      | 'compact'      // 14px
      | 'standard'     // 16px — globals.css --icon-md role: "standard UI icons"
      | 'comfortable'  // 18px
      | 'roomy'        // 20px
      | 'decorative'   // 24px — globals.css --icon-lg role: "section/decorative icons"
      | 'feature'      // 28px
      | 'prominent'    // 32px
      | 'banner'       // 40px
      | 'touch'        // 44px
      | 'hero'         // 48px
      | 'spotlight'    // 56px
      | 'colossal',    // 64px
      number
    >
    // Layout/container dimension scale (Task 782, §3.2) — the raw `maw`/`mah`/`w`/`h` numeric props
    // measured repo-wide. A DIFFERENT scale from `iconSize`: these are one-off content/container
    // constraints (empty-state stack width, dropdown max-height, hero max-width…), not a repeating
    // icon ladder, so each key is a distinct rendered role rather than a t-shirt rung. Values are rem
    // strings (Mantine's own `getSpacing`/dimension-prop convention — matches `theme.spacing`/
        // `theme.other.touchTarget` above), consumed via Mantine's size props which accept a CSS length
    // string directly.
    // Task 824 R17 revision (owner decision 2026-09-12, D824-4) — the project's first `borderWidth`
    // role. `GalleryThumbnailButton`'s active-state brand border, previously a raw `2px solid ...`
    // string. `hairline` is a second, distinct role for the generic 1px demo border AC17's audit
    // found in `UnstyledButton.stories.tsx` — a different value from `galleryThumbActive`, so no
    // rule-3 collision. Grows the same way `boxSize`/`iconSize` did, one documented role at a time.
    // Task 741 Revision 3 — `statusOverlay` is the third role: the 2px border of the rotated sold/rented
    // label on `MantineListingCardPattern`. Same value as `galleryThumbActive`, different owner (rule 3).
    // Task 957 Revision 3 (R3-6, F22) — `selectedCard` is the fourth role: the border of the `Card` variant `selected` (the cover photo tile of the listing form, 2px primary as on `main`,
    // `git show main:src/modules/listings/components/ImageUpload.tsx` `border-2 border-primary`). Same value as `galleryThumbActive`, different owner (rule 3).
    borderWidth: Record<'galleryThumbActive' | 'hairline' | 'statusOverlay' | 'selectedCard', string>
    boxSize: Record<
      // Task 825 (§3.2) — `LightboxView`'s desktop media column, migrated exactly from the
      // pre-825 `max-w-5xl`/`mx-16` Tailwind utility values (64rem/4rem).
      | 'lightboxMediaMaxWidth'    // 64rem (1024px) — desktop column `max-width`
      | 'lightboxMediaInlineMargin' // 4rem (64px) — desktop column inline margin
      | 'paginationSegmentThickness' // 2px — Task 824 R17 revision (owner decision 2026-09-12,
                                     // D824-4): the mobile lightbox pagination indicator's thickness.
                                     // A DIFFERENT role from `borderWidth.galleryThumbActive` despite
                                     // the equal 2px value (rule 3: same value, different owner).
      | 'statusDot'       // 8px  — NotificationItem unread-status dot (h=w)
      | 'paginationSegment' // 16px — Task 824 R17 revision (D824-4): the same indicator's long axis
      | 'galleryThumb'    // 44px — Task 813 R17 Revision 4 (owner decision 2026-09-11): AppImage
                          // Story's gallery-strip row + no-src square; Task 824's gallery thumbnail row
      | 'mainViewportOffset' // 64px — Task 822 (§3.3): `src/app/[locale]/layout.tsx:52`'s
                             // `mih="calc(100vh - 4rem)"` main-content min-block-size offset
      | 'thumbnail'       // 112px — PopularLocationsView location-card height
      | 'phoneCountryTrigger' // 112px (7rem) — Task 797: `PhoneField.tsx`'s `triggerWidth`
                              // compact dial-code trigger, owner-specified (Task 556
                              // STOP-AND-ASK #1, legacy `w-28`). Same value as `thumbnail`
                              // but a DIFFERENT rendered role (rule 3: same value, different
                              // owner) — a phone-field trigger width, not a card thumbnail.
      | 'truncateLabel'   // 120px — UserMenu truncated user-name max-width
      | 'dashboardStatCardMinHeight' // 96px — Task 843, compact since Task 1258 (D78-36): dashboard
                                      // statistics tile min height. Applied as `mih` on the card only,
                                      // never a fixed height, so a translated label may still grow it.
      | 'dashboardTrendChartMinHeight' // 240px — Task 1258: `MantineDashboardLineChart` plot and its
                                       // loading/empty/error frame
      | 'dashboardBarRowMinHeight' // 32px — Task 1258: a `MantineDashboardStatRows` row drawn with its bar
      | 'dashboardPeriodColumn' // 212px — Task 845 Pass 15 (owner-reported): the dashboard chart
                                // family's period `MantineCombobox` (`headerAction`) and, at ≥640px,
                                // each chart pattern's legend column share this exact width so both
                                // start at the identical trailing-edge X regardless of card width or
                                // locale — measured live as `MantineCombobox`'s own already-stable
                                // rendered trigger width at the `sm` breakpoint (`en`/`uk`/`it`/`sq`,
                                // all identically 212px), not an invented number.
      | 'dropdownPanel'   // 220px — Combobox/RangeDatePicker dropdown max-height
      | 'galleryNavDemoHeight' // 270px — Task 824 R17 revision (D824-4, AC17 audit): the
                               // `GalleryNavActionIcon`/`GalleryDesktopNavigation` canonical Stories'
                               // own demo backdrop height. Storybook fixture chrome, not a shipped
                               // production dimension, but AC17 scopes "no raw literal" to story
                               // fixtures too.
      | 'searchFieldMin'  // 200px — Task 923 R33: the least width of a list's search field in a filter row; below it the row wraps instead of squeezing the field
      | 'compactTrigger'  // 280px — RangeDatePicker compact trigger width
      | 'avatarCropArea'  // 288px — Task 842: AvatarCropModal crop-area height (was Tailwind h-72)
      | 'emptyState'      // 360px — MantineEmptyLoadingErrorState stack max-width
      | 'dashboardChartMinHeight' // 384px — Task 845: `MantineDashboardLineChart`/
                                  // `MantineDashboardDonut` chart-area min height (spec v3.3
                                  // §17.2 ADM-10 "minimum height 384px"). Applied as `mih`, never
                                  // a fixed height.
      | 'galleryNavDemoWidth'  // 480px — the same two Stories' demo backdrop width
      | 'prose'           // 576px — homepage hero subtitle max-width
      | 'richTextControlSize' // 26px — Task 868 R27 (D868-5): the CMS rich-text editor toolbar control size from
                              // `sm`; Mantine's own `@mantine/tiptap/styles.css` `.m_c2207da6[data-variant='default']` size
      | 'richTextContentMinHeight' // 10lh — Task 868 R24: the CMS rich-text editor's content min height; the
                                   // legacy body `Textarea` `minRows={10}` (§3.3), ten lines of the content's own line height
      | 'ctaSection'       // 672px — homepage CTA box max-width
      | 'content'        // 768px — homepage hero title / HowItWorksSteps grid / HeroSearchFallback max-width
      // Task 879 (D81-7, F7) — the header bar's own block-size ≥390px. Same 4rem value as
      // `mainViewportOffset` (they happen to coincide numerically) but a DISTINCT rendered role
      // (rule 3): this one sizes the sticky header bar itself, not the main-content top offset.
      | 'siteHeaderBar' // 4rem (64px) — Task 879: HeaderView `.bar` height ≥390px (R3/F7)
      | 'siteLogo'      // 1.75rem (28px) — Task 989: the height of the saved logo in the header = the wordmark line height `lineHeight.siteWordmark`
      // Task 879 (D81-7, R10) — AuthSheet's register-agent company-logo tile, both the image and
      // placeholder-icon variants (pre-879 `AuthSheet.module.css` `.logoImg`/`.logoPlaceholder`,
      // migrated exactly, one shared role for the two visual states of the same tile).
      | 'providerLogoTile' // 2.25rem (36px) — Task 879: AuthSheet company-logo tile (R10)
      // Task 854 (spec §17.3 AGT-10, "listing thumbnail 40 px"): the agent statistics results
      // table's cover-image cell — a fixed square wrapper around `AppImage variant="listing-thumb"`.
      | 'dashboardListingThumb', // 2.5rem (40px) — Task 854: AgentStatisticsView table thumbnail
      string
    >
    // Task 879 (D81-7, R2) — the site header's stacking level, the project's first `zIndex` role.
    // `theme.other` was an untyped bag for numeric z-index values before this task (verified: no
    // `zIndex` key existed anywhere in this file); typed the same way `iconSize`/`boxSize` are, one
    // named role at a time, so a future collision is a rule-3 decision, never a silent overwrite.
    // Value 30 = the pre-879 `HeaderView.module.css` `.header { z-index: 30; }` literal (F5): no
    // `--z-*` custom property is emitted at runtime for this level (Task 718), so the value is kept
    // as a plain theme number, not a `var(--z-…)` reference.
    // Task 877 (D71-4): second role `tableStickyColumn` = the legacy `AdminTable`'s `z-[1]` sticky
    // column, local to one table (Mantine has no z-index style prop, so it is read for one `zIndex`).
    // Task 1245 (owner, 2026-12-23): third role `paneHeader` = the pinned header of the open chat, over the positioned content that scrolls under it and below the site header.
    zIndex: Record<'siteHeader' | 'tableStickyColumn' | 'paneHeader', number>
    // Task 784 Revision 3 (D69-18) — a single shared micro-tracking role for uppercase filter/
    // section headings. Source: the pre-D69-16 `MantineFilterSection.tsx`/`ListingsFilters.tsx`
    // `letterSpacing: '0.05em'` value (identical in both consumers — one shared role, not two).
    letterSpacing: Record<'filterHeading', string>
    // Task 822 (§3.3) — one-off body-text line-heights that name a rendered row/paragraph, a
    // different semantic owner from the heading `lineHeights` scale above (which is keyed by t-shirt
    // size, not by consumer). Each value is the exact pre-822 literal it replaces:
    //   passwordHintRow (1rem) — `patterns/PasswordRequirementsHint.tsx:22`'s `lh="1rem"` requirement row.
    //   authNoteParagraph (1.21875rem, 19.5px) — the measured pre-migration `<p>` value both
    //     `patterns/PasswordRequirementsHint.tsx:51` and `CaptchaWidget.tsx:35` cite (`lh="19.5px"`, same
    //     value, same auth-note-paragraph role — one shared role, not two).
    //   notificationGlyph (1.5rem) — `NotificationItem.tsx:197`'s `lh="1.5rem"` icon/glyph row.
    // Task 825 (§3.2) — `lightboxCounter` = 1.25rem (20px), `LightboxView`'s counter's pre-825
    // Tailwind `text-sm` compiled line-height (`.text-sm{line-height:var(--tw-leading,1.25rem)}`,
    // `.next/static/css`, 2026-09-16 build). Same `lineHeight` group as the Task 822 roles above.
    // Task 879 (D81-7) — `siteWordmark` = 1.75rem (28px), the header wordmark's paired line height
    // (`docs/tailadmin-style-reference.md` §6v cites 20px/700 for the sign-in-page reference size;
    // 28px is the exact pre-879 `HeaderView.module.css` `.logo` `--homepage-runtime-line-height-xl`
    // value, migrated once, not re-derived).
    lineHeight: Record<'passwordHintRow' | 'authNoteParagraph' | 'notificationGlyph' | 'lightboxCounter' | 'siteWordmark', string>
    // Task 784 Revision 3 (D69-18) — `MantineTooltip`'s two §6k-documented chrome values that have
    // no existing named contract. Source: docs/mantine-responsive-design-system.md §25.2/§25.4
    // (Task 524's own canonical documentation, cited verbatim: "px=\"0.875rem\" (14px — no theme
    // spacing token matches 14px exactly)" and "multiline + maw=\"16.25rem\" (260px)"). Exclusive
    // to `MantineTooltip` — `theme.other.boxSize.compactTrigger` (280px) is RangeDatePicker's own
    // role and must never be reused here even though its value is numerically close (rule 3: same
    // value, different documented owner, is still invalid).
    tooltip: {
      inlinePadding: string
      multilineWidth: string
    }
    // Task 784 Revision 3 (D69-18) — the two listing-grid loading-skeleton variants' full geometry.
    // Source: the pre-D69-16 `FeaturedListingsView.tsx`/`LatestListingsView.tsx` `CardSkeleton`/
    // `RowSkeleton` functions (git history / docs/sessions/2026-09-04-task784-…§14.3), plus Task 707's
    // loading-story provenance for the `4 / 3` media ratio. A skeleton bar's height is a decorative
    // placeholder geometry, not rendered text — a different semantic owner from `fontSizes` even
    // where the numbers coincide (12/16/20 also happen to equal `fontSizes.xs/md/xl`), so this gets
    // its own typed role rather than reusing the typography scale.
    listingSkeleton: {
      mediaRatio: number
      featured: {
        lineHeights: readonly [number, number, number, number, number]
        firstLineWidth: number
        thirdLineWidthPercent: string
        fourthLineWidth: number
      }
      latest: {
        lineHeights: readonly [number, number, number, number]
        firstLineWidth: number
        thirdLineWidth: number
      }
    }
    // Task 784 Revision 3 (D69-18) — four one-off layout geometries, each cited to its own exact
    // source (no shared "layout" semantics beyond the TS namespace):
    //   authFormMaxWidth (400) — docs/mantine-responsive-design-system.md §12 `AuthFormPattern` row
    //     ("Centered, max-width ~400px", both Tablet/Desktop columns) and the pre-D69-16
    //     `MantineAuthFormPattern.tsx` `maxWidth: 400` media-query value (exact match).
    //   emptyStateMinBlockSize (200) — the pre-D69-16 `MantineEmptyLoadingErrorState.tsx`
    //     `style={{ minHeight: 200 }}` value on both the loading and error `Center` wrappers.
    //   listingContactStickyOffset (80) — the legacy `src/modules/listings/components/
    //     ListingContact.tsx:124` `sticky top-20` (Tailwind `top-20` = 5rem = 80px), gated at the
    //     SAME `lg` (1024px) breakpoint the legacy `lg:block` class uses, matching
    //     docs/mantine-responsive-design-system.md §12 `ListingDetailPattern` row's Desktop-only
    //     "sticky contact panel" (Tablet's row for the same pattern says "contact right" with no
    //     "sticky" — the doc itself scopes stickiness to Desktop, not Tablet).
    //   footerGridGap (40) — docs/sessions/2026-08-01-task673-footerview-de-hybrid.md §5.2
    //     ("`spacing={40}` reproduces the measured `gap-10` = 40px column/row gap"), the exact
    //     pre-D69-16 `FooterView.tsx` `SimpleGrid` `spacing={40}` value.
    // Task 822 (§3.3) — six more one-off layout geometries added the same way, each cited to its
    // own exact pre-822 literal (`footerGridGap` is NOT reused for any of these — same value class,
    // different rendered role per rule 3):
    // Task 852 (spec v3.3 §17.1) — the admin shell's three AppShell dimensions, replacing
    //   `MantineAppShellFoundation.tsx`'s raw `header={{ height: 60 }}` / `navbar={{ width: 240 }}`
    //   literals and the admin-specific 72px top bar the spec names ("a top bar 72 px high" (translated)).
    //   `appShellNavbarWidth`/`appShellHeaderHeight` are the foundation's own defaults (unchanged
    //   values, now token-sourced); `adminTopBarHeight` is `AdminShell`'s override via
    //   `MantineAppShellFoundation`'s new `headerHeight` prop.
    //   headingBlockGap (40) — `HowItWorksSteps.tsx:29`'s `mb={40}` and `page.tsx:38`'s `mb={40}`
    //     (identical value, identical "space below a section heading" role — one shared role).
    //   phoneCountryDropdownMinWidth (240) — `PhoneField.tsx:165`'s `dropdownMinWidth={240}`.
    //   listingsFiltersSkeletonRowHeight (32) — `ListingsShell.tsx:16`'s `height={32}`.
    //   iconButtonIndicatorOffset (12) — Task 878 Revision 2 (D81-8, owner screenshot): this role
    //     was previously named for one consumer and held a stale value of 4 — R1's `subtle` bell
    //     variant removed the 44px touch-target box's visible border, so the badge's true
    //     `Indicator offset` target became the icon GLYPH's corner, not the box edge. Derived, not
    //     re-measured: (touchTarget 44 − iconSize.roomy 20) / 2 = 12 places the badge centre
    //     exactly on the icon's top-right corner for any icon-button using this touch target and
    //     icon size — the role generalizes to any future icon-button counter, not only this bell.
    //   iconButtonIndicatorSize (20) — Task 878 Revision 3 (D81-9, owner screenshot: the count badge
    //     must be round, "as on Rozetka.com.ua or Prom.ua"): the badge was reusing `iconSize.standard`
    //     (16) as its diameter — an icon-token role collision (rule 3). At DPR 1 any 16px circle
    //     renders visibly faceted, not round, in every browser; 20 is the smallest size in the
    //     reviewer's size comparison that renders round, and matches the owner's reference (a badge
    //     about as large as the bell's own `iconSize.roomy` (20) glyph). Two-or-more-digit counts
    //     keep Mantine's native pill shape unchanged (owner: "Pill is fine").
    //   notificationPanelWidth (320) — `NotificationBellView.tsx:46`'s `width={320}`.
    //   notificationPanelMaxHeight (480) — `NotificationBellView.tsx:48`'s `maxHeight: 480`.
    // Task 797 — `heroSearchFallbackHeight`: `HeroSearchFallback.tsx`'s `Skeleton` `h={{ base,
    //   sm, md }}` responsive-object triple, MEASURED (scripts/task670-qa-hero-fallback-geometry.mjs (deleted from the tree; permalink https://github.com/shtepiprone-ux/lero-al/blob/d8a07a3c7/scripts/task670-qa-hero-fallback-geometry.mjs)
    //   --baseline, per `HeroSearchFallback.tsx`'s own docblock) — a per-breakpoint geometry, so it
    //   is its own nested shape, not three flat `layout` keys.
    layout: {
      authFormMaxWidth: number
      emptyStateMinBlockSize: number
      listingContactStickyOffset: number
      footerGridGap: number
      headingBlockGap: number
      phoneCountryDropdownMinWidth: number
      listingsFiltersSkeletonRowHeight: number
      iconButtonIndicatorOffset: number
      iconButtonIndicatorSize: number
      notificationPanelWidth: number
      notificationPanelMaxHeight: number
      heroSearchFallbackHeight: { base: number; sm: number; md: number }
      // Task 741 Revision 3h (R64) — the list layout's photo column width in `MantineListingCardPattern`: today's 8rem
      // (128px) below 640px and 11rem (176px) from 640px; replaces two rem literals in the pattern's CSS module.
      listingCardListThumb: { base: number; sm: number }
      appShellNavbarWidth: number
      appShellHeaderHeight: number
      adminTopBarHeight: number
      // Task 857 R19 — the width of a data table's title column (a `wrap: true` column clamped to two lines).
      // Provenance: legacy `AdminListingsTable.tsx:511` (`git show HEAD`) `truncate max-w-50`, 12.5rem; owner
      // decision 2026-10-02; `docs/mantine-responsive-design-system.md` §7.3 (a).
      tableTitleColumnWidth: string
      // Task 957 Revision 2 (R2-1) — `AdminEditLayout`'s sidebar geometry, from its legacy Tailwind classes (`git show HEAD:src/components/admin/AdminEditLayout.tsx`):
      // `lg:w-72` 288px (from 1024px), `xl:w-80` 320px (from 1280px) and `lg:top-20` 80px (the sticky offset from 1024px).
      editLayoutSidebarWidth: number
      editLayoutSidebarWidthWide: number
      editLayoutSidebarStickyTop: number
    }
    // Task 784 Revision 3 (D69-18) — the shared Batch-C bottom-sheet drag-handle bar's width/height.
    // Source: the pre-D69-16 `responsiveBottomSheet.tsx`/`MantineDialogDrawerPattern.tsx`
    // `width: '2.5rem', height: '0.25rem'` values (identical in both — one shared role). The bar's
    // `borderRadius: '9999px'` is NOT duplicated here — it already matches `theme.radius.pill`
    // exactly and consumes that existing contract via `var(--mantine-radius-pill)` at each site.
    overlay: {
      dragHandle: {
        width: string
        height: string
      }
    }
    // Task 845 (D845-1, spec v3.3 §17.2 ADM-10/§17.3 AGT-03/04/05) — the dashboard charts'
    // per-event-type series colours, each a `'<colour>.<shade>'` Mantine theme colour reference
    // (never a hex/rgb literal), resolved to a real CSS colour by `resolveThemeColor`
    // (`patterns/dashboardChartTheme.ts`) for the ApexCharts options. `chatThreads`/`chatInboundMessages` have no chart consumer yet
    // (D78-1 keeps chat out of this sprint) — the keys exist now so a later chat series never
    // needs an ad-hoc colour choice.
    chartSeries: Record<'recordedViews' | 'whatsappClicks' | 'formInquiries' | 'chatThreads' | 'chatInboundMessages', string>
    // Task 845 Revision 1 (W1, owner-reported hardcode audit 2026-09-19) — every ApexCharts/
    // chart-library configuration constant previously local to the six `MantineDashboard*` pattern
    // files, moved to one named role so no pattern file carries a raw visual number. Each value is
    // exactly the pre-Revision-1 literal it replaces (see the six pattern files' own doc comments /
    // the Task 845 session log for each value's original TailAdmin/ApexCharts-measurement or
    // explicit-owner-instruction provenance) — this migration does not re-derive any of them.
    dashboardChart: {
      donutSize: number // 200px — MantineDashboardDonut ring diameter (ApexCharts canvas)
      semiDonutSize: number // 220px — MantineDashboardSemiDonut ring diameter
      radialSize: number // 180px — MantineDashboardRadialProgress ring diameter
      radarSize: number // 100px — MantineDashboardRadar's `plotOptions.radar.size` (the largest radius, used when the chart box is wide enough)
      barRadius: number // 4px — MantineDashboardBarChart stacked-bar top corner radius
      barColumnWidthDense: string // '80%' — Task 923 Revision 7: `plotOptions.bar.columnWidth` once a category slot is narrower than `barDenseSlotWidth` (30 days in a phone-width plot), so the bars do not shrink to hairlines
      barDenseSlotWidth: number // 12px — Task 923 Revision 7: the category slot width below which a vertical bar chart uses `barColumnWidthDense`
      barCategoryMaxShare: number // 0.5 — Task 923 Revision 7: the most of a horizontal bar chart's width its wrapped category names may take; the bars keep the rest
      radarLabelOffset: number // 10px — gap ApexCharts leaves between a radar vertex and its category label (measured on the built Storybook, Task 923 r8-79: x for a side label, y for a top / bottom one). Task 923 Revision 7: replaces `radarLabelReserve` (a fixed 90px each side, the widest locale label plus this gap, which left a 33px radius at 320px); the radius now follows the real, wrapped label widths (`dashboardChartLabels.ts` `radarRadius`)      barRadius: number // 4px — MantineDashboardBarChart stacked-bar top corner radius
      donutBorderRadius: number // 8px — donut/semi-donut segment corner radius
      donutSpacing: number // 3px — gap between adjacent donut segments
      expandOffset: number // 10px — ApexCharts' own default pie `expandOffset`; extra canvas room
                            // reserved on every side so a clicked/expanded slice never clips
      lineStrokeWidthPrimary: number // 2.5 — line chart primary-series stroke width
      lineStrokeWidthSecondary: number // 1.5 — line chart secondary-series stroke width
      radarStrokeWidth: number // 2 — radar polygon outline weight
      semiDonutStrokeWidth: number // 3 — semi-donut segment separator weight
      radarFillOpacity: number // 0.25 — radar polygon fill opacity
      gradientOpacityPrimary: number // 0.35 — line chart primary-series fill gradient start opacity
      gradientOpacitySecondary: number // 0.16 — line chart secondary-series fill gradient start opacity
      legendInactiveOpacity: number // 0.35 — a toggled-off legend swatch's opacity
      hoverMarkerSize: number // 5 — line chart's hovered-point marker radius
      animationSpeed: number // 400 — every chart's ApexCharts `animations.speed` (ms)
      defaultShade: number // 6 — the theme shade read when a `'<colour>.<shade>'` ref omits one
      shadeCollisionStep: number // 2 — donut colour-collision resolver's shade increment
      // Task 845 Revision 2 (X1, review 2 finding F9) — the five ratio/array literals Revision 1
      // left as local constants or inline values in the pattern files.
      donutHoleSize: string // '62%' — MantineDashboardDonut `plotOptions.pie.donut.size`; ApexCharts' own "Rounded Spaced" donut demo value (apexcharts.com/javascript-chart-demos/pie-charts/rounded-spaced/), owner-requested Pass 13
      semiDonutHoleSize: string // '60%' — MantineDashboardSemiDonut `plotOptions.pie.donut.size`; same measured ratio as the full donut (thickness ≈ 0.45 × outer radius: hole radius / outer radius = (110 − 44) / 110 ≈ 0.6)
      radialHollowSize: string // '56%' — MantineDashboardRadialProgress `plotOptions.radialBar.hollow.size`; TailAdmin's measured ring thickness (demo.tailadmin.com/radial-chart)
      barColumnWidth: string // '40%' — MantineDashboardBarChart `plotOptions.bar.columnWidth`; TailAdmin Bar Chart 1/2 column-to-slot ratio (demo.tailadmin.com/bar-chart)
      lineGradientStops: number[] // [0, 90, 100] — MantineDashboardLineChart area-fill `gradient.stops` (percent offsets), TailAdmin Line Chart 1
      sparklineMinWidth: number // Task 889 rev 4 (O889-1 row 1): minimum sparkline width (Lahomes KPI canvas, D78-9); the chart fills its container above it
      sparklineHeight: number // Task 889: Lahomes KPI sparkline canvas, measured live 2026-09-27 (owner reference, D78-9)
      statTextMinWidth: number // 112px — Task 1256 Revision 1, compact since Task 1258: the narrowest `MantineDashboardStatCard`'s text block counts beside a chart, so the card's width, not the label's length, decides where the chart stands
    }
    // Task 1235 (O1234-10, S39): the chat's own values, no other consumer — the two bubble fills, the unread dot of a chat row and the widest a bubble grows
    chat: {
      ownBubbleBg: string       // the person's own bubble: a stop of the owner's `chat` colour (the same colour as the chat button of Task 1236)
      otherBubbleBg: string     // the other side's bubble: the site's light grey
      unreadDot: string         // O1234-10: the unread dot is yellow
      activeRowBg: string       // the open chat in the list (owner, 2026-12-23): a light stop of the brand, so it stands out
      activeRowBar: string      // and a brand bar on its left edge
      activeRowText: string     // every word of that row: the dimmed grey is too light on that fill
      bubbleMaxWidth: string    // a bubble never takes more than this of the thread's width
      linkCardWidth: string     // the card of a shared web address inside a bubble; it narrows with the bubble
      linkCardRatio: number     // its picture: the 1200×630 of an Open Graph image
    }
    // Task 891 review 5 (F13 item 1, GR-0 EXTEND): `RangeDatePicker`'s own raw-value role group.
    // Every value already existed as a literal in that file with recorded provenance (cited per
    // key below) — this gives each one a named owner instead of inventing a replacement.
    rangeDatePicker: {
      dayCell: number               // 39px — §6t resting day-cell size (Task 561; unchanged by D891-1)
      weekdayRowHeight: number      // 24px — the weekday-initials row above each month grid
      monthTriggerWidth: number     // 150px — the in-calendar month `MantineCombobox` trigger (Task 774)
      yearTriggerWidth: number      // 100px — the in-calendar year `MantineCombobox` trigger (Task 774)
      monthDropdownMinWidth: number // 190px — Task 774's measured month-label dropdown floor
      yearDropdownMinWidth: number  // 140px — Task 774's measured year-label dropdown floor
      mobileListHeight: string      // '45dvh' — Task 561 D4: the mobile scrolling month-list's fixed height
      twoMonthsMinWidth: number     // 700px — Task 923 R33: the viewport that holds the two-month dropdown (668px measured at 1440) plus a 16px gutter each side
    }
  }
}

// TailAdmin gray scale (Task 484 §1b — source of truth for neutral tones)
const gray: MantineColorsTuple = [
  '#f9fafb', // 0 — gray-50
  '#f2f4f7', // 1 — gray-100 (card/table border)
  '#e4e7ec', // 2 — gray-200
  '#d0d5dd', // 3 — gray-300
  '#98a2b3', // 4 — gray-400
  '#667085', // 5 — gray-500 (secondary text)
  '#475467', // 6 — gray-600
  '#344054', // 7 — gray-700 (primary text)
  '#1d2939', // 8 — gray-800
  '#101828', // 9 — gray-900
]

// TailAdmin semantic: success / warning / error (Task 484 §1b)
// Badge variant="light" text/filled/outline actually render index 7, NOT index 6 — this theme's
// primaryShade:7 (a bare number) makes Mantine's getPrimaryShade() return 7 for every color's
// CSS variables project-wide. See the `sale` tuple comment below for the full traced mechanism
// (Task 620 correction of the prior index-6 claim on this header and the three tuples below).
const green: MantineColorsTuple = [
  '#ecfdf3', // 0 — success-50 (lightest stop; no longer a Badge fill: D78-26 made every badge solid at index 7)
  '#d1fadf', // 1 — success-100
  '#a9f3c3', // 2
  '#6ce9a6', // 3 — success-300
  '#3dd68c', // 4
  '#12b76a', // 5 — success-500
  '#039855', // 6 — success-600 (NOT what Badge renders — see index 7)
  '#027a48', // 7 — success-700 — Badge light text / filled / outline actually render THIS (primaryShade:7, Task 620)
  '#05603a', // 8 — success-800
  '#054f32', // 9
]

const yellow: MantineColorsTuple = [
  '#fffaeb', // 0 — warning-50 (lightest stop; no longer a Badge fill: D78-26 made every badge solid at index 7)
  '#fef3d0', // 1
  '#fee3a2', // 2
  '#fdc848', // 3
  '#fdb022', // 4 — warning-400
  '#f79009', // 5 — warning-500
  '#dc6803', // 6 — warning-600 (NOT what Badge renders — see index 7)
  '#b54708', // 7 — warning-700 — Badge light text / filled / outline actually render THIS (primaryShade:7, Task 620)
  '#93370d', // 8
  '#7a2e0e', // 9
]

const red: MantineColorsTuple = [
  '#fef3f2', // 0 — error-50 (lightest stop; no longer a Badge fill: D78-26 made every badge solid at index 7)
  '#fee4e2', // 1 — error-100
  '#fecdca', // 2
  '#fda29b', // 3 — error-300
  '#f97066', // 4 — error-400
  '#f04438', // 5 — error-500
  '#d92d20', // 6 — error-600 (NOT what Badge renders — see index 7)
  '#b42318', // 7 — error-700 — Badge light text / filled / outline actually render THIS (primaryShade:7, Task 620)
  '#912018', // 8 — error-800
  '#7a271a', // 9
]

// TailAdmin blue-light (Task 532 §4 — Alert "info" variant). The zip ships only 5 stops
// (--color-blue-light-50/300/400/500/600); Alert consumes ONLY index 0 (bg) and 5 (border/icon).
// Unused slots are placeholder-filled with the nearest §4 stop (NOT interpolated, NOT presented
// as authoritative TailAdmin values) purely to satisfy Mantine's fixed 10-tuple type.
const blueLight: MantineColorsTuple = [
  '#f0f9ff', // 0 — blue-light-50  (§4 AUTHORITATIVE — Alert info bg)
  '#f0f9ff', // 1 — UNUSED (no TailAdmin stop; placeholder = nearest §4 stop, not consumed)
  '#7cd4fd', // 2 — UNUSED (placeholder = nearest §4 stop, not consumed)
  '#7cd4fd', // 3 — blue-light-300 (§4 AUTHORITATIVE)
  '#36bffa', // 4 — blue-light-400 (§4 AUTHORITATIVE)
  '#0ba5ec', // 5 — blue-light-500 (§4 AUTHORITATIVE — Alert info border/icon)
  '#0086c9', // 6 — blue-light-600 (§4 AUTHORITATIVE)
  '#026aa2', // 7 — blue-light-700 (Untitled UI, the palette TailAdmin derives from; owner D78-23, Task 859 Revision 4): TailAdmin defines no stop darker than -600, whose 3.75:1 on index 0 fails WCAG AA at 12px; this one is 5.49:1. Badge light text / filled / outline read this index (primaryShade:7, Task 620)
  '#0086c9', // 8 — UNUSED (placeholder = nearest §4 stop, not consumed)
  '#0086c9', // 9 — UNUSED (placeholder = nearest §4 stop, not consumed)
]

// TailAdmin orange (Task 686 §4 line 46 — role `moderator` Badge + `location_request` signal in
// AdminUsersTable.tsx). The zip ships only 3 stops (--color-orange-50/400/500); TailAdmin's live stylesheet
// (`style.css`, read 2026-10-07, Task 859 Revision 4) also defines orange-600 `#ec4a0a` and orange-700 `#c4320a`. Same sparse-ramp
// convention as `blueLight` above: unused slots are placeholder-filled with the nearest §4 stop
// (NOT interpolated, NOT presented as authoritative). Index 2 sits equidistant between index 0
// and index 4 — resolved DOWNWARD per convention (index 0's value), since no rendered consumer
// exists at index 2 to force a choice either way.
const orange: MantineColorsTuple = [
  '#fff6ed', // 0 — orange-50  (§4 AUTHORITATIVE)
  '#fff6ed', // 1 — UNUSED (no TailAdmin stop; placeholder = nearest §4 stop, not consumed)
  '#fff6ed', // 2 — UNUSED (equidistant between orange-50/orange-400; resolved downward, not consumed)
  '#fd853a', // 3 — UNUSED (nearest §4 stop is orange-400, not consumed)
  '#fd853a', // 4 — orange-400 (§4 AUTHORITATIVE)
  '#fb6514', // 5 — orange-500 (§4 AUTHORITATIVE)
  '#fb6514', // 6 — kept as orange-500 (TailAdmin's live orange-600 is `#ec4a0a`; index 6 is unchanged so `c="orange.6"` / `var(--mantine-color-orange-6)` in AdminUsersTable.tsx location-request icon/label render as before)
  '#c4320a', // 7 — orange-700 (TailAdmin live `style.css`, 2026-10-07; Task 859 Revision 4, R41): 5.16:1 on index 0, where the former orange-500 copy gave 2.82:1 and failed WCAG AA. Badge/Button variant="light" read this index (primaryShade:7, Task 620) — consumed by ROLE_COLOR.moderator Badge + the location-request filter Button
  '#fb6514', // 8 — UNUSED (placeholder = nearest §4 stop, not consumed)
  '#fb6514', // 9 — UNUSED (placeholder = nearest §4 stop, not consumed)
]

// TailAdmin accent purple (tailadmin-style-reference.md §4: "Accent: theme-pink #ee46bc ·
// theme-purple #7a5af8"). Only ONE authoritative stop exists in the source — the other 9 slots
// are approximated from it (same derivation spirit as `brand` above: a single cited hex expanded
// into a plausible 10-shade ramp, NOT additional TailAdmin citations). Placed at index 6 to match
// the `green`/`yellow`/`red` legacy convention, but Badge `variant='light'` text / filled / outline
// actually read index 7 (primaryShade:7, Task 620) — the approximated `#6547d6`, NOT this
// authoritative hex; see the `sale` tuple comment below for the traced mechanism.
// Added for the `status_rented` card badge (Task 617) — no existing theme color matched
// `globals.css --status-rented: oklch(0.577 0.174 295)` (purple).
const purple: MantineColorsTuple = [
  '#f4f2fe', // 0 — approximation (lightest stop; no longer a Badge fill: D78-26)
  '#e9e5fd', // 1 — approximation
  '#d3cbfb', // 2 — approximation
  '#bdb1f9', // 3 — approximation
  '#a897f7', // 4 — approximation
  '#9280f8', // 5 — approximation
  '#7a5af8', // 6 — theme-purple (§4 AUTHORITATIVE), but NOT what Badge renders — see index 7
  '#6547d6', // 7 — approximation — Badge light text / filled / outline actually render THIS (primaryShade:7, Task 620)
  '#4f37a8', // 8 — approximation
  '#3a2980', // 9 — approximation
]

// Dedicated `sale` crimson for the price-reduced badge (Task 619, owner-provided 2026-07-17,
// NOT TailAdmin-derived — no TailAdmin reference covers this signal). Authoritative stop
// `#dd0939` placed at index **7**, NOT index 6 — a rendered-evidence correction of the
// long-standing "Badge light text = index 6" comment convention used by every other color in
// this file (`green`/`yellow`/`red`/`blueLight`/`purple`, see their comments above). Verified via
// getComputedStyle + Mantine's own source (`get-css-color-variables.mjs` /
// `get-primary-shade.mjs`): because this theme sets `primaryShade: 7` as a single NUMBER (not a
// `{light,dark}` object), Mantine's `getPrimaryShade()` returns 7 for EVERY color's
// `-light`/`-filled`/`-light-color` CSS variables, not just `theme.primaryColor` — so Badge
// `variant='light'` text AND `variant='filled'` background both actually read shade index 7 for
// ALL colors project-wide. This is a PRE-EXISTING, out-of-this-task's-scope mismatch: the other
// five colors' "index 6 is authoritative" comments describe a value Badge never actually renders
// (confirmed by probe: e.g. rendered `red` Badge text = `#b42318`, tuple index 7, not the
// index-6 `#d92d20` the comment cites) — left untouched here, flagged for the orchestrator rather
// than silently fixed (would require re-deriving 5 existing tuples, out of this task's scope).
// For `sale` specifically — a brand-new tuple with no prior citation to preserve — the
// authoritative owner hex is placed at the index Badge ACTUALLY reads (7) so the rendered pixel
// genuinely IS `#dd0939`, per the kickoff's own instruction to report rendered evidence rather
// than assume index 6. Distinguishes the "price reduced" signal from both `brand` (coral,
// primary/price text) and `red` (error/`Blocked`) on both the listing card (filled) and the
// listing-detail pattern (light).
const sale: MantineColorsTuple = [
  '#fdf0f3', // 0 — approximation
  '#fadde3', // 1 — approximation
  '#f5bac8', // 2 — approximation
  '#f198ac', // 3 — approximation
  '#ec7590', // 4 — approximation
  '#e75374', // 5 — approximation
  '#e22e57', // 6 — approximation
  '#dd0939', // 7 — owner-provided (2026-07-17, not TailAdmin-derived) — Badge light text / filled fill (verified rendered index, see comment above)
  '#b5072f', // 8 — approximation
  '#8d0624', // 9 — approximation
]

// Task 886 R37 (owner O83-1, 2026-09-30): the listing-contact "Send message" (chat) button colour.
// The owner's value `#478dec`, verbatim, at index **7** — the index Button `variant="filled"`
// actually renders (this theme sets `primaryShade: 7`, see the `sale` comment above); hover reads
// index 8. White on this value is 3.34:1, below WCAG AA's 4.5:1; the owner accepted it as is
// ("leave #478dec as it is" (translated)). The other stops are derived with Mantine's own `lighten`/`darken`, so no
// second hex is invented. Consumers use `color="chat"`, never the hex.
const chat: MantineColorsTuple = [
  lighten('#478dec', 0.84), // 0
  lighten('#478dec', 0.72), // 1
  lighten('#478dec', 0.6), // 2
  lighten('#478dec', 0.48), // 3
  lighten('#478dec', 0.36), // 4
  lighten('#478dec', 0.24), // 5
  lighten('#478dec', 0.12), // 6
  '#478dec', // 7 — owner-provided (2026-09-30) — Button variant="filled" fill
  darken('#478dec', 0.1), // 8 — hover
  darken('#478dec', 0.2), // 9
]

// Task 845 Pass 10 (owner-provided reference, 2026-09-19): the owner rejected the chart series'
// original saturated palette ("very aggressive" (translated)) and named a specific external reference —
// pinterest.com/ideas/warm-pastel-color-palette/959971831841/ — for a warm, muted replacement.
// Each authoritative stop below is a pixel sampled directly from that reference page's own pinned
// swatch images (Python PIL `getpixel`, not eyeballed/guessed), placed at index 4 — the same slot
// `chartSeries` below actually reads for every pre-existing tuple in this file (`blueLight.4`,
// `orange.4`). The other 9 slots are an approximated light→dark ramp around that one cited stop,
// same derivation spirit as the `purple`/`sale` tuples above (a single authoritative hex expanded
// into a plausible 10-shade ramp) — not independently cited.
const dustyRose: MantineColorsTuple = [
  '#fcf0ef', // 0 — approximation
  '#f7dbdb', // 1 — approximation
  '#f2c6c6', // 2 — approximation
  '#edafae', // 3 — approximation
  '#e89897', // 4 — "Bloom", warm-pastel-color-palette pin, sampled pixel (232,152,151)
  '#c27f7e', // 5 — approximation
  '#9e6866', // 6 — approximation
  '#7e5452', // 7 — approximation
  '#5e3f3d', // 8 — approximation
  '#3e2a28', // 9 — approximation
]
const warmSage: MantineColorsTuple = [
  '#f1f3ef', // 0 — approximation
  '#dfe3d9', // 1 — approximation
  '#cdd2c4', // 2 — approximation
  '#b8c0ab', // 3 — approximation
  '#a4ae93', // 4 — "Sage Green", warm-pastel-color-palette pin, sampled pixel (164,174,147)
  '#8a917b', // 5 — approximation
  '#727664', // 6 — approximation
  '#5c5e50', // 7 — approximation
  '#46473b', // 8 — approximation
  '#312f27', // 9 — approximation
]
const mutedLilac: MantineColorsTuple = [
  '#f9f7f9', // 0 — approximation
  '#f1edf2', // 1 — approximation
  '#eae3eb', // 2 — approximation
  '#e1d7e2', // 3 — approximation
  '#d8ccda', // 4 — "Muted Lilac", warm-pastel-color-palette pin, sampled pixel (216,204,218)
  '#b5aab5', // 5 — approximation
  '#938a92', // 6 — approximation
  '#766e73', // 7 — approximation
  '#595154', // 8 — approximation
  '#3b3535', // 9 — approximation
]
const warmGold: MantineColorsTuple = [
  '#fff7ed', // 0 — approximation
  '#feecd6', // 1 — approximation
  '#fde1bf', // 2 — approximation
  '#fdd5a4', // 3 — approximation
  '#fcc98a', // 4 — "Golden", warm-pastel-color-palette pin, sampled pixel (252,201,138)
  '#d2a873', // 5 — approximation
  '#ab885e', // 6 — approximation
  '#886c4b', // 7 — approximation
  '#655038', // 8 — approximation
  '#423425', // 9 — approximation
]
const warmLatte: MantineColorsTuple = [
  '#f8f1ec', // 0 — approximation
  '#efddd3', // 1 — approximation
  '#e6caba', // 2 — approximation
  '#dcb49e', // 3 — approximation
  '#d29f82', // 4 — "Warm Brown / Latte", warm-pastel-color-palette pin, sampled pixel (210,159,130)
  '#b0856d', // 5 — approximation
  '#906d59', // 6 — approximation
  '#735747', // 7 — approximation
  '#564135', // 8 — approximation
  '#3a2c24', // 9 — approximation
]

// Task 1269: Mantine 9 draws the eye of a password field anew and larger. These are the two drawings of `PasswordToggleIcon` in
// @mantine/core 8.3.18, at its size for `sm` (15px).
const EYE_CROSSED = 'M13.3536 2.35355C13.5488 2.15829 13.5488 1.84171 13.3536 1.64645C13.1583 1.45118 12.8417 1.45118 12.6464 1.64645L10.6828 3.61012C9.70652 3.21671 8.63759 3 7.5 3C4.30786 3 1.65639 4.70638 0.0760002 7.23501C-0.0253338 7.39715 -0.0253334 7.60288 0.0760014 7.76501C0.902945 9.08812 2.02314 10.1861 3.36061 10.9323L1.64645 12.6464C1.45118 12.8417 1.45118 13.1583 1.64645 13.3536C1.84171 13.5488 2.15829 13.5488 2.35355 13.3536L4.31723 11.3899C5.29348 11.7833 6.36241 12 7.5 12C10.6921 12 13.3436 10.2936 14.924 7.76501C15.0253 7.60288 15.0253 7.39715 14.924 7.23501C14.0971 5.9119 12.9769 4.81391 11.6394 4.06771L13.3536 2.35355ZM9.90428 4.38861C9.15332 4.1361 8.34759 4 7.5 4C4.80285 4 2.52952 5.37816 1.09622 7.50001C1.87284 8.6497 2.89609 9.58106 4.09974 10.1931L9.90428 4.38861ZM5.09572 10.6114L10.9003 4.80685C12.1039 5.41894 13.1272 6.35031 13.9038 7.50001C12.4705 9.62183 10.1971 11 7.5 11C6.65241 11 5.84668 10.8639 5.09572 10.6114Z'
const EYE_OPEN = 'M7.5 11C4.80285 11 2.52952 9.62184 1.09622 7.50001C2.52952 5.37816 4.80285 4 7.5 4C10.1971 4 12.4705 5.37816 13.9038 7.50001C12.4705 9.62183 10.1971 11 7.5 11ZM7.5 3C4.30786 3 1.65639 4.70638 0.0760002 7.23501C-0.0253338 7.39715 -0.0253334 7.60288 0.0760014 7.76501C1.65639 10.2936 4.30786 12 7.5 12C10.6921 12 13.3436 10.2936 14.924 7.76501C15.0253 7.60288 15.0253 7.39715 14.924 7.23501C13.3436 4.70638 10.6921 3 7.5 3ZM7.5 9.5C8.60457 9.5 9.5 8.60457 9.5 7.5C9.5 6.39543 8.60457 5.5 7.5 5.5C6.39543 5.5 5.5 6.39543 5.5 7.5C5.5 8.60457 6.39543 9.5 7.5 9.5Z'
const passwordEye = ({ reveal }: { reveal: boolean }) =>
  createElement('svg', { viewBox: '0 0 15 15', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', style: { width: rem(15), height: rem(15) } },
    createElement('path', { d: reveal ? EYE_CROSSED : EYE_OPEN, fill: 'currentColor', fillRule: 'evenodd', clipRule: 'evenodd' }))

// Task 1269: the theme's `cursorType` is the hand; checkboxes, radios and switches had the arrow and keep it.
const arrowCursor = { '--mantine-cursor-type': 'default' }

export const theme = createTheme({
  // Primary color: maps to brand-700 (#EC5447) at primaryShade 7.
  primaryColor: 'brand',
  primaryShade: 7,
  colors: { brand, gray, green, yellow, red, blueLight, purple, sale, chat, orange, dustyRose, warmSage, mutedLilac, warmGold, warmLatte },

  // Breakpoints aligned to the project's mobile gate (<640px) and canonical widths.
  // xs=320, xs2=480, sm=640 (the critical full-width gate), md=768, lg=1024, xl=1280, xxl=1440.
  // Mantine breakpoints are em-based (assuming 16px root font).
  breakpoints: {
    xs: '20em',   // 320px — mobile minimum
    // Task 590 (owner 2026-07-13) / D30, promoted to a named theme breakpoint by Task 879 (D81-7):
    // the header's own wrap point, previously a one-off `@media (min-width: 390px)` rule inside
    // `HeaderView.module.css`. 390px / 16px root = 24.375em. Task 1235 (O1235-1): the bar no longer wraps at any width, so `HeaderView.tsx` has no consumer of it now; the rung stays
    // in the scale (the rendered-state census reads the breakpoint list from the theme).
    xs1: '24.375em', // 390px — formerly HeaderView wrap point (Task 590/D30, Task 879 R3; unused by the bar since Task 1235)
    // Task 784 (D69-22, owner instruction 2026-09-04) — a new rung between xs and sm. Sole
    // consumer: `MantineListingContactPattern.tsx`'s Call/WhatsApp CTA `Flex`, which the owner
    // directed to switch to a two-per-row layout starting at 480px — narrower than `sm` would
    // allow, and no existing breakpoint sits at 480px. Not part of the original xs/sm/md/lg/xl/xxl
    // scale; added as its own named rung rather than a raw literal per §6's no-hardcode rule.
    xs2: '30em',  // 480px — CTA row two-per-row gate (D69-22)
    sm: '40em',   // 640px — P0 mobile gate (< sm = full-width required)
    md: '48em',   // 768px — tablet
    lg: '64em',   // 1024px — desktop
    xl: '80em',   // 1280px — desktop wide
    xxl: '90em',  // 1440px — large desktop
  },

  // Font: Open Sans (Outfit retired 2026-06-27 — no Cyrillic glyphs; Task 506).
  // --font-open-sans: Next.js loader (layout.tsx); Storybook: "Open Sans" literal + CDN link in preview-head.html.
  fontFamily: 'var(--font-open-sans, "Open Sans", system-ui, -apple-system, sans-serif)',
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  headings: {
    fontFamily: 'var(--font-open-sans, "Open Sans", system-ui, -apple-system, sans-serif)',
    // Heading scale: TailAdmin title-* sizes (§1b). Line heights ~1.25 per TailAdmin titles.
    sizes: {
      h1: { fontSize: '3rem',     lineHeight: '1.25', fontWeight: '700' }, // title-lg 48px
      h2: { fontSize: '2.25rem',  lineHeight: '1.25', fontWeight: '700' }, // title-md 36px
      h3: { fontSize: '1.875rem', lineHeight: '1.27', fontWeight: '600' }, // title-sm 30px
      h4: { fontSize: '1.5rem',   lineHeight: '1.33', fontWeight: '600' }, // title-xs 24px
      h5: { fontSize: '1.25rem',  lineHeight: '1.4',  fontWeight: '600' }, // xl 20px
      h6: { fontSize: '1.125rem', lineHeight: '1.4',  fontWeight: '600' }, // lg 18px
    },
  },

  // Spacing: TailAdmin 4px grid (§1b). xs=8/sm=12/md=16/lg=20/xl=24 px.
  spacing: {
    xs: '0.5rem',    //  8px — meta-row gap, badge padding, tight inline gaps
    sm: '0.75rem',   // 12px — control gaps, card section rhythm
    md: '1rem',      // 16px — card inner gap, table vertical spacing
    lg: '1.25rem',   // 20px — card padding, table horizontal spacing, block gaps
    xl: '1.5rem',    // 24px — page section separation
    // Task 775 (D775-C = C1) — the two upper steps of the legacy page-gutter ladder
    // (globals.css:705-715), added natively to the Mantine scale so ListingsPageFrame's
    // page-width gutter (D775-A = A2) consumes only Mantine spacing tokens, never a legacy
    // gutter class reference or a raw px/rem gutter value.
    '2xl': '2rem',   // 32px
    '3xl': '3rem',   // 48px
    // Task 784 Revision 3 (D69-18) — see the `MantineThemeSizesOverride` augmentation above for
    // full provenance. Exact pre-D69-16 compact-gap values, not new design decisions.
    micro:   '0.125rem', //  2px
    tight:   '0.25rem',  //  4px
    compact: '0.375rem', //  6px
  },

  // Radius: TailAdmin real values (§1b). lg=8px for controls, 2xl=16px for Card/Paper.
  radius: {
    xs:   '0.125rem', //  2px
    sm:   '0.25rem',  //  4px
    md:   '0.375rem', //  6px
    lg:   '0.5rem',   //  8px — Button / Input / Select / SegmentedControl
    xl:   '0.75rem',  // 12px
    '2xl': '1rem',    // 16px — Card / Paper (TailAdmin rounded-2xl)
    '3xl': '1.5rem',  // 24px — dialog content (TailAdmin /modals, D78-22, Task 859 Revision 3)
    pill:  '9999px',  // Badge pill (TailAdmin rounded-full)
  },
  defaultRadius: 'lg', // 8px default for all controls

  // Line heights: body=1.5 (§1b base/24 ÷ 16), headings set per-size above.
  lineHeights: {
    xs: '1.5',
    sm: '1.43',
    md: '1.5',
    lg: '1.56',
    xl: '1.5',
    // Task 784 Revision 3 (D69-18) — see the `MantineThemeSizesOverride` augmentation above.
    // Exact pre-D69-16 `MantineListingDetailPattern.tsx` description-paragraph value.
    listingDescription: '1.6',
  },

  // Font sizes: TailAdmin type scale (§1b) — xs12/sm14/md16/lg18/xl20 px.
  fontSizes: {
    xs: '0.75rem',   // 12px — labels, meta, table headers
    sm: '0.875rem',  // 14px — body, table cells, inputs
    md: '1rem',      // 16px — emphasized body
    lg: '1.125rem',  // 18px — card/section title
    xl: '1.25rem',   // 20px — page heading
    // Task 784 Revision 3 (D69-18) — see the `MantineThemeSizesOverride` augmentation above.
    // Exact pre-D69-16 `MantineNotificationPattern.tsx` inline checkmark glyph value.
    micro: '0.625rem', // 10px
  },

  // Task 1269: Mantine 9 made `medium` 600; it stays 500.
  fontWeights: { medium: '500' },

  // Task 1269: Mantine 9.9.1 gives buttons the arrow by default (9.9.2 gives the hand back); they keep the hand, and `arrowCursor` keeps the arrow of choice controls.
  cursorType: 'pointer',

  // Shadow: TailAdmin §5 shadow-theme-lg (Task 530) + shadow-theme-xs (Task 531) — the two
  // overridden keys. `lg` is consumed exclusively by Popover/Menu (DropdownMenu/NavigationMenu)
  // desktop dropdown.shadow='lg' defaultProps below; no other component in src/ passes
  // shadow="lg" (grep-verified), and Modal/Drawer default to Mantine's own 'xl' shadow scale, so
  // this override cannot leak onto them or onto the <640 bottom-sheet Drawer.
  // `xs` is consumed via var(--mantine-shadow-xs) by: input-chrome.css resting box-shadow
  // (TextInput/Textarea/PasswordInput/Select), Button outline/default boxShadow (below),
  // SegmentedControl auto-resolved --sc-shadow, and the two Paper shadow="xs" pattern consumers
  // (MantineFormSectionStack/MantineNotificationPattern) — grep-verified 2026-07-03, all four
  // groups confirmed to want TailAdmin's subtle xs tint, no diverging siblings.
  shadows: {
    xs: '0px 1px 2px 0px rgba(16, 24, 40, 0.05)', // §5 shadow-theme-xs (Task 531)
    lg: '0px 12px 16px -4px rgba(16, 24, 40, 0.08), 0px 4px 6px -2px rgba(16, 24, 40, 0.03)', // §5 shadow-theme-lg
  },

  // Touch target: ≥44px (P0 mobile gate). 2.75rem = 44px.
  // Storybook proof viewport px→em reference (16px root):
  // 275px=17.1875em | 320px=20em | 390px=24.375em | 480px=30em | 560px=35em |
  // 680px=42.5em | 768px=48em | 960px=60em | 1024px=64em | 1200px=75em |
  // 1440px=90em | 1920px=120em
  other: {
    touchTarget: '2.75rem',  // 44px minimum
    mobileGate: '40em',      // 640px — P0 full-width gate
    // Task 912 R21 — owner, 2026-10-03: "the default price must be a dark colour, for example #111111
    // (a token must be made)" (translated); restates D89-7 (2026-10-02). A reduced price keeps the brand colour.
    priceColor: { regular: '#111111' },
    // Task 879 (D81-7, R2, F5) — the site header's stacking level. No `--z-*` custom property is
    // emitted at runtime for this value (Task 718); kept as a plain theme number, consumed via a
    // single `style={{ zIndex }}` (MECHANISM-KEPT, the one permitted inline z-index on the header).
    zIndex: {
      siteHeader: 30,
      tableStickyColumn: 1, // Task 877: legacy AdminTable `z-[1]` sticky column
      paneHeader: 1, // Task 1245: the pinned header of the open chat
    },
    // Task 782 — canonical icon/control dimension scale (D69-6). Plain numbers, consumed directly
    // by a lucide `size` prop / Mantine `Avatar`/`Loader` numeric `size` — see the `MantineThemeOther`
    // augmentation above for the full role-name rationale and globals.css provenance citations.
    iconSize: {
      micro: 10,
      badge: 12,
      compact: 14,
      standard: 16,
      comfortable: 18,
      roomy: 20,
      decorative: 24,
      feature: 28,
      prominent: 32,
      banner: 40,
      touch: 44,
      hero: 48,
      spotlight: 56,
      colossal: 64,
    },
    // Task 824 R17 revision (owner decision 2026-09-12, D824-4) — the project's first `borderWidth`
    // role, replacing `GalleryThumbnailButton`'s raw `2px solid ...` literal.
    borderWidth: {
      galleryThumbActive: '0.125rem', // 2px
      hairline: '0.0625rem',          // 1px — Task 824 R17 revision, D824-4/AC17 audit
      statusOverlay: '0.125rem',      // 2px — Task 741 Revision 3, the sold/rented overlay label border
      selectedCard: '0.125rem',       // 2px — Task 957 Revision 3 R3-6: the `Card` variant `selected` border (main's cover tile `border-2`)
    },
    // Task 782 — canonical layout/container dimension scale (D69-6). Rem strings — see the
    // `MantineThemeOther` augmentation above for the full role-name rationale.
    boxSize: {
      lightboxMediaMaxWidth: '64rem',      // 1024px — Task 825: LightboxView desktop column max-width
      lightboxMediaInlineMargin: '4rem',   //   64px — Task 825: LightboxView desktop column inline margin
      paginationSegmentThickness: '0.125rem', // 2px — Task 824 R17 revision, D824-4
      statusDot: '0.5rem',       //   8px
      paginationSegment: '1rem', //  16px — Task 824 R17 revision, D824-4
      galleryThumb: '2.75rem',   //  44px — Task 813 R17 Revision 4, owner decision 2026-09-11:
                                 // AppImage Story gallery-strip row + no-src square; Task 824
                                 // gallery thumbnail row. Same value as `touchTarget`/
                                 // `iconSize.touch` but a distinct, documented owner (rule 3).
      mainViewportOffset: '4rem', // 64px — Task 822: `layout.tsx:52` main-content offset
      thumbnail: '7rem',         // 112px
      phoneCountryTrigger: '7rem', // 112px — Task 797: PhoneField.tsx triggerWidth (owner-specified,
                                    // Task 556 STOP-AND-ASK #1). Same value as `thumbnail`, distinct
                                    // rendered role (rule 3).
      truncateLabel: '7.5rem',   // 120px
      dashboardStatCardMinHeight: '6rem', // 96px — Task 1258 (D78-36): compact dashboard statistics tile
      dashboardTrendChartMinHeight: '15rem', // 240px — Task 1258: line chart plot and its state frame
      dashboardBarRowMinHeight: '2rem', // 32px — Task 1258: statistics row drawn with its bar
      dashboardPeriodColumn: '13.25rem', // 212px — Task 845 Pass 15, see the `MantineThemeOther` augmentation above for the full measurement
      dropdownPanel: '13.75rem', // 220px
      galleryNavDemoHeight: '16.875rem', // 270px — Task 824 R17 revision, D824-4/AC17 audit
      searchFieldMin: '12.5rem', // 200px — Task 923 R33 (Story 077): the AdminListingsView search field was squeezed to 12px by two long-label selects
      compactTrigger: '17.5rem', // 280px
      avatarCropArea: '18rem', // 288px — Task 842: AvatarCropModal crop-area height (was Tailwind h-72, AvatarCropModal.tsx:104)
      emptyState: '22.5rem',     // 360px
      dashboardChartMinHeight: '24rem', // 384px — Task 845: line chart / donut chart area min height (spec v3.3 §17.2 ADM-10)
      galleryNavDemoWidth: '30rem', // 480px — Task 824 R17 revision, D824-4/AC17 audit
      prose: '36rem',            // 576px
      richTextControlSize: '1.625rem', // 26px — Task 868 R27, D868-5: Mantine's own RichTextEditor control size (@mantine/tiptap/styles.css .m_c2207da6[data-variant='default'])
      richTextContentMinHeight: '10lh', // Task 868 R24: ten lines, as the legacy `Textarea` `minRows={10}`
      ctaSection: '42rem',       // 672px
      content: '48rem',          // 768px
      siteHeaderBar: '4rem',      // 64px — Task 879: HeaderView `.bar` height ≥390px (R3/F7)
      siteLogo: '1.75rem',        // 28px — Task 989: HeaderView saved logo height, the wordmark line height (`lineHeight.siteWordmark`)
      providerLogoTile: '2.25rem', // 36px — Task 879: AuthSheet company-logo tile (R10)
      dashboardListingThumb: '2.5rem', // 40px — Task 854: AGT-10 results-table cover thumbnail (spec §17.3)
    },
    // Task 784 Revision 3 (D69-18) — see the `MantineThemeOther` augmentation above for full
    // per-role provenance. Every value below is an exact, one-time migration of a cited pre-D69-16
    // source, never a fresh detector-driven invention.
    letterSpacing: {
      filterHeading: '0.05em',
    },
    // Task 822 (§3.3) — see the `MantineThemeOther` augmentation above for full per-role provenance.
    lineHeight: {
      passwordHintRow: '1rem',        // 16px
      authNoteParagraph: '1.21875rem', // 19.5px
      notificationGlyph: '1.5rem',    // 24px
      lightboxCounter: '1.25rem',     // 20px — Task 825: LightboxView counter (was text-sm)
      siteWordmark: '1.75rem',        // 28px — Task 879: HeaderView wordmark line height (R4)
    },
    tooltip: {
      inlinePadding: '0.875rem',  // 14px — §25.2 §6k chrome (px-3.5)
      multilineWidth: '16.25rem', // 260px — §25.2/§25.4 Task 526 wrap fix
    },
    listingSkeleton: {
      mediaRatio: 4 / 3,
      featured: {
        lineHeights: [12, 16, 16, 20, 12] as const,
        firstLineWidth: 80,
        thirdLineWidthPercent: '75%',
        fourthLineWidth: 128,
      },
      latest: {
        lineHeights: [12, 16, 20, 12] as const,
        firstLineWidth: 80,
        thirdLineWidth: 112,
      },
    },
    layout: {
      authFormMaxWidth: 400,
      emptyStateMinBlockSize: 200,
      listingContactStickyOffset: 80,
      footerGridGap: 40,
      headingBlockGap: 40,
      phoneCountryDropdownMinWidth: 240,
      listingsFiltersSkeletonRowHeight: 32,
      iconButtonIndicatorOffset: 12,
      iconButtonIndicatorSize: 20,
      notificationPanelWidth: 320,
      notificationPanelMaxHeight: 480,
      listingCardListThumb: { base: 128, sm: 176 }, // Task 741 R64: MantineListingCardPattern list photo column (8rem / 11rem)
      heroSearchFallbackHeight: { base: 279, sm: 175, md: 123 }, // Task 797: HeroSearchFallback.tsx
                                                                  // Skeleton h — measured (see the
                                                                  // component's own docblock)
      appShellNavbarWidth: 240,   // Task 852: MantineAppShellFoundation default navbar width (spec §17.1)
      appShellHeaderHeight: 60,   // Task 852: MantineAppShellFoundation default header height
      adminTopBarHeight: 72,      // Task 852: AdminShell's own top-bar height (spec §17.1, all widths)
      tableTitleColumnWidth: '12.5rem', // 200px — Task 857 R19: table title column (legacy `max-w-50`, §7.3 (a))
      editLayoutSidebarWidth: 288,      // Task 957 R2-1: AdminEditLayout sidebar from 1024px (legacy `lg:w-72`)
      editLayoutSidebarWidthWide: 320,  // Task 957 R2-1: AdminEditLayout sidebar from 1280px (legacy `xl:w-80`)
      editLayoutSidebarStickyTop: 80,   // Task 957 R2-1: AdminEditLayout sidebar sticky offset from 1024px (legacy `lg:top-20`)
    },
    overlay: {
      dragHandle: {
        width: '2.5rem',  // 40px
        height: '0.25rem', // 4px
      },
    },
    // Task 845 (D845-1, spec v3.3 §17.2 ADM-10/§17.3 AGT-03/04/05) — see the `MantineThemeOther`
    // augmentation above for full provenance. Each value is a `theme.colors` reference
    // (`'<colour>.<shade>'`), never a hex/rgb literal; resolved through `resolveThemeColor`
    // (`patterns/dashboardChartTheme.ts`) for both the ApexCharts options and the legend swatch, via
    // `theme.colors[name][shade]`. Distinct colours per series so no
    // two of the three shipped metrics (views/WhatsApp/inquiries) collide.
    // Revised 2026-09-18, second owner correction — the shade-7/`brand`-red set from the first
    // correction read as saturated "brand" colour, not the soft, muted palette TailAdmin's own
    // Line/Bar/Pie references actually use. Moved to paler shades of the same hues (3-5, not
    // 6-7), matched where possible to a value TailAdmin's own reference already measures exactly:
    // `orange.4` (`#fd853a`) is TailAdmin's own measured donut-segment orange
    // (`rgba(253,133,58)`, demo.tailadmin.com/pie-chart) verified live 2026-09-18, and
    // `purple.3` (`#bdb1f9`) is a near-exact match for its measured lavender segment
    // (`rgba(189,180,254)`). No hex/rgb literal here — every value is still a `theme.colors`
    // reference; only the shade index moved.
    // Task 845 Pass 10 (owner-provided reference): warm-pastel palette, replacing the previous
    // saturated brand-colour set the owner rejected on sight — see the `dustyRose`/`warmSage`/
    // `mutedLilac`/`warmGold`/`warmLatte` tuples above for each colour's cited source pixel.
    chartSeries: {
      recordedViews: 'dustyRose.4',
      whatsappClicks: 'warmSage.4',
      formInquiries: 'mutedLilac.4',
      chatThreads: 'warmGold.4',
      chatInboundMessages: 'warmLatte.4',
    },
    // Task 845 Revision 1 (W1) — see the `MantineThemeOther` augmentation above for full
    // per-key provenance. Every value is the exact pre-Revision-1 literal it replaces.
    dashboardChart: {
      donutSize: 200,
      semiDonutSize: 220,
      radialSize: 180,
      radarSize: 100,
      barColumnWidthDense: '80%',
      barDenseSlotWidth: 12,
      barCategoryMaxShare: 0.5,
      radarLabelOffset: 10,
      barRadius: 4,
      donutBorderRadius: 8,
      donutSpacing: 3,
      expandOffset: 10,
      lineStrokeWidthPrimary: 2.5,
      lineStrokeWidthSecondary: 1.5,
      radarStrokeWidth: 2,
      semiDonutStrokeWidth: 3,
      radarFillOpacity: 0.25,
      gradientOpacityPrimary: 0.35,
      gradientOpacitySecondary: 0.16,
      legendInactiveOpacity: 0.35,
      hoverMarkerSize: 5,
      animationSpeed: 400,
      defaultShade: 6,
      shadeCollisionStep: 2,
      donutHoleSize: '62%',
      semiDonutHoleSize: '60%',
      radialHollowSize: '56%',
      barColumnWidth: '40%',
      lineGradientStops: [0, 90, 100],
      sparklineMinWidth: 96, // Task 1258 (D78-36): minimum sparkline width of a compact tile; the chart fills its container above it
      sparklineHeight: 40, // Task 1258 (D78-36): sparkline canvas of a compact tile
      statTextMinWidth: 112, // Task 1256 Revision 1, Task 1258: minimum of the stat card's text block beside a chart
    },
    // Task 1235 (O1234-10, S39) — see the `MantineThemeOther` augmentation above; the fills are stops of colours the theme already holds
    chat: {
      ownBubbleBg: 'var(--mantine-color-chat-0)',
      otherBubbleBg: 'var(--mantine-color-gray-0)',
      unreadDot: 'var(--mantine-color-yellow-5)',
      activeRowBg: 'var(--mantine-color-brand-1)',
      activeRowBar: 'inset 4px 0 0 var(--mantine-color-brand-7)',
      activeRowText: 'var(--mantine-color-gray-8)',
      bubbleMaxWidth: '80%',
      linkCardWidth: '20rem',
      linkCardRatio: 1200 / 630,
    },
    // Task 891 review 5 (F13 item 1) — see the `MantineThemeOther` augmentation above for each
    // key's provenance. Every value is the exact pre-existing `RangeDatePicker.tsx` literal it
    // replaces (Task 561 §6t; Task 774's measured dropdown floors) — D891-1 keeps every size.
    rangeDatePicker: {
      dayCell: 39,
      weekdayRowHeight: 24,
      monthTriggerWidth: 150,
      yearTriggerWidth: 100,
      monthDropdownMinWidth: 190,
      yearDropdownMinWidth: 140,
      mobileListHeight: '45dvh',
      twoMonthsMinWidth: 700,
    },
  },

  // Component-level defaults aligned to TailAdmin density (§1.4 / §1b).
  components: {
    // TailAdmin control density: 14px text (text-sm/text-theme-sm — the source-of-truth
    // default), NOT Mantine's 16px md. Heights pinned to 44px (TailAdmin h-11) for touch.
    Button: {
      defaultProps: { radius: 'lg', size: 'sm' }, // 14px text (TailAdmin text-sm)
      // Task 587 — §6a-link resting text = gray-700 by default for variant="transparent" when no
      // explicit `color` prop is passed (Logout passes color="red" and must keep winning via
      // Mantine's own variantColorResolver). This MUST live in `vars`, NOT `styles`: Mantine's
      // getStyle() merge order applies `styles` (theme + instance) BEFORE `vars` (the component's
      // own built-in --button-color from variantColorResolver, which is always non-empty) — so a
      // `styles`-level override of a CSS var the built-in resolver also sets is silently discarded
      // (verified empirically via an isolated render probe: a `styles`-level attempt resolved to
      // `--mantine-color-brand-light-color`, not gray-7). `vars` participates in the SAME merge
      // stage as the built-in resolver and is applied after it (same technique as the Progress/
      // Slider `vars` overrides above), so it wins.
      //
      // Task 589 — the `outline`/`default` §6l "secondary" chrome (Task 527 fix #6) was ALSO a
      // `styles`-level override and hit the SAME precedence bug: a fresh isolated-render probe
      // (before this task's edit) proved --button-bg/--button-color/--button-bd/--button-padding-x
      // were ALL silently discarded — `outline` was rendering Mantine's stock BRAND-colored
      // border+text (var(--mantine-color-brand-outline)), not the intended neutral gray-700/
      // white/gray-2 look; only `box-shadow` (a real CSS property, not a resolver var) took effect.
      // Relocated here for the same reason as the transparent branch above. Gated on
      // `color === undefined` so an explicit `color` prop (e.g. `variant="outline" color="red"`
      // destructive actions) still resolves via Mantine's own variantColorResolver, unfrozen.
      // Hover: `--button-hover` is the var Mantine's own compiled `:hover` rule reads
      // (`background-color: var(--button-hover, ...)` — verified via `node_modules/@mantine/core/
      // styles.css`), so setting it via `vars` is legal per §18 (state selectors can't live in
      // inline styles/vars, but a var THEY read can) — gray-0 (#f9fafb) = §6l `hover:bg-gray-50`.
      // Note: neutral `default` and neutral `outline` now render identically (both = §6l
      // "secondary/outline" — a single reference row), which is intended, not a bug.
      vars: (_theme: MantineTheme, props: ButtonProps) => ({
        root: {
          // Task 781R (owner-directed fix, 2026-09-03): §6l's 16px (px-4) padding-inline was only
          // ever applied to the outline/default branch below. Mantine's own unthemed default for
          // filled/light (18px) leaked through untouched, producing a measured 18px-vs-16px
          // inconsistency between a selected (filled/light) and an unselected (default/outline)
          // Button anywhere the two sit as visual siblings (e.g. ListingsFilters.tsx's toggle
          // rows) — verified via live computed-style audit against `/uk/listings`'s filters
          // drawer. Moved out of the variant-gated block so every variant gets the same §6l
          // value; the color-resolver vars below stay gated (only outline/default legitimately
          // need a fixed neutral bg/text/border — filled/light still resolve color via Mantine's
          // own variantColorResolver, unaffected by this line).
          '--button-padding-x': '1rem', // §6l 16px (px-4) — all variants
          ...(props.variant === 'transparent' && props.color === undefined
            ? { '--button-color': 'var(--mantine-color-gray-7)' }
            : {}),
          ...((props.variant === 'outline' || props.variant === 'default') && props.color === undefined
            ? {
                '--button-bg': 'var(--mantine-color-white)',
                '--button-color': 'var(--mantine-color-gray-7)',
                '--button-bd': '1px solid var(--mantine-color-gray-2)',
                '--button-hover': 'var(--mantine-color-gray-0)', // §6l hover:bg-gray-50
              }
            : {}),
        },
      }),
      // rem exemption: minHeight is touch-target, not spacing. fontWeight=500 = TailAdmin font-medium.
      // height:'auto' lets root grow beyond minHeight when label wraps (minHeight still guarantees 44px).
      // label fix: Mantine ships white-space:nowrap on .mantine-Button-label — clips long labels (Task 502).
      // outline/default variant (Task 527 fix #6, §6l Buttons secondary) — box-shadow only; the
      // --button-bg/--button-color/--button-bd/--button-padding-x lines moved to `vars` above
      // (Task 589, precedence fix). box-shadow is a real CSS property (not a resolver var), so it
      // already applies correctly at the `styles` merge stage — no relocation needed.
      // Filled/primary variant is untouched (left to Mantine's variantColorResolver).
      styles: (_theme: MantineTheme, props: ButtonProps) => ({
        // Task 809 Revision 4 (owner rejection #4, 2026-09-10) — `root`'s `height: 'auto'` (Task
        // 502, kept below unchanged, preserves wrap-growth) leaves the inner content box's height
        // indefinite. Mantine's own `inner` rule is `display:flex; align-items:center; height:100%`
        // (`node_modules/@mantine/core/styles/Button.css`), which resolves to `auto` against an
        // indefinite parent height and collapses to the label's own line box. A `<button>` root
        // masks this — the UA centers a button's anonymous content box regardless — but `root`
        // rendered as `component={Link}` (an `<a>`, first introduced to this codebase by Task 809)
        // gets no such UA centering, so the label sits pinned to the top with `minHeight`'s padding
        // stranded underneath it. Fixed once, here, for every Button call site rendered as any
        // element — never per consumer, never in a feature-local style (agent-contract 16b).
        // `display` is the only property added to `root`; Mantine's own `:where([data-block])` rule
        // (`fullWidth`) sets `display:block; width:100%` and is unaffected — verified no stylesheet
        // in `src/` sets `display` on `.mantine-Button-root` (`grep -rn 'mantine-Button-root'
        // src --include=*.css` → one comment line only, no declaration). `inner` gains
        // `width:'100%'` — required because a flex `root` makes `inner` a flex item that would
        // otherwise shrink-to-fit its content, silently neutralizing `justify-content:
        // var(--button-justify)` (every `justify="flex-start"` button would read as centered) — and
        // `height:'auto'`, matching `root`'s own Task-502 wrap-growth contract instead of
        // reintroducing a fixed height on the inner.
        root: {
          minHeight: '2.75rem',
          fontWeight: '500',
          height: 'auto',
          display: props.fullWidth ? 'flex' : 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          ...(props.variant === 'outline' || props.variant === 'default'
            ? { boxShadow: 'var(--mantine-shadow-xs)' }
            : {}),
        },
        inner: {
          width: '100%',
          height: 'auto',
        },
        // Task 567 round-2 Fix 1 (owner 2026-07-09): wordBreak was 'break-word', which breaks
        // a word mid-character whenever a flex-squeezed row runs out of room (e.g. uk "Secondary" ->
        // "Second|ary"). 'normal' + overflowWrap:'break-word' wraps at spaces first; a single
        // token is only broken as the LAST resort when it alone can't fit its line (320px h-scroll
        // guard), never as the default behavior for a multi-word label in a tight row.
        // Task 923 (R33, owner D6): Mantine's compact buttons set `line-height: 1`, so a label that wraps stacked its lines on a
        // 14px pitch with their text boxes overlapping; the theme `sm` line height keeps a wrapped label readable.
        // Task 1269: Mantine 9 trims the label's box to its letters; the label keeps its line box.
        label: { whiteSpace: 'normal', overflow: 'visible', wordBreak: 'normal', overflowWrap: 'break-word', lineHeight: 'var(--mantine-line-height-sm)', textBoxTrim: 'none' },
      }),
    },
    // Task 957 Revision 10 (R10-2, Review 10 F50, owner decision O957-22 "one variable for all"): one canonical field height. Mantine sets `--input-height` inline on every field's wrapper
    // (`Input.mjs:43`, 36px for `sm`) and sizes the field, its sections and the number controls from it, so the wrapper takes the touch-target token and no field entry carries a height of its own.
    Input: {
      vars: (theme: MantineTheme) => ({ wrapper: { '--input-height': theme.other.touchTarget } }),
    },
    TextInput: {
      // inputWrapperOrder: description below input (owner UX decision, Task 503); Mantine default puts it above.
      defaultProps: { radius: 'lg', size: 'sm', inputWrapperOrder: ['label', 'input', 'description', 'error'] },
      styles: {
        // border/focus/error/placeholder chrome lives in input-chrome.css (Task 505) — inline styles freeze the cascade
        input: {
          color: 'var(--mantine-color-gray-8)', // §6 text — gray-800 (#1d2939)
        },
      },
    },
    // Task 957 Revision 9 (R9-1, AC48; Review 9 F46): the number fields of the listing form are `NumberInput`s; they take the canonical field look of `TextInput` above (the same values, none new).
    NumberInput: {
      defaultProps: { radius: 'lg', size: 'sm', inputWrapperOrder: ['label', 'input', 'description', 'error'] },
      styles: {
        // border/focus/error/placeholder/padding chrome lives in input-chrome.css (as TextInput's)
        input: {
          color: 'var(--mantine-color-gray-8)', // §6 text — gray-800 (#1d2939)
        },
      },
    },
    Textarea: {
      // inputWrapperOrder: description below input (Task 503 owner UX decision, matches TextInput)
      defaultProps: { radius: 'lg', size: 'sm', inputWrapperOrder: ['label', 'input', 'description', 'error'] },
      styles: {
        // border/focus/error/placeholder/padding/min-height chrome lives in input-chrome.css (Task 505/527/528)
        // — inline styles freeze the cascade. DO NOT put minHeight here: Mantine's <Textarea> renders via
        // TextareaAutosize, which throws a hard guard on ANY inline style.minHeight ("Using style.minHeight
        // for <TextareaAutosize/> is not supported. Please use minRows.") — Task 528 D1, §18.1/§18.2.
        input: {
          color: 'var(--mantine-color-gray-8)', // §6 text — gray-800
        },
      },
    },
    PasswordInput: {
      // inputWrapperOrder: description below input (Task 503 owner UX decision, matches TextInput/Textarea)
      // Task 923 (R33, owner D6): the show-password toggle is a 44px target (Mantine's own is 26px) and its right section is as wide as it.
      // The size is the Styles API `visibilityToggle` slot, not `visibilityToggleButtonProps`: a consumer passes that prop for its aria-label and
      // it would replace a default.
      defaultProps: { radius: 'lg', size: 'sm', inputWrapperOrder: ['label', 'input', 'description', 'error'], rightSectionWidth: '2.75rem', visibilityToggleIcon: passwordEye },
      styles: (theme: MantineTheme) => ({
        // border/focus/error/placeholder chrome lives in input-chrome.css (Task 505) — inline styles freeze the cascade
        input: {
          color: 'var(--mantine-color-gray-8)', // §6 text — gray-800
        },
        // the section spans the field's border box (it is positioned in the padding box, inside the border), so the 44px toggle lies
        // inside it instead of 1px past it on both sides
        section: { insetBlock: `calc(-1 * ${theme.other.borderWidth.hairline})` },
        visibilityToggle: { minWidth: '2.75rem', minHeight: '2.75rem' },
      }),
    },
    Select: {
      defaultProps: { radius: 'lg', size: 'sm' }, // 14px text
    },
    Checkbox: {
      // size='xs' → 16px box (sm ≈ 20px, too large per §6f); body min-height 44px touch target;
      // label font-size reset: xs-size defaults to 12px, §6f requires 14px (sm).
      defaultProps: { radius: 'sm', size: 'xs' },
      styles: {
        root:  arrowCursor,
        body:  { minHeight: '2.75rem', alignItems: 'center' }, // ≥44px touch (rem — same exemption as Button/TextInput)
        label: { fontSize: 'var(--mantine-font-size-sm)', color: 'var(--mantine-color-gray-7)' }, // §6f 14px / gray-7
      },
    },
    Radio: {
      // Owner decision 2026-10-02 ("20px circle, 10px dot (Recommended)"), GR-3f, §6g: size='sm' → 20px circle,
      // checked dot 10px via --radio-icon-size. The earlier 16px ring / 6px dot rasterised as facets and a rounded
      // square at device scale 1. Set here once; no consumer or Story sets size or these variables.
      // body min-height 44px touch target; label font-size reset to 14px (sm), §6g.
      defaultProps: { size: 'sm' },
      vars: () => ({
        root: { '--radio-icon-size': '0.625rem' }, // 10px dot (rem — same exemption as the 44px body)
      }),
      styles: {
        root:  arrowCursor,
        body:  { minHeight: '2.75rem', alignItems: 'center' }, // ≥44px touch (rem — same exemption as Button/Checkbox)
        label: { fontSize: 'var(--mantine-font-size-sm)', color: 'var(--mantine-color-gray-7)' }, // §6g 14px / gray-7
      },
    },
    // Task 857 R49 (§23.7 "A choice"): a bordered radio card. The checked tint and the focus/disabled chrome live in
    // `input-chrome.css`'s Radio block; the card itself only sets radius, border and padding here.
    RadioCard: {
      defaultProps: { radius: 'md', withBorder: true, p: 'md' },
    },
    // The card's indicator is the canonical radio circle: 20px with a 10px dot (GR-3f), like the `Radio` entry above.
    RadioIndicator: {
      defaultProps: { size: 'sm' },
      vars: () => ({
        indicator: { '--radio-icon-size': '0.625rem' }, // 10px dot (rem — same exemption as the `Radio` entry)
      }),
      styles: { indicator: arrowCursor },
    },
    Switch: {
      // size='sm' → 20px track height (closest to source 18.4px); density-correction-approved (Task 499).
      // body min-height 44px touch target; label font-size reset: sm-size may vary, §6h requires 14px.
      defaultProps: { size: 'sm' },
      styles: {
        root:  arrowCursor,
        body:  { minHeight: '2.75rem', alignItems: 'center' }, // ≥44px touch (rem — same exemption as Button/Checkbox)
        label: { fontSize: 'var(--mantine-font-size-sm)', color: 'var(--mantine-color-gray-7)' }, // §6h 14px / gray-7
      },
    },
    // InputWrapper: §6 label + §6d description treatment + owner no-asterisk policy (Task 503).
    // NOTE: InputLabel and InputDescription both call useStyles({ name: "InputWrapper" }) internally —
    // all three components share the same CSS module slots. theme.components.InputLabel /
    // InputDescription are no-ops; the single-source override is theme.components.InputWrapper.
    // owner decision (2026-06-26): all fields required by default → no `*`; optional fields use
    // a localized "(optional)" suffix inline in the label text instead of a Mantine asterisk.
    InputWrapper: {
      styles: {
        // §6: 14px (text-theme-sm), gray-700 (text-gray-700). Weight 600 (semibold) — owner override of
        // §6's fw500: Open Sans medium (500) is visually near-identical to 400, so labels use 600 for clear distinction.
        label: {
          fontSize: 'var(--mantine-font-size-sm)',
          fontWeight: 600,
          color: 'var(--mantine-color-gray-7)',
          marginBottom: '0.375rem', // §6l Form Elements — label→field gap 6px (Task 527 fix #3)
        },
        // suppress Mantine's red `*` asterisk globally — no asterisk anywhere, even if `required` is passed
        required: { display: 'none' },
        // §6d: 12px secondary text, gray-500
        description: {
          fontSize: 'var(--mantine-font-size-xs)',
          color: 'var(--mantine-color-gray-5)',
        },
      },
    },
    // SegmentedControl: TailAdmin §6c segment toggle (gray track, white active pill, shadow-xs).
    // color NOT set → Mantine varsResolver auto-sets --sc-shadow = var(--mantine-shadow-xs). ✅
    // fullWidth NOT set → content-width on desktop; swipe-scroll via ScrollArea <640 (owner P0, Task 489 precedent).
    // Already matches §6c: track bg gray-1 ✅ | active pill white ✅ | shadow-theme-xs ✅ | fw=500 ✅ | 14px ✅.
    // Added here: border-gray-2 (Mantine has no border by default) | active text gray-9 (--sc-label-color) |
    //             ≥44px label touch-target (2.75rem exemption — same as Button/Tabs) |
    //             item radius rounded-md/6px (indicator + label, distinct from container's lg/8px, §6c) |
    //             item horizontal padding 12px (px-3, §6c — vertical stays via minHeight+flex touch exemption).
    // Task 539 (Scope B, 2026-07-04) CLOSED the Task 489-era deferral: inactive label gray.5 + hover
    // gray.7 (both §6c) now live in input-chrome.css as stable-class [data-active]-scoped CSS rules —
    // Mantine's own default (:where() zero-specificity gray-7 resting / black hover) is beaten by our
    // higher-specificity class + :not() selectors. See input-chrome.css "SegmentedControl" section.
    SegmentedControl: {
      defaultProps: { radius: 'lg', size: 'sm' },
      styles: {
        root: {
          border: '1px solid var(--mantine-color-gray-2)',
        },
        indicator: {
          borderRadius: 'var(--mantine-radius-md)', // §6c item radius — 6px (rounded-md), distinct from container's 8px
        },
        label: {
          minHeight: '2.75rem',     // ≥44px touch target (rem exemption — same as Button/Tabs)
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 'var(--mantine-radius-md)', // §6c item radius — 6px (rounded-md)
          paddingInline: '0.75rem', // §6c item padding — px-3 = 12px
          // Task 923 (R33, owner D6): Mantine's stock `overflow: hidden; text-overflow: ellipsis` is lifted; a label never ends in an
          // ellipsis (the row swipe-scrolls instead, see `FavoritesTypeFilter` / `MantineDashboardPeriodControl`).
          overflow: 'visible',
          textOverflow: 'clip',
          '--sc-label-color': 'var(--mantine-color-gray-9)', // §6c active text = gray-900
        },
      },
    },
    // Avatar: pill radius (TailAdmin rounded-full). Size 40 = standard composite-cell consumer; size 44 = form/input row.
    // Size is NOT baked in here — passed by consumers (40 default, 44 form).
    Avatar: {
      defaultProps: { radius: 'pill' },
      // Owner, 2026-12-23: initials in the primary colour are readable. Mantine writes them in the index-7 stop on its own
      // 10% tint, 3.14:1. The index-9 stop keeps 4.5:1 over white and over gray-50 (WCAG 2.2 SC 1.4.3); index 8 does not
      // over gray-50. Only the text colour of the `light` placeholder changes.
      vars: (_theme: MantineTheme, props: { color?: string; variant?: string }) =>
        props.color === 'brand' && (props.variant ?? 'light') === 'light' ? { root: { '--avatar-color': 'var(--mantine-color-brand-9)' } } : { root: {} },
    },
    // ThemeIcon (Task 782, R2/§3.1) — Mantine's own built-in scale tops out at `xl`=44px
    // (`node_modules/@mantine/core/styles/ThemeIcon.css`: --ti-size-xs/sm/md/lg/xl = 18/22/28/34/44)
    // and has no key at all above it. The project measured 4 ThemeIcon call sites needing a size
    // outside that native ladder (24 sits between native sm/md; 48/56/64 sit above xl) — extending,
    // not replacing, Mantine's own mechanism: ThemeIcon's `getSize(size, 'ti-size')` resolves a
    // STRING `size` prop to `var(--ti-size-{key})` (`get-size.cjs`), so defining these 4 additional
    // `--ti-size-*` custom properties here lets a consumer pass `size="decorative"` /
    // `size="hero"` / `size="spotlight"` / `size="colossal"` and get the exact project pixel value —
    // no raw number at any call site (R2). Values/names are the SAME 4 `theme.other.iconSize` rungs
    // that already cover these exact pixel values, so one semantic name means the same thing whether
    // consumed as a plain number (lucide) or a ThemeIcon token string.
    //
    // Mechanism verified by reading Mantine's own merge code (not assumed — A1's stated risk):
    // `resolve-vars.cjs` -> `mergeVars.cjs` merges the built-in `varsResolver` output with
    // `theme.components.ThemeIcon.vars` output per-selector, per-key (`Object.keys(current[key])`
    // spread) — since the built-in resolver's `root` object only ever sets `--ti-size` (not
    // `--ti-size-decorative` etc.), there is no key collision: both sets of custom properties survive
    // on the same inline `style` object. `--ti-size: var(--ti-size-decorative)` (built-in, when
    // `size="decorative"` is passed) then resolves against the `--ti-size-decorative` value this
    // block defines — a real, source-verified mechanism, not an assumption requiring a runtime
    // fallback. AC2's computed-style capture is the rendered proof of this reading.
    ThemeIcon: {
      vars: (theme: MantineTheme) => ({
        root: {
          '--ti-size-decorative': `${theme.other.iconSize.decorative}px`, // 24px
          '--ti-size-hero': `${theme.other.iconSize.hero}px`,             // 48px
          '--ti-size-spotlight': `${theme.other.iconSize.spotlight}px`,   // 56px
          '--ti-size-colossal': `${theme.other.iconSize.colossal}px`,     // 64px
        },
      }),
    },
    // Badge: pill radius, light variant, sm size, fw=500 (TailAdmin status badge standard).
    // Mantine's OWN Badge CSS hardcodes 10px/uppercase/700/letter-spacing per size, independent of
    // theme.fontSizes. §6l Addendum (Task 528 D2, corrects Task 527 fix #9): the app's STATUS badges
    // (Active/Pending/Blocked/Archived) are the 12px `text-theme-xs` variant (§6b line 62:
    // `text-theme-xs rounded-full px-2 py-0.5 font-medium`), NOT the 14px large variant — our theme
    // default `size='sm'` is the status default, so it must map to 12px/500/padding 2×8/line-height
    // 18px, not 14px. The 14px variant remains reachable via `size='md'` for a consumer that needs
    // it (untouched — no current consumer relies on 'md'/'lg'/'xl' via the 'sm' default).
    Badge: {
      // Task 859 Revision 7 (owner decision D78-26, 2026-10-08): the canonical badge look is the one the `ListingCard`
      // Story shows: Mantine's `filled` variant, which draws the colour's index-7 stop (primaryShade:7) with white text.
      // It is the same on white, gray-50 and photo surfaces, so there is no second (light/tint) look and no per-surface
      // variant: D78-21's light tint is withdrawn. `MantineBadge` is the only caller and passes a meaning, never a look.
      defaultProps: { radius: 'pill', variant: 'filled', size: 'sm' },
      // The one other look a badge has, owned here and not in a caller: the `light` variant is the neutral count chip
      // (inside a light host button or beside a tab label, `MantineBadge` `count` `neutral`) and the `neutral` tone (a
      // label in a row or a dialog, owner O1152-15 b, Task 1152): the colour's index-2 tint with its index-7 text
      // (gray-2 / gray-7, owner correction 2026-07-09). A badge over a photo (the `onPhoto` tone, owner O1152-17) and
      // every other tone and status are `filled`.
      vars: (theme: MantineTheme, props: BadgeProps) => {
        if (props.variant !== 'light') return { root: {} }
        const parsed = parseThemeColor({ color: props.color ?? theme.primaryColor, theme })
        if (!parsed.isThemeColor) return { root: {} }
        return {
          root: {
            '--badge-bg': `var(--mantine-color-${parsed.color}-2)`,
            '--badge-color': `var(--mantine-color-${parsed.color}-7)`,
          },
        }
      },
      styles: (_theme: MantineTheme, props: BadgeProps) => {
        const size = props.size ?? 'sm'
        return {
          // Task 859 R84 (D6, GR-3j): a badge never cuts its label. The pill grows with a label that does not fit one
          // line (`height: auto`, never below Mantine's own badge height) and the label wraps instead of ellipsising.
          // A label that fits keeps its single-line pill. `circle` keeps width == height (see below).
          label: {
            whiteSpace: 'normal',
            overflow: 'visible',
            textOverflow: 'clip',
          },
          root: {
            fontWeight: 500,
            // Mantine's stock Badge root also ends in `text-overflow: ellipsis` (hidden overflow): lifted with the label's, Task 923 R33
            overflow: 'visible',
            textOverflow: 'clip',
            textTransform: 'none',
            letterSpacing: 'normal',
            ...(!props.circle && { height: 'auto', minHeight: 'var(--badge-height)' }),
            // Task 781R — `circle` (Mantine's own native round-counter mod, e.g. a filter-count
            // badge inside a button) must NOT inherit the §6b oval-pill height/padding override
            // below: Mantine's own `[data-circle]` CSS class sets `width: var(--badge-height)` +
            // `padding-inline: 0.125rem` so width==height renders a true circle, but this file's
            // `styles` callback applies as an inline `style` attribute — which always wins over
            // that external class for the same physical properties (verified precedent elsewhere
            // in this file: the Button `vars`-vs-`styles` precedence notes above). Forcing
            // `height:'auto'`/`padding:'0.125rem 0.5rem'` here would fight the circle's own
            // width==height contract and render an oval, not a circle.
            ...(!props.circle && (size === 'sm' || size === 'xs') && {
              fontSize: '0.75rem',           // §6b/§6l Addendum — text-theme-xs 12px
              lineHeight: '1.125rem',        // §6l Addendum — 18px (text-theme-xs cited value)
              height: 'auto',
              padding: '0.125rem 0.5rem',    // §6b px-2 py-0.5 — 2px 8px
            }),
            ...(props.circle && (size === 'sm' || size === 'xs') && {
              fontSize: '0.75rem',           // §6b/§6l Addendum — text-theme-xs 12px, kept for circle too
            }),
          },
        }
      },
    },
    // Text and Anchor (Task 859 R85, D6, GR-3i/GR-3j): a word or e-mail longer than its box breaks inside the word
    // instead of running past it; text that fits renders unchanged.
    Text: {
      styles: { root: { overflowWrap: 'break-word' } },
    },
    // An Anchor rendered as a `button` is a standalone text action ("← Back to login"), not a link inside a sentence: it reaches the
    // 44px touch token (Task 923 R33, the AuthSheet finding), as every other mobile-reachable control.
    Anchor: {
      styles: (theme: MantineTheme, props: { component?: unknown }) => ({
        root: {
          overflowWrap: 'break-word',
          ...(props.component === 'button' && {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: theme.other.touchTarget,
            minWidth: theme.other.touchTarget,
          }),
        },
      }),
    },
    // Card: flat-border, 2xl radius (16px), lg padding (20px). No shadow (shadow only on popovers).
    // Border color: gray-2 (#e4e7ec) via scoped CSS variable override (Task 527 fix #7, §6l Cards —
    // corrected from gray-1; live TailAdmin /cards is gray-200, not gray-100. Paper intentionally
    // left at gray-1 — not cited in Task 527's scope, kept as previously decided).
    // Task 957 Revision 3 (R3-6, F22): the variant `selected` is the selected-card look — a primary frame `theme.other.borderWidth.selectedCard` (2px) wide, as `main` drew the cover photo tile
    // (`border-2 border-primary`). The card keeps its 1px border (now primary: Paper's `withBorder` colour is its own, so `borderColor` is set here) and the rest of the frame is an outline of the
    // difference (`selectedCard` − `hairline`, 1px) drawn outside it, so a selected card and the others have the same size and a row of cards stays aligned. A card without the variant keeps the
    // flat border above.
    // Task 1242 Revision 1 (R1-4): every card takes Mantine's focus ring class. `Paper`, the card's root, sets `outline: 0`, which hid the ring of a card that is a link or takes focus; the class
    // draws it on `:focus-visible` only, so a card that takes no focus does not change.
    Card: {
      defaultProps: { radius: '2xl', padding: 'lg' },
      classNames: { root: 'mantine-focus-auto' },
      styles: (theme: MantineTheme, props: { variant?: string }) => ({
        root: props.variant === 'selected'
          ? {
              borderColor: 'var(--mantine-primary-color-filled)',
              outline: `calc(${theme.other.borderWidth.selectedCard} - ${theme.other.borderWidth.hairline}) solid var(--mantine-primary-color-filled)`,
            }
          : { '--mantine-color-default-border': 'var(--mantine-color-gray-2)' },
      }),
    },
    // Paper: matches Card for consistent admin surface chrome.
    Paper: {
      defaultProps: { radius: '2xl' },
      styles: {
        root: { '--mantine-color-default-border': 'var(--mantine-color-gray-1)' },
      },
    },
    // Modal desktop radius = 8px (defaultProps.radius='lg', Task 527 fix #11 — the theme's own
    // stated default; MantineModal.tsx no longer overrides it with a hardcoded radius="md").
    // header styles: title→body gap 8px (Task 527 fix #12, §6l composition rhythm) — Mantine's
    // ModalBase header padding defaults to spacing-md (16px) on every side; body's own top padding
    // resets to 0 when a header is present, so header's bottom padding IS the title→body gap.
    // Task 859 Revision 3 (D78-22): the dialog content takes the 24px `3xl` corner of TailAdmin /modals. The content is
    // a Mantine `Paper`, and the Paper entry below sets `--paper-radius` to 16px inline, which is what painted; the
    // content therefore sets its own `--paper-radius` here, for both `Modal` and `Modal.Root` (same styles name).
    // Task 859 Revision 7 (R51, owner O78-13 return): a dialog scrolls only its content. The content is a flex column
    // that clips (`overflow: hidden`, so the 24px corners are never crossed by a scrollbar); the header and the footer
    // are non-scrolling flex children, and only the body is the scroll region (`flex: 1; min-height: 0`). It is the same
    // split `ResponsiveBottomSheet` uses below 640 (`bottomSheetDrawerStyles.body`), and Lahomes' scrollable modal.
    // Task 859 Revision 8 (R55, owner O78-13 return): the header keeps its natural height in every state. In a flex column
    // a flex item shrinks by default (`flex-shrink: 1`), so a body that overflowed squeezed the header below its content
    // (77px measured as 60-69.5px) and left a band of scrolled body content between the header box and its divider.
    // The footer is already `flex="none"`; only the body is allowed to shrink (`flex: 1; min-height: 0`).
    Modal: {
      defaultProps: { radius: '3xl', centered: true },
      styles: {
        header: { paddingBottom: '0.5rem', flexShrink: 0 }, // §6l 8px; never squeezed by an overflowing body (R55)
        content: {
          '--paper-radius': 'var(--mantine-radius-3xl)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        },
        body: { flex: 1, minHeight: 0, overflowY: 'auto' },
      },
    },
    ModalRoot: {
      defaultProps: { radius: '3xl' },
    },
    // Drawer shares Modal's ModalBase header/body composition — same title→body 8px rhythm (Task 527 fix #12).
    Drawer: {
      defaultProps: {},
      styles: {
        header: { paddingBottom: '0.5rem' }, // §6l 8px
      },
    },
    // Task 1269: Mantine 9 hides a tooltip whose target is scrolled out of view; it stays, as before.
    Tooltip: {
      defaultProps: { hideDetached: false },
    },
    // Popover / Menu (MantinePopover / MantineDropdownMenu / MantineNavigationMenu desktop panels) —
    // §6l Dropdowns (Task 527 fix #8) + §6l Addendum (Task 528 D3, corrects Popover radius): Popover
    // container radius 12px (`rounded-xl`, measured live on /popovers + /modals) + 1px gray-200 border
    // + padding 12px + shadow-theme-lg. Dropdowns/Menu stay 16px (`rounded-2xl`) — intentionally
    // different container, per the Addendum. Menu items: 14px / gray-700 / padding ~10x12 / radius 8px.
    // shadow:'lg' below now resolves to the CORRECT TailAdmin shadow-theme-lg value — Task 528 left this
    // referencing Mantine's stock 'lg' shadow scale (wrong value, right key); Task 530 closed the gap by
    // overriding theme.shadows.lg itself (see §5), so no change was needed here — single-source fix.
    Popover: {
      // §6l Addendum — 12px (was '2xl'/16px). Task 1269: Mantine 9 keeps an open list on the side it opened; it may change side again.
      defaultProps: { radius: 'xl', shadow: 'lg', preventPositionChangeWhenVisible: false },
      styles: {
        dropdown: {
          border: '1px solid var(--mantine-color-gray-2)',
          padding: '0.75rem', // §6l 12px
        },
      },
    },
    Menu: {
      defaultProps: { radius: '2xl', shadow: 'lg' },
      styles: {
        dropdown: {
          border: '1px solid var(--mantine-color-gray-2)',
          padding: '0.75rem', // §6l 12px
        },
        item: {
          fontSize: 'var(--mantine-font-size-sm)',     // §6l 14px
          // §6l gray-700, unless the item asks for a colour (owner, 2026-12-28: red items were gray on desktop)
          color: 'var(--menu-item-color, var(--mantine-color-gray-7))',
          padding: '0.625rem 0.75rem',                  // §6l ~10x12
          borderRadius: 'var(--mantine-radius-lg)',     // §6l 8px
        },
      },
    },
    // Combobox (MantineCombobox desktop dropdown, Task 537 / P1.21) — semantically a "dropdown/menu"
    // item list (search + select rows), NOT a content-card Popover, so it mirrors the Menu block
    // above exactly (§6l "Dropdowns/menus" row: container 16px/`rounded-2xl`, 1px gray-200 border,
    // 12px padding, shadow-theme-lg; items 14px/gray-700/padding~10x12/radius-lg=8px) rather than
    // inheriting Popover's 12px `xl` radius through Mantine's low-level Combobox↔Popover component
    // chain (verified live: without this block the dropdown rendered at 12px, the Popover value —
    // an unintentional accidental inheritance, not a deliberate choice).
    Combobox: {
      defaultProps: { radius: '2xl', shadow: 'lg' },
      styles: {
        dropdown: {
          border: '1px solid var(--mantine-color-gray-2)',
          padding: '0.75rem', // §6l 12px
        },
        option: {
          fontSize: 'var(--mantine-font-size-sm)',     // §6l 14px
          color: 'var(--mantine-color-gray-7)',         // §6l gray-700
          padding: '0.625rem 0.75rem',                  // §6l ~10x12
          borderRadius: 'var(--mantine-radius-lg)',     // §6l 8px
        },
      },
    },
    // Progress (MantineProgress, Task 539 / P1.23) — §6 Progress row: track gray-200/#e4e7ec, fill
    // brand, `rounded-full` (pill), heights 8/12/16/20px (sm/md/lg/xl). Track color and fill color
    // need NO override — Mantine's own defaults already resolve to `--mantine-color-gray-2` (#e4e7ec)
    // and `theme.primaryColor` ('brand') respectively (verified against the shipped
    // `@mantine/core/styles/Progress.css`, not assumed). Only radius (global default is `lg`/8px, not
    // a pill) and the size→height scale (Mantine's own default sm/md/lg/xl = 5/8/12/16px, not the §6
    // 8/12/16/20 scale) need an explicit override.
    //
    // `styles.section` — Mantine's own CSS only rounds the START side of a section that matches BOTH
    // `:first-of-type`/`:last-of-type` (single-section case, which this primitive always is): its
    // `:first-of-type` rule (`border-radius:0` then re-adds only the two START corners) is later in
    // source order than `:last-of-type` and wins at equal specificity, so the END corners stay square
    // (verified via getComputedStyle: 9999px/0/0/9999px — left rounded, right square). §6 requires a
    // full pill/capsule fill regardless of value, so both ends are forced round here.
    Progress: {
      defaultProps: { radius: 'pill' },
      vars: (_theme: MantineTheme, props: ProgressProps) => {
        const SIZE_PX: Record<string, string> = {
          xs: '0.25rem', // 4px — the navigation progress line (Task 1213)
          sm: '0.5rem',  // §6 8px
          md: '0.75rem', // §6 12px
          lg: '1rem',    // §6 16px
          xl: '1.25rem', // §6 20px
        }
        const size = typeof props.size === 'string' ? props.size : 'md'
        return { root: { '--progress-size': SIZE_PX[size] ?? SIZE_PX.md } }
      },
      styles: {
        section: {
          borderRadius: 'var(--progress-radius)',
        },
      },
    },
    // Skeleton (Task 550 correction — §6n-LIVE, supersedes Task 544's zero-override closure) —
    // the owner rejected Task 544's "no dedicated component / reuse Progress's gray-200 token"
    // closure under clause 16a: TailAdmin DOES have a skeleton placeholder — live-captured by the
    // orchestrator on the Layouts dashboards (`demo.tailadmin.com/layout-one`), an earlier "verified
    // absent" note was wrong (the placeholders are STATIC, no `animate-pulse`, which is why the first
    // probe missed them). Captured element: `class="h-40 rounded-xl border border-gray-200 bg-gray-50"`.
    // Real, capture-verified divergences fixed here:
    // - fill = gray-50 (index 0, `#F9FAFB`) — was gray-200 (index 2), Task 544's Progress-track reuse
    //   was the wrong analog. Still only fixable via `skeleton-chrome.css` (pseudo-element `::after`,
    //   unreachable via `vars`/`styles` — unchanged mechanism from Task 544, only the color changed).
    // - border = 1px solid gray-200 (index 2, `#E4E7EC`) — a NEW divergence Task 544 never had (no
    //   border existed before). Mantine's Skeleton has no border property at all in its own compiled
    //   CSS — a genuinely NEW rule, not fighting any existing one, so a plain `styles.root.border` is
    //   sufficient (reachable, no chrome CSS needed for this value).
    // - radius = 12px (`rounded-xl`) — was 8px (global `defaultRadius:'lg'` fallback). `radius` IS
    //   exposed via Skeleton's own `varsResolver` (`--skeleton-radius: getRadius(radius)` when set) —
    //   `defaultProps.radius:'xl'` resolves this directly, zero chrome CSS needed.
    // - animation — OWNER RULED (2026-07-05): KEEP Mantine's own shimmer/pulse (`animate:true` default)
    //   applied OVER these corrected tokens. TailAdmin's own placeholder is static, but the owner chose
    //   to retain Mantine's shimmer rather than match the live capture's stillness — an explicit,
    //   documented deviation, not an oversight.
    // `circle` still gives a true round shape via Mantine's own `--skeleton-radius:1000px` geometric
    // certainty, unaffected by the `radius:'xl'` default (the ternary in Skeleton's own varsResolver
    // only applies the `radius` prop when `circle` is false).
    Skeleton: {
      defaultProps: { radius: 'xl' },
      styles: {
        root: { border: '1px solid var(--mantine-color-gray-2)' }, // §6n-LIVE gray-200 border
      },
    },
    // Divider (Task 545 / P1.25) — §6o row: zip-cited `<hr class="my-1 border-gray-200 ...">` (dropdown
    // menu item separator) + `w-px bg-gray-200` (vertical toolbar divider) — both orientations share ONE
    // color token, gray-200/`#e4e7ec`. Mantine's own `--divider-color` defaults to
    // `--mantine-color-gray-3` (one shade off) via a NORMAL element style (`border-top`/`border-inline-
    // start` on the component's own root), not a pseudo-element like Skeleton — so `defaultProps.color`
    // alone is sufficient (`Divider.mjs`'s own `varsResolver` sets `--divider-color` from the `color` prop
    // via `getThemeColor`). Thickness (`--divider-size-xs` = 1px, the default `size`) and style
    // (`border-style` falls back to `solid` when `variant` is unset) already match §6o with zero config —
    // only color needs setting.
    Divider: {
      defaultProps: { color: 'gray.2' },
    },
    // ScrollArea (Task 546 / P1.26) — §6p row: zip-cited `.custom-scrollbar` utility
    // (`&::-webkit-scrollbar{width/height:6px}` + `&::-webkit-scrollbar-thumb{border-radius:infinity;
    // background-color:var(--color-gray-200)}`) — TailAdmin styles the NATIVE `::-webkit-scrollbar`;
    // Mantine's ScrollArea hides the native scrollbar entirely and renders its OWN overlay scrollbar DOM,
    // so this maps the same thickness/color/radius onto Mantine's overlay mechanism instead (see §6p for
    // the full native-vs-overlay reconciliation).
    // - scrollbarSize:6 → reachable real prop; ScrollArea.mjs's own varsResolver sets
    //   `--scrollarea-scrollbar-size: rem(scrollbarSize)` (Mantine default 12px) — resolves §6p's 6px.
    // - radius: ZERO-OVERRIDE — ScrollArea.module.css's own thumb rule reads
    //   `border-radius: var(--scrollarea-scrollbar-size)`, i.e. the SAME value as thickness; at 6px this
    //   already clamps to a full pill (radius > half the bar's own 6px thickness) — a geometric certainty,
    //   not a value to invent, same category as §6n Skeleton's circle zero-override.
    // - track: ZERO-OVERRIDE — the module's own scrollbar-track rule is already `background-color:
    //   transparent` at rest (Mantine adds a gray-0/dark-8 hover-only tint, a UX affordance §6p has no
    //   token to override, kept as-is).
    // - thumb color: NOT reachable via vars/defaultProps — hardcoded as a plain rule on the compiled
    //   module class (`:where([data-mantine-color-scheme='light']) .m_d8b5e363{background-color:
    //   rgba(0,0,0,.4)}`), the same "hardcoded on the component's own stylesheet" category as §6n Skeleton's
    //   pulse color — fixed via `scrollarea-chrome.css` (§18 precedent, same mechanism as
    //   `skeleton-chrome.css`), targeting the static `.mantine-ScrollArea-thumb` class Mantine always
    //   emits. Project is light-only (MantineRootProvider.tsx `defaultColorScheme="light"`) — no dark-mode
    //   branch needed.
    ScrollArea: {
      defaultProps: { scrollbarSize: 6 },
    },
    // Slider / RangeSlider (Task 548 / P1.27) — §6q row: NO dedicated slider/range component exists in
    // the TailAdmin zip (grep-confirmed across the whole archive, honest-negative fallback per §6q) —
    // every value below reuses an already-cited token/shape for the closest legacy/§6e analog, nothing
    // invented:
    // - filled track / thumb accent = brand — ZERO-OVERRIDE. Mantine's own light-mode default already
    //   resolves `--slider-color` to `--mantine-primary-color-filled` (brand-7 #EC5447, verified against
    //   compiled Slider.css) — matches the legacy `bg-primary` fill + `border-ring` thumb (both already
    //   brand via this project's `--ring`/primaryColor).
    // - empty track = gray-100 (`#f2f4f7`) — the gray token nearest the legacy `bg-muted` (`#F5F5F5`) by
    //   color distance (§6q honest-negative instruction — a different token than §6p's zip-cited gray-200,
    //   because THIS value has no zip source to trace to). `--slider-track-bg` is NOT part of Slider's own
    //   varsResolver (only size/color/radius/thumbSize are) — added via an EXTRA `vars` entry here, which
    //   MERGES with (does not replace) the component's internal resolver and still renders as an inline
    //   style on root, beating the compiled stylesheet's color-scheme-scoped rule (same mechanism Progress
    //   uses for `--progress-size`) — no `slider-chrome.css` needed for this value.
    // - track thickness = 4px / thumb = 12px — legacy `h-1`/`w-1` track + `size-3` thumb map EXACTLY onto
    //   Mantine's own built-in `size="xs"` preset (`--slider-size-xs: 4px`) + an explicit `thumbSize: 12` —
    //   no invented pixel value, both are cited existing tokens/props.
    // - radius = pill — legacy `rounded-full`. `Slider`'s OWN defaultProps set `radius:"xl"`, which (after
    //   this project's `theme.radius.xl` override to 12px, §5) resolves to a non-pill 12px corner — a real
    //   divergence, fixed by overriding to `radius:'pill'` (9999px, same lever as Progress/Badge/Avatar).
    //   `RangeSlider`'s OWN defaultProps do NOT set `radius` at all, so it already falls back to the
    //   compiled stylesheet's `1000px` default — ZERO-OVERRIDE for RangeSlider (left unset, not redundantly
    //   restated).
    // - focus ring = Mantine's own global `mantine-focus-auto` mechanism (thumb renders with
    //   `getStyles("thumb", {focusable:true})`) — a 2px solid `--mantine-primary-color-filled` (brand)
    //   outline on `:focus-visible` — ZERO-OVERRIDE: already brand-colored, matching §6e's focus-ring
    //   brand intent (the technique — outline vs. the input primitives' box-shadow ring — differs, but no
    //   other primitive in this file overrides Mantine's own focus mechanism either).
    // - disabled — §6e requires the WHOLE control (track AND thumb) to dim to ONE uniform opacity. Mantine's
    //   own compiled CSS instead (a) tags trackContainer/track/bar/thumb each independently with
    //   `data-disabled` (no single ancestor toggle exists — root never receives it) and (b) sets the THUMB
    //   to `display:none` entirely rather than dimming it (verified against compiled Slider.css) — both
    //   diverge from §6e. Neither is reachable via `vars`/`defaultProps` (state-dependent structural CSS),
    //   fixed via `slider-chrome.css`: opacity 0.5 on the outermost disabled-tagged part (`trackContainer` —
    //   track/bar/thumb are its descendants, so the dim applies ONCE, never stacked) + restoring the
    //   thumb's `display` so it dims instead of vanishing.
    Slider: {
      defaultProps: { size: 'xs', thumbSize: 12, radius: 'pill' },
      vars: () => ({ root: { '--slider-track-bg': 'var(--mantine-color-gray-1)' } }),
    },
    RangeSlider: {
      defaultProps: { size: 'xs', thumbSize: 12 },
      vars: () => ({ root: { '--slider-track-bg': 'var(--mantine-color-gray-1)' } }),
    },
    // NavLink (Task 1269, WCAG 2.2 SC 1.4.3): the words of an active item in the primary colour stand on its light tint, where the
    // index-7 stop is under 4.5:1, so they take the darker brand stop. Another colour, and a filled or other variant, keep their own.
    NavLink: {
      vars: (_theme: MantineTheme, props: { color?: string; variant?: string }) => {
        const darker: Record<string, string> = {}
        if ((props.color === undefined || props.color === 'brand') && (props.variant ?? 'light') === 'light') {
          darker['--nl-color'] = 'var(--mantine-color-brand-8)'
        }
        return { root: darker, children: {} }
      },
    },
    // Notification (Task 550 correction — §6r-LIVE, supersedes Task 549's §6r) — Toast is a
    // real TailAdmin component (UI Elements → Notifications → "Toast Notification"), live-captured
    // by the orchestrator (clause 16a) — Task 549's "formalize prior prose + zero-override" closure
    // was REJECTED because it rendered as stock Mantine, not TailAdmin. Real, capture-verified
    // divergences fixed here (each cited to §6r-LIVE, zero invented values):
    // - accent = a 4px BOTTOM border (`border-b-4 border-{semantic}-500`), NOT Mantine's own left
    //   `::before` bar / circular icon badge. `props.color` styles callback (same pattern as Alert/
    //   Badge) sets `borderBottom` directly using the semantic-500 index (index 5 in every §1b
    //   color tuple) — the OLD left bar is permanently hidden in `notification-chrome.css` (a
    //   pseudo-element, unreachable via `styles`).
    // - shadow = `shadow-theme-sm` (`0 1px 3px rgba(16,24,40,.1), 0 1px 2px rgba(16,24,40,.06)`,
    //   §6r-LIVE literal, cited — NOT the `shadow-lg` Task 549 wrongly relied on). Set as a literal
    //   inline `boxShadow`, NOT routed through `theme.shadows.sm`: 3 existing pattern consumers
    //   (`MantineAuthFormPattern`/`MantineListingDetailPattern`/`MantineListingCardPattern`)
    //   already pass `shadow="sm"` on `Paper`/`Card` and currently resolve to Mantine's own stock
    //   `sm` shadow — overriding `theme.shadows.sm` globally would silently reshade all three,
    //   outside this task's scope (no shared token/consumer regression allowed). The literal value
    //   lives here, scoped to `Notification` only.
    // - icon badge = 40×40 (`h-10 w-10`) `rounded-lg` (8px, NOT a 28px circle), background =
    //   semantic-50 (index 0), glyph color = semantic-600 (index 6, inherited via `currentColor` by
    //   the lucide icon passed as the `icon` prop — lucide icons default to `stroke="currentColor"`).
    //   All three indices (0/5/6) are the SAME §1b semantic tuples Alert/Badge/Progress already use —
    //   zero new colors invented, only re-indexed.
    // - title = 16px/gray-800 (index 8) — was Mantine's own 14px/500/gray-900 default. Weight is 600
    //   (owner override 2026-07-05 — §6r-LIVE captured 400, owner requested 600 for stronger emphasis).
    // - close button = 24px (via `closeButtonProps`, scoped to Notification only — NOT a global
    //   `theme.components.CloseButton` override, which would leak into Modal/Drawer's own close
    //   button). Color gray-400 (index 4) is fixed in `notification-chrome.css` instead (see below).
    // - radius 6px (`defaultProps.radius:'md'`) and the responsive max-width (`notification-chrome.css`,
    //   a real `@media` breakpoint unreachable via `styles`) were ALREADY correct per §6r-LIVE — kept
    //   unchanged from Task 549.
    Notification: {
      defaultProps: {
        radius: 'md',
        // size/iconSize only — color is NOT settable here: Notification.mjs spreads
        // `...closeButtonProps` BEFORE its own `...getStyles("closeButton")` call, so any
        // `style`/`className` passed here is overwritten by that later spread (verified via
        // rendered proof — a `style.color` here had zero effect). Color is fixed in
        // `notification-chrome.css` via the static `.mantine-Notification-closeButton` class instead.
        closeButtonProps: { size: 24, iconSize: 16 },
      },
      styles: (_theme: MantineTheme, props: NotificationProps) => {
        const color = props.color ?? 'gray'
        return {
          root: {
            borderBottom: `4px solid var(--mantine-color-${color}-5)`, // §6r-LIVE accent
            boxShadow: '0 1px 3px rgba(16,24,40,.1), 0 1px 2px rgba(16,24,40,.06)', // §6r-LIVE shadow-theme-sm
          },
          icon: {
            width: '2.5rem',   // §6r-LIVE 40px
            height: '2.5rem',  // §6r-LIVE 40px
            borderRadius: 'var(--mantine-radius-lg)', // §6r-LIVE 8px (rounded-lg, not a circle)
            backgroundColor: `var(--mantine-color-${color}-0)`, // §6r-LIVE semantic-50 tint
            color: `var(--mantine-color-${color}-6)`, // §6r-LIVE semantic-600 glyph (currentColor)
          },
          title: {
            fontSize: '1rem',                      // §6r-LIVE 16px
            fontWeight: 600,                        // owner override 2026-07-05 (§6r-LIVE captured 400; owner requested 600 for stronger title emphasis)
            color: 'var(--mantine-color-gray-8)',   // §6r-LIVE #1D2939 = gray-800
          },
        }
      },
    },
    // Task 1269: Mantine 9 makes every notice wait while one is hovered and lets a notice be dragged or swiped away; neither, as before.
    Notifications: {
      defaultProps: { pauseResetOnHover: 'notification', allowDragDismiss: false, allowScrollDismiss: false },
    },
    // Table: TailAdmin CRM card-wrapped table (§6b) → px-6 py-3 = 24×12 → horizontalSpacing=xl(24) / verticalSpacing=sm(12).
    // Header: 12px text, fw=500, gray-500; NOT uppercase. Row dividers + hover per §6b.
    // §6b style justification (Task 488):
    //   withRowBorders:true     — Mantine default is true (added for explicit self-doc)
    //   --table-border-color    — Mantine default is global border; override to gray-1 (#f2f4f7) per §6b
    //   thead.backgroundColor   — Mantine default is none; add gray-0 (#f9fafb) per §6b thead bg
    //   th.fontSize             — Mantine default is sm (14px); override to xs (12px) per §6b Th
    //   th.fontWeight           — Mantine default is 700; override to 500 per §6b Th
    //   th.color                — Mantine default inherits; set gray-5 (#667085) per §6b Th
    //   th.textTransform        — Mantine default is uppercase on some themes; explicitly 'none' per §6b
    //   td.fontSize             — Mantine default inherits body; set sm (14px) per §6b Td
    //   td.color                — Mantine default inherits; set gray-7 (#344054) per §6b Td
    //   td.whiteSpace           — Mantine default is normal; nowrap per §6b (desktop only; mobile→cards)
    //   highlightOnHover:true   — Mantine default is false; override for §6b row hover gray-0
    //   verticalSpacing/horizontalSpacing — already present (sm=12/xl=24 = §6b px-6 py-3)
    Table: {
      defaultProps: {
        striped: false,
        highlightOnHover: true,
        verticalSpacing: 'sm',
        horizontalSpacing: 'xl',
        withRowBorders: true,
      },
      styles: {
        table: { '--table-border-color': 'var(--mantine-color-gray-1)' },
        thead: { backgroundColor: 'var(--mantine-color-gray-0)' },
        th: {
          fontSize: 'var(--mantine-font-size-xs)',
          fontWeight: 500,
          color: 'var(--mantine-color-gray-5)',
          textTransform: 'none',
        },
        td: {
          fontSize: 'var(--mantine-font-size-sm)',
          color: 'var(--mantine-color-gray-7)',
          whiteSpace: 'nowrap',
        },
      },
    },
    // Tabs: converted from Mantine's default UNDERLINE variant to the TailAdmin segmented/pill
    // look (Task 541 — §6c line 108-123 + §6l line 430-433, both measured: "NOT underline
    // (border-b-2) tabs"). variant:'pills' switches the base mechanism; radius:'md' (6px) sets the
    // PER-ITEM radius via Mantine's own --tabs-radius var, which the pills module CSS applies
    // unconditionally to every .mantine-Tabs-tab (active or not) — safe as a flat default, no state
    // dependency, so it belongs here rather than input-chrome.css.
    // `color` REMOVED (was 'brand'): under variant='pills', Mantine's OWN active-tab rule reads
    // `--tab-bg: var(--tabs-color)` (driven by `color`), which would fill the active pill
    // brand-colored, not white — exactly what §6c forbids. The input-chrome.css [data-active] rule
    // sets `background-color`/`color` DIRECTLY (not via those variables) at higher specificity than
    // Mantine's var-reading base rule, so it wins regardless of `color` — the prop became dead and
    // was removed rather than left as a misleading no-op.
    // list.* = §6c container chrome (bg-gray-100/border-gray-200/rounded-lg/p-1/gap-1) — flat,
    // state-independent (applies whether any tab is active or not), safe for inline theme.styles.
    // list.flexWrap:'nowrap' → tabs always stay in a single horizontal row (owner P0 — never wrap;
    // consumers wrap Tabs.List in ScrollArea for swipe-scroll on overflow).
    // tab.paddingInline = §6c item padding (px-3, 12px) — also flat, applies both states.
    // Active-pill background/color/shadow and inactive/hover text-color are NOT set here — Mantine's
    // `styles` API renders as an inline `style` attribute, which cannot express [data-active]/:hover
    // (§18.1), and setting `color` here would freeze it (inline style always beats external CSS),
    // making it unoverridable by any stylesheet rule. All color/background state logic lives in
    // input-chrome.css instead, exactly as SegmentedControl's Task 539 rules do.
    Tabs: {
      // Task 1269: Mantine 9 hides a kept panel with `Activity`, which stops its effects; `display: none`, as before.
      defaultProps: { variant: 'pills', radius: 'md', keepMountedMode: 'display-none' },
      styles: {
        tab: { fontWeight: 500, minHeight: '2.75rem', paddingInline: '0.75rem' }, // §6c px-3 — 12px
        list: {
          backgroundColor: 'var(--mantine-color-gray-1)', // §6c bg-gray-100 track
          border: '1px solid var(--mantine-color-gray-2)', // §6c border-gray-200
          borderRadius: 'var(--mantine-radius-lg)',         // §6c rounded-lg — 8px
          padding: '0.25rem',                                // §6c p-1 — 4px
          gap: '0.25rem',                                    // §6c gap-1 — 4px
          flexWrap: 'nowrap',
        },
      },
    },
    // Alert: §6l "Alerts" chrome (Task 532) — container radius 12px (`rounded-xl`), 1px border
    // semantic-500, bg semantic-50, padding 16px; title (the `label` slot — the text span, NOT the
    // `title` row div, per Alert.mjs DOM structure confirmed 2026-07-03) 14/600/gray-8/mb-4;
    // message 14/gray-5/lh-20; icon color semantic-500. Variant mapping (§4/§6l): success→green,
    // warning→yellow, error→red, info→blueLight. `props.color` styles callback (same pattern as
    // Button/Badge) so color resolution isn't frozen. `root` sets border/bg/radius/padding INLINE —
    // wins over Mantine's `variant="light"` auto-computed `--alert-bg`/`--alert-bd` (confirmed via
    // rendered proof: inline style beats the CSS-module `:where()` rule, no scoped stylesheet
    // needed, same mechanism already proven for Button/Badge/Card in this file).
    Alert: {
      defaultProps: { radius: 'xl', variant: 'light' }, // §6l — 12px (was 'lg'/8px)
      styles: (_theme: MantineTheme, props: AlertProps) => {
        const color = props.color ?? 'brand'
        return {
          root: {
            borderWidth: '1px',
            borderStyle: 'solid',
            borderColor: `var(--mantine-color-${color}-5)`,     // §6l semantic-500
            backgroundColor: `var(--mantine-color-${color}-0)`, // §6l semantic-50
            borderRadius: 'var(--mantine-radius-xl)',           // §6l 12px
            padding: 'var(--mantine-spacing-md)',                // §6l 16px
          },
          label: {
            fontSize: 'var(--mantine-font-size-sm)', // §6l 14px
            fontWeight: 600,                          // §6l
            color: 'var(--mantine-color-gray-8)',     // §6l gray-800
            marginBottom: '0.25rem',                  // §6l 4px title→body gap
          },
          message: {
            fontSize: 'var(--mantine-font-size-sm)', // §6l 14px
            color: 'var(--mantine-color-gray-5)',     // §6l gray-500
            lineHeight: '1.25rem',                    // §6l 20px
            overflowWrap: 'anywhere',                 // a long unbreakable token (an e-mail) wraps inside the alert instead of running past it (Task 927 R15)
          },
          icon: {
            color: `var(--mantine-color-${color}-5)`, // §6l semantic-500
          },
        }
      },
    },
    // Pagination: §6l "Pagination" chrome (Task 533) — SIZE-AGNOSTIC. The existing consumer
    // (MantineAdminSurfacePattern.tsx) passes size='sm'/'md' responsively; this block must NOT
    // hard-pin control width/height (that would override the consumer's mobile-compact intent).
    // defaultProps: color='brand' (active fill — Mantine's own --pagination-active-bg resolves
    // getThemeColor('brand', theme) = brand-7 #EC5447, verified via PaginationRoot.mjs source +
    // rendered proof, no override needed), radius='lg' (8px, §6l), gap='xs' (8px, §6l item gap —
    // Mantine's own stock default is a bare `gap:8` literal; 'xs' makes it a tracked token instead
    // of a magic number, same numeric value).
    // Resting/hover/border chrome lives in `pagination-chrome.css` (§18: state-dependent CSS
    // cannot live in `theme.styles` — a static styles object/callback would apply identically to
    // the active AND inactive control, since Mantine resolves per-control `data-active` at RENDER
    // time, not from Pagination's own top-level props; an inline override here would beat the
    // CSS-module `[data-active]` rule via specificity and break the active fill). All chrome rules
    // there are scoped with `:not([data-active])` so they can never fight the active state
    // regardless of stylesheet load order.
    Pagination: {
      defaultProps: { color: 'brand', radius: 'lg', gap: 'xs' },
    },
    // Edge-control (Prev/Next) border (§6l — 1px gray-300, white bg): Mantine gives Prev/Next/First/
    // Last the SAME `.mantine-Pagination-control` class as number controls, with no built-in
    // `data-edge` attribute to distinguish them (STOP-and-ASK #1 in the Task 533 kickoff). Resolved
    // WITHOUT a fragile structural `:first-of-type` selector: `PaginationNext`/`PaginationPrevious`
    // are independently addressable Mantine sub-components (`useProps("PaginationNext", …)` —
    // confirmed in PaginationEdges.mjs/use-props.mjs source, 2026-07-03), so a `defaultProps.
    // className` here is merged onto the rendered button (PaginationControl.mjs passes `className`
    // through to `getStyles("control", { className, … })`) — a STABLE, explicit selector, not a
    // structural guess. `withEdges`/First/Last are not used by the current consumer — not themed.
    PaginationNext: {
      defaultProps: { className: 'mantine-Pagination-edgeControl' },
    },
    PaginationPrevious: {
      defaultProps: { className: 'mantine-Pagination-edgeControl' },
    },
  },
})
