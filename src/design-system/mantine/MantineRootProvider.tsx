'use client'

import { MantineProvider, v8CssVariablesResolver } from '@mantine/core'
// Task 868 (R20): the rich-text editor's own chrome. CSS only — no Tiptap module reaches this bundle.
import '@mantine/tiptap/styles.css'
import { Notifications } from '@mantine/notifications'
import { ModalsProvider } from '@mantine/modals'
import { theme } from './theme'
import { MantineNavigationProgress } from './patterns/MantineNavigationProgress'

interface MantineRootProviderProps {
  children: React.ReactNode
}

/**
 * Root Mantine provider — single client boundary for the entire app.
 *
 * Placed in the document of every root layout (src/app/RootDocument.tsx) so it wraps
 * both public ([locale]) and admin routes without duplication.
 *
 * Light-only theme: owner requires one theme (Light). defaultColorScheme="light"
 * ensures Mantine always renders the Light palette. ColorSchemeScript in the
 * root layout head is kept with defaultColorScheme="light" to prevent any FOUC
 * on initial load.
 *
 * CSS imports (@mantine/core/styles.css, @mantine/notifications/styles.css)
 * are in src/app/RootDocument.tsx (server component) per the Next.js App Router
 * convention — CSS in server components is hoisted to <head> automatically.
 */
export function MantineRootProvider({ children }: MantineRootProviderProps) {
  return (
    // Task 1269: the resolver of Mantine 8 keeps the `light` variant a transparent tint; Mantine 9 made it a solid colour.
    <MantineProvider theme={theme} defaultColorScheme="light" cssVariablesResolver={v8CssVariablesResolver}>
      <ModalsProvider>
        {/* Task 684's header-clearance offset moved to notification-chrome.css, scoped to
            `[data-position^="top"]` (Task 723 fix, 2026-08-06). The component-level `top` prop
            used here applied to Mantine's shared `.mantine-Notifications-root` class UNQUALIFIED
            by data-position, reaching all six position containers — including the three bottom-*
            ones, which then had both `top` (from this prop) and `bottom` (from Mantine's own
            :where() rule) pinned, stretching them to full height and creating an invisible
            click-shield over the page (P0, live on lero.al). See notification-chrome.css for the
            scoped replacement and the R2 pointer-events shield. */}
        <Notifications position="top-right" />
        {/* Task 1213: the line over every page while the next one is on its way; imported from its own file, not the barrel */}
        <MantineNavigationProgress />
        {children}
      </ModalsProvider>
    </MantineProvider>
  )
}
