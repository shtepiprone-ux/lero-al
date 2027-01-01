'use client'

import { createContext, useCallback, useContext, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Affix, Drawer, Stack, Box, VisuallyHidden, getSize, useMantineTheme } from '@mantine/core'
import { useIsomorphicEffect, useMediaQuery, useWindowEvent } from '@mantine/hooks'
import { belowMobileGateQuery } from '../belowMobileGate'
import { useResponsiveDropdown, ResponsiveBottomSheet, SheetContent } from './responsiveBottomSheet'

/**
 * Task 567 round-2 Fix 4's content/body flex-column split (see the `MantineDrawer` doc comment
 * below), exported so another consumer of Mantine's core `Drawer` can bound its body for internal
 * scrolling without re-deriving the rule (Task 852 R32 — `MantineAppShellFoundation`'s
 * below-breakpoint navigation `Drawer`). `body` carries no `padding`, so a consumer's own
 * `padding` prop (or style override) still controls inset.
 */
export const drawerFlexColumnStyles = {
  content: { display: 'flex', flexDirection: 'column' as const, overflow: 'hidden' },
  body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' as const, overflow: 'hidden' },
}

interface MantineDrawerViewProps {
  /** Controlled open state */
  opened: boolean
  /** Close handler — fired by backdrop tap, Esc, and the close affordance */
  onClose: () => void
  /** Heading (below the drag handle on mobile; Drawer title on desktop) */
  title?: ReactNode
  /** Body content (arbitrary) */
  children: ReactNode
  /** Optional actions region rendered below the body (caller composes buttons) */
  footer?: ReactNode
  /** Desktop drawer side; 'left' | 'right'. Default 'right'. Ignored <640 (always bottom sheet). */
  side?: 'left' | 'right'
  /** Desktop drawer width (Mantine size token); default 'md'. Ignored <640. */
  size?: string
  /**
   * Default `true`. `false` (Task 1236 R1-5): from 640px a panel at the side that leaves the page usable, with no overlay, no scroll lock, no focus trap, no close on a
   * click outside and no `aria-modal`. `title` is then a plain header above the body, never a heading.
   */
  modal?: boolean
  /** Task 1236 R1-5: below 640px the whole screen instead of the bottom sheet; `title` is a plain header above the body, never a heading. */
  mobileFullScreen?: boolean
  /** The dialog's accessible name in the two forms above, and of a panel with no `title`: a screen reader reads it and the panel never draws it. */
  label?: string
  /** In the two forms above: what the panel shows. When it changes and the control that had the focus went with it, the panel takes the focus. */
  contentKey?: string
}

/**
 * A panel is a dialog, and a dialog has a name (APG, dialog; Task 1269): its visible title, or `label`. With `modal={false}` or `mobileFullScreen`
 * the title is a plain header that names nothing, so those two forms take `label`.
 */
type MantineDrawerNaming =
  | { title: ReactNode; label?: string; modal?: true; mobileFullScreen?: false }
  | { label: string }

export type MantineDrawerProps = MantineDrawerViewProps & MantineDrawerNaming

/**
 * Task 923 R48 — the presentation the surrounding `MantineDrawer` has chosen: `'sheet'` is the bottom sheet below the 640px gate, `'side'` is the side
 * drawer from it, and `null` means the caller is not inside a `MantineDrawer`.
 *
 * Content that exists in ONE presentation only (the bottom sheet has no close button of its own, so a panel adds one there) is mounted from this value
 * and never hidden with `hiddenFrom` / `visibleFrom`: Mantine's focus trap treats an element as hidden only through its inline `display`, so a control
 * that a CSS class hides still counts as tabbable and Tab leaves the dialog. The value is the `isMobile` this owner already reads from
 * `useResponsiveDropdown`; a consumer adds no media query, breakpoint or prop of its own.
 */
const MantineDrawerPresentationContext = createContext<'sheet' | 'side' | null>(null)

export function useMantineDrawerPresentation(): 'sheet' | 'side' | null {
  return useContext(MantineDrawerPresentationContext)
}

/**
 * Task 567 round-2 Fix 4 (owner 2026-07-09) — the pinned footer treatment.
 *
 * A first attempt reused `position:sticky` (the `MantineResponsiveActionFooter` pattern).
 * That is WRONG in this context: a `position:sticky;bottom:0` element is already visually
 * "stuck" at the bottom of the viewport from the FIRST frame whenever total content exceeds
 * the viewport — it does not wait for the user to scroll past it. Padding the scroll region
 * by the footer's height (tried next) does not help either: sticky/fixed/absolute all just
 * anchor an element to a fixed SCREEN position, while the scrollable region's own viewport
 * still spans behind it at every scroll position, including 0 — caught live via
 * `screenshots:assert` (`element-overlap`, the market-type row behind the Apply/Reset
 * buttons at the INITIAL, unscrolled screenshot).
 *
 * The only construction that has NO overlap at any scroll position is a genuine flex-column
 * split: the footer occupies its OWN dedicated, non-shrinking space; the scrollable region is
 * a SEPARATE sibling whose own viewport is physically bounded above the footer (`flex:1`,
 * `overflow-y:auto`) — never extends behind it. This is exactly what the kickoff specifies
 * ("`.mantine-Drawer-body` a flex column … `children` in a `flex:1; overflow-y:auto` scroll
 * region; `footer` a non-shrinking sibling pinned below it").
 */
function DrawerBodyLayout({
  children,
  footer,
  contentPadding,
}: {
  children: ReactNode
  footer?: ReactNode
  /** Padding the scroll region needs to replace what Mantine's own body padding used to give
   * (body's own padding is set to 0 so only the scroll region — not the footer — gets inset). */
  contentPadding: string
}) {
  return (
    <>
      <Box
        data-testid="mantine-drawer-scroll-content"
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: contentPadding }}
      >
        <Stack gap="md">
          <Box>{children}</Box>
        </Stack>
      </Box>
      {footer && (
        <Box
          data-testid="mantine-drawer-footer"
          style={{
            flexShrink: 0,
            backgroundColor: 'var(--mantine-color-body)',
            borderTop: '1px solid var(--mantine-color-gray-3)',
            padding: 'var(--mantine-spacing-md)',
          }}
        >
          {footer}
        </Box>
      )}
    </>
  )
}

/**
 * Canonical P0-compliant responsive Drawer.
 *
 * ONE component — no "plain Drawer vs bottom-sheet Drawer" choice. Ports the legacy
 * `src/components/ui/sheet.tsx` behavior onto the Task 514 single-source foundation.
 *
 * Same controlled shape as `MantineModal` (519) — the caller owns `opened`/`onClose`
 * and supplies its own trigger; this component only renders the overlay content. The
 * ONLY difference from `MantineModal` is the ≥640 desktop form: a **side** Mantine
 * `Drawer` (`side` prop, default `'right'`) instead of a centered `Modal`.
 *
 * Desktop (≥640px): side Mantine `Drawer` (`position={side}`, `size`) with `title`
 * (bottom-bordered when present — Task 567 round-2 Fix 2). `.mantine-Drawer-content`
 * becomes a non-scrolling flex column (`overflow:hidden` — Mantine's own header stays
 * `position:sticky` but that's now inert since nothing scrolls at that level); `body`
 * becomes a flex column too (`flex:1`, own `overflow:hidden`, zero padding) containing
 * the true scroll region (`flex:1`, `overflow-y:auto`) and the pinned footer as a
 * non-shrinking sibling (Fix 4) — never overlapping, at any scroll position.
 *
 * Mobile (<640px): the shared `ResponsiveBottomSheet` (Task 514 single source) —
 * edge-to-edge, top-only radius, centered DragHandle, ≤90dvh internal scroll, header
 * bottom-bordered when a title is present (Fix 2, applied inside `ResponsiveBottomSheet`
 * itself so title-less consumers stay undivided). `side` has NO effect at <640 (the
 * mobile form is always the bottom sheet). The SAME flex-column split (Fix 4) is applied
 * to `ResponsiveBottomSheet`'s own body ONLY when a `footer` is passed — title-less/
 * footer-less consumers (Select/Popover/DropdownMenu/NavigationMenu/Combobox/Tooltip)
 * keep their original single-scroll-region body untouched.
 *
 * The chosen presentation is provided to the children through `useMantineDrawerPresentation`
 * (Task 923 R48), so content that belongs to one presentation only is mounted, not CSS-hidden.
 *
 * SSR/hydration: isMobile=false on first render (Mantine v8 getInitialValueInEffect
 * =true). The overlay is controlled and closed by the caller on first paint, so no
 * flash occurs. Same documented caveat as MantineModal/MantinePopover/etc.
 *
 * With `modal={false}` or `mobileFullScreen` (Task 1236 R1-5) the width is read before
 * the first paint instead (`PanelDrawer`), so such a drawer is client only: its caller
 * loads it with `ssr: false`.
 */
export function MantineDrawer(props: MantineDrawerProps) {
  if (props.modal === false || props.mobileFullScreen) return <PanelDrawer {...props} />
  return <OverlayDrawer {...props} />
}

/**
 * The panel takes the focus when it stands on the page, and the element that had it takes it back when the panel closes or goes, a panel mounted open included (Mantine's
 * `useFocusReturn` records only a change). The opener is read where the focus is taken, so it is read before the panel has it, with a portal or without one.
 */
function usePanelFocus(active: boolean) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const takeFocus = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node
    if (!node || node.contains(document.activeElement)) return
    const focused = document.activeElement
    if (!openerRef.current && focused instanceof HTMLElement && focused !== document.body) openerRef.current = focused
    node.focus({ preventScroll: true })
  }, [])
  useIsomorphicEffect(() => {
    if (!active) return
    return () => {
      const opener = openerRef.current
      openerRef.current = null
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [active])
  return { panelRef, takeFocus }
}

/**
 * The two forms of Task 1236 R1-5. Escape works the same in both, from one window listener: Mantine's `closeOnEscape` listens on the window in every open dialog, so a sheet
 * or a menu above the panel would close both. The panel stays when the key was pressed in another dialog or a menu, in a field that keeps the key, or while an input method composes.
 */
function PanelDrawer({ opened, onClose, title, children, footer, side = 'right', size = 'md', modal = true, mobileFullScreen = false, label, contentKey }: MantineDrawerViewProps) {
  const theme = useMantineTheme()
  // read before the first paint: the first form is the right one, so a phone never mounts the side panel first
  const isMobile = useMediaQuery(belowMobileGateQuery(theme), undefined, { getInitialValueInEffect: false }) ?? false
  const fullScreen = isMobile && mobileFullScreen
  const nonModal = !isMobile && !modal
  const active = opened && (fullScreen || nonModal)
  const { panelRef, takeFocus } = usePanelFocus(active)
  // a removed control leaves the focus on the body (WAI-ARIA APG, keyboard interface); a focus the person has put elsewhere stays there
  useIsomorphicEffect(() => {
    if (active && document.activeElement === document.body) panelRef.current?.focus({ preventScroll: true })
  }, [contentKey])
  useWindowEvent(
    'keydown',
    (event) => {
      if (!active || event.key !== 'Escape' || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.getAttribute('data-mantine-stop-propagation') === 'true') return
      const layer = target?.closest('[role="dialog"], [role="menu"]')
      if (layer && layer !== panelRef.current) return
      onClose()
    },
    { capture: true },
  )
  if (!fullScreen && !nonModal) return <OverlayDrawer opened={opened} onClose={onClose} title={title} label={label} footer={footer} side={side} size={size}>{children}</OverlayDrawer>

  // one column: the header and the footer keep their height, the body between them scrolls and gives its whole height to what it holds
  const body = (
    <>
      {title && (
        <Box px="md" py="xs" style={{ flexShrink: 0, borderBottom: '1px solid var(--mantine-color-gray-3)' }}>
          {title}
        </Box>
      )}
      <Box data-testid="mantine-drawer-scroll-content" px="md" style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', display: 'flex', flexDirection: 'column' }}>
        {children}
      </Box>
      {footer && (
        <Box data-testid="mantine-drawer-footer" p="md" style={{ flexShrink: 0, borderTop: '1px solid var(--mantine-color-gray-3)' }}>
          {footer}
        </Box>
      )}
    </>
  )

  if (fullScreen) {
    return (
      <MantineDrawerPresentationContext.Provider value="sheet">
        <Drawer.Root
          opened={opened}
          onClose={onClose}
          position={side}
          size="100%"
          closeOnEscape={false}
          styles={{ content: { ...drawerFlexColumnStyles.content, height: '100dvh', maxHeight: '100dvh' } }}
        >
          <Drawer.Content ref={takeFocus} aria-label={label}>
            {body}
          </Drawer.Content>
        </Drawer.Root>
      </MantineDrawerPresentationContext.Provider>
    )
  }

  if (!opened) return null
  return (
    <MantineDrawerPresentationContext.Provider value="side">
      {/* the width is the Drawer's own size scale: its root class holds those variables and nothing else */}
      <Affix
        ref={takeFocus}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className={Drawer.classes.root}
        position={side === 'left' ? { top: 0, left: 0, bottom: 0 } : { top: 0, right: 0, bottom: 0 }}
        w={getSize(size, 'drawer-size')}
        maw="100%"
        bg="var(--mantine-color-body)"
        display="flex"
        style={{ flexDirection: 'column', boxShadow: 'var(--mantine-shadow-xl)' }}
      >
        {body}
      </Affix>
    </MantineDrawerPresentationContext.Provider>
  )
}

/** the drawer as every consumer without `modal={false}` or `mobileFullScreen` gets it: a side drawer from 640px, the bottom sheet below */
function OverlayDrawer({
  opened,
  onClose,
  title,
  children,
  footer,
  side = 'right',
  size = 'md',
  label,
}: MantineDrawerViewProps) {
  const { isMobile } = useResponsiveDropdown()
  const tc = useTranslations('common')

  if (isMobile) {
    return (
      <MantineDrawerPresentationContext.Provider value="sheet">
        <ResponsiveBottomSheet opened={opened} onClose={onClose} title={title} name={label} footer={footer}>
          <SheetContent>
            <Stack gap="md">
              <Box>{children}</Box>
            </Stack>
          </SheetContent>
        </ResponsiveBottomSheet>
      </MantineDrawerPresentationContext.Provider>
    )
  }

  return (
    <MantineDrawerPresentationContext.Provider value="side">
      <Drawer
        opened={opened}
        onClose={onClose}
        title={title ?? (label ? <VisuallyHidden>{label}</VisuallyHidden> : undefined)}
        position={side}
        size={size}
        // the close button is an icon: its name says what it does (WCAG 2.2 SC 4.1.2; Task 1269)
        closeButtonProps={{ 'aria-label': tc('close') }}
        styles={{
          // Task 567 round-2 Fix 2: bottom border under the header, only when a title is
          // present — same canonical gray-3 divider token as MantineResponsiveActionFooter's
          // borderTop (zero invented value).
          header: title ? { borderBottom: '1px solid var(--mantine-color-gray-3)' } : undefined,
          // Task 567 round-2 Fix 4: content/body become non-scrolling flex columns — the true
          // scroll region + pinned footer (DrawerBodyLayout) take over scrolling one level in.
          // Task 852 R32: the rule itself now lives in the exported `drawerFlexColumnStyles`.
          content: drawerFlexColumnStyles.content,
          body: { ...drawerFlexColumnStyles.body, padding: 0 },
        }}
      >
        <DrawerBodyLayout footer={footer} contentPadding="var(--mantine-spacing-md)">
          {children}
        </DrawerBodyLayout>
      </Drawer>
    </MantineDrawerPresentationContext.Provider>
  )
}
