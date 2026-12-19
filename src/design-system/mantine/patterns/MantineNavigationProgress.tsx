'use client'

import { useOptimistic } from 'react'
import { Affix, Progress, Transition } from '@mantine/core'
import { useReducedMotion, useWindowEvent } from '@mantine/hooks'
import { NAVIGATION_START_EVENT } from '@/lib/navigation/navigationStart'

export interface MantineNavigationProgressBarProps {
  /** `true` while the next page is on its way. The line shows after 100 ms, so a fast navigation shows nothing, and fades out when this turns `false`. */
  visible: boolean
}

/**
 * The thin line across the top edge of the window (Task 1213). One striped `Progress` on the theme's own look (brand fill, gray track, pill ends; `theme.components.Progress`,
 * size `xs` = 4px), in a fixed `Affix` over the page, so it moves nothing. The share that is done is unknown, so the stripes move, and with reduced motion they stand still (WCAG 2.2
 * 2.3.3). It holds no text and takes no focus, and is hidden from assistive technology: Next.js announces the new page itself.
 */
export function MantineNavigationProgressBar({ visible }: MantineNavigationProgressBarProps) {
  const reducedMotion = useReducedMotion()
  return (
    <Transition mounted={visible} transition="fade" duration={100} enterDelay={100}>
      {(styles) => (
        <Affix position={{ top: 0, left: 0, right: 0 }} style={styles} aria-hidden="true" data-testid="navigation-progress">
          <Progress value={100} size="xs" striped animated={!reducedMotion} />
        </Affix>
      )}
    </Transition>
  )
}

/**
 * Shows the line from the start of an App Router navigation to the end of the router's transition, on every page. `onRouterTransitionStart` (`src/instrumentation-client.ts`) sends
 * `NAVIGATION_START_EVENT` inside that transition; the optimistic state is set there, so React takes it back itself when the transition ends. At rest this renders nothing.
 */
export function MantineNavigationProgress() {
  const [pending, setPending] = useOptimistic(false)
  useWindowEvent(NAVIGATION_START_EVENT, () => setPending(true))
  return <MantineNavigationProgressBar visible={pending} />
}
