'use client'

import { useState } from 'react'
import { Box, ScrollArea, Group, UnstyledButton, Paper, useMantineTheme, useMatches } from '@mantine/core'
import { AppImage } from '@/design-system/media/AppImage'
import { MediaPlaceholder } from '@/design-system/media/MediaPlaceholder'
import { LightboxView, type LightboxViewLabels } from '@/modules/listings/components/LightboxView'
import { GalleryDesktopNavigation } from './GalleryDesktopNavigation'
import { GalleryThumbnailButton } from './GalleryThumbnailButton'
import { resolveGalleryOffsetValue } from './GalleryNavActionIcon'
import { MantineBadge } from './MantineBadge'
import { useSwipeTrackSync, buildWrappedSlides } from '@/hooks/useSwipeTrackSync'

// The mobile frame clips, it is not a scroll container (see the comment above the frame): the clip is the pattern's own style, not a Tailwind utility.
const mobileFrameStyle = { overflow: 'clip' } as const
// The photo frame clips its photo, and the empty frame its placeholder, to the rounded corners (Mantine has no overflow prop; Task 1152 Revisions 2 and 4).
const photoFrameStyle = { overflow: 'hidden' } as const
// The frame height of `GalleryStaticFrame` (`globals.css` `--listing-gallery-h-*`), per theme breakpoint (sm 640px, md 768px).
const GALLERY_FRAME_HEIGHT = {
  base: 'var(--listing-gallery-h-mobile)',
  sm: 'var(--listing-gallery-h-tablet)',
  md: 'var(--listing-gallery-h-desktop)',
}

export interface MantineListingGalleryImage {
  url: string
}

export interface MantineListingGalleryPatternProps {
  images: MantineListingGalleryImage[]
  /** Listing title — used as the main photo `alt` and the lightbox `aria-label`. */
  title: string
  labels: LightboxViewLabels
}

/**
 * Canonical listing-detail gallery pattern — the photo IS a Mantine component that owns its own
 * lightbox open/active-index/prev/next/select state. Renders an `AppImage` main photo +
 * (desktop only, when >1) a thumbnail row, both wired to the same `LightboxView` modal. Pure,
 * prop-driven, hook-free of data/network — `'use client'` only for the open-state.
 *
 * Visual mode is the `sm` (640px) viewport breakpoint, not input/pointer capability: below `sm`
 * it's a full-bleed one-photo-per-swipe/drag/arrow-key track (`useSwipeTrackSync`) with no
 * thumbnails or arrows; at `sm` and above it's a static photo with prev/next arrows and a
 * thumbnail strip of canonical squares (`GalleryThumbnailButton`,
 * `theme.other.boxSize.galleryThumb`). Height vars reuse the real `GalleryStaticFrame`'s frame
 * height tokens (`globals.css` `--listing-gallery-h-*`).
 *
 * A desktop thumbnail click only selects — it never opens the lightbox, which opens from the main
 * photo alone.
 */
export function MantineListingGalleryPattern({ images, title, labels }: MantineListingGalleryPatternProps) {
  const theme = useMantineTheme()
  const [opened, setOpened] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const isMobile = useMatches({ base: true, sm: false })
  const {
    containerRef: mobileContainerRef,
    trackRef: mobileTrackRef,
    containerA11yProps,
    trackStyle: mobileTrackStyle,
    slideStyle: mobileSlideStyle,
  } = useSwipeTrackSync(activeIndex, images.length, setActiveIndex, title)
  const wraps = images.length > 1
  const activeWrappedIndex = wraps ? activeIndex + 1 : activeIndex

  function goPrev() {
    setActiveIndex(i => (i - 1 + images.length) % images.length)
  }

  function goNext() {
    setActiveIndex(i => (i + 1) % images.length)
  }

  if (images.length === 0) {
    return (
      // O1152-22 (Task 1152 Revision 4): the photo frame's 12px corners and the canonical photo placeholder, decorative
      // as the icon it replaces; the frame is its placeholder's positioned parent and clips it to the rounded border.
      <Paper withBorder radius="xl" pos="relative" h={GALLERY_FRAME_HEIGHT} style={photoFrameStyle}>
        <MediaPlaceholder iconSize="banner" label="" />
      </Paper>
    )
  }

  return (
    <div>
      {/* `bdrs="xl"` is the 12px of the former `rounded-lg` (`globals.css` `--radius-lg` = `--radius` = 0.75rem). */}
      <Box pos="relative" h={GALLERY_FRAME_HEIGHT} bdrs="xl" style={photoFrameStyle}>
        {/* Mobile: full-bleed transform-driven track, one photo per swipe/drag/arrow-key, no
            adjacent-photo peeking — `useSwipeTrackSync` owns the gesture directly, clamping live
            drag offset to one slide width and animating a settle by at most one internal step;
            wrap-around rebases off a clone slide invisibly. Only the currently visible slide is in
            the accessibility tree (a unique `aria-label`, focusable); every clone/off-screen slide
            is `aria-hidden` and untabbable, so the accessible name stays unambiguous. Desktop: the
            single static image tied to `activeIndex` plus arrow controls. */}
        {/* The mobile frame is `overflow: clip` (`mobileFrameStyle`), not `overflow-hidden`: a hidden-overflow box is still a scroll container, and the browser scrolls
            it to reveal a slide that takes focus before the track has moved (scrollLeft 288, the wrong slide in the frame; Task 923 R33, Story 197). */}
        {!isMobile ? (
          <UnstyledButton
            onClick={() => setOpened(true)}
            pos="absolute"
            inset={0}
            display="block"
            w="100%"
            h="100%"
            aria-label={title}
          >
            {/* Task 886 R41: AppImage (gallery-main fills its parent), so a failed photo shows the canonical placeholder. */}
            <AppImage variant="gallery-main" src={images[activeIndex].url} alt={title} />
          </UnstyledButton>
        ) : (
          <Box ref={mobileContainerRef} {...containerA11yProps} w="100%" h="100%" style={mobileFrameStyle}>
            <div ref={mobileTrackRef} style={mobileTrackStyle}>
              {buildWrappedSlides(images).map((img, i) => {
                const isVisible = i === activeWrappedIndex
                return (
                  <UnstyledButton
                    key={i}
                    onClick={() => setOpened(true)}
                    style={mobileSlideStyle}
                    display="block"
                    aria-label={isVisible ? title : undefined}
                    aria-hidden={isVisible ? undefined : true}
                    tabIndex={isVisible ? undefined : -1}
                  >
                    <AppImage variant="gallery-main" src={img.url} alt="" />
                  </UnstyledButton>
                )
              })}
            </div>
          </Box>
        )}

        <GalleryDesktopNavigation
          variant="gallery"
          onPrev={goPrev}
          onNext={goNext}
          prevLabel={labels.prev}
          nextLabel={labels.next}
          hasMultiple={images.length > 1}
        />
        {/* The photo counter is the card's photo-count badge (R58, GR-12): the same `MantineBadge` `onPhoto` tone (O1152-17), text only
            (D78-29), placed with the theme's `xs` inset. `pointerEvents: 'none'` is behaviour, not look: the
            counter sits over the main photo, whose click opens the lightbox. */}
        {images.length > 1 && (
          <Box pos="absolute" bottom={resolveGalleryOffsetValue(theme, 'xs')} left={resolveGalleryOffsetValue(theme, 'xs')} style={{ pointerEvents: 'none' }}>
            <MantineBadge variant="tone" tone="onPhoto">
              {labels.counter(activeIndex + 1, images.length)}
            </MantineBadge>
          </Box>
        )}
      </Box>

      {/* Desktop-only thumbnail row: a non-stretching horizontal strip of canonical squares.
          `ScrollArea` + `Group wrap="nowrap"` keeps every square the token's fixed size regardless
          of container width or thumbnail count, letting the row — not the page — absorb overflow.
          A click only selects (`setActiveIndex`); the lightbox opens from the main photo alone. */}
      {!isMobile && images.length > 1 && (
        <ScrollArea type="auto" scrollbars="x" scrollbarSize={0} mt="xs">
          <Group gap="xs" wrap="nowrap">
            {images.map((img, index) => (
              <GalleryThumbnailButton
                key={index}
                src={img.url}
                alt=""
                label={`${title} ${index + 1}`}
                active={index === activeIndex}
                onClick={() => setActiveIndex(index)}
              />
            ))}
          </Group>
        </ScrollArea>
      )}

      <LightboxView
        opened={opened}
        images={images}
        activeIndex={activeIndex}
        title={title}
        labels={labels}
        onClose={() => setOpened(false)}
        onPrev={goPrev}
        onNext={goNext}
        onSelect={setActiveIndex}
      />
    </div>
  )
}
