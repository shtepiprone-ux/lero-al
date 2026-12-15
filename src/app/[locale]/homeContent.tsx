import type { useTranslations } from 'next-intl'
import { Title, Text, Box, Stack, Group } from '@mantine/core'
import { Building2 } from 'lucide-react'
import { HeroSearchClient } from '@/components/shared/HeroSearchClient'
import { FeaturedListings } from '@/modules/listings/components/FeaturedListings'
import { LatestListings } from '@/modules/listings/components/LatestListings'
import type { CardListingData } from '@/modules/listings/components/ListingCard'
import { PopularLocations } from '@/modules/locations/components/PopularLocations'
import { AgentCtaButton } from '@/components/shared/AgentCtaButton'
import { ViewAllLink } from '@/components/shared/ViewAllLink'
import { HowItWorksSteps } from '@/components/shared/HowItWorksSteps'
import { MantineHomeSection } from '@/design-system/mantine/patterns'
import { SECTION_HEADING_FZ } from '@/design-system/mantine/typography'
import { theme } from '@/design-system/mantine/theme'

// Task 782 — Server Component (async, no client hooks available); see PopularLocationsView.tsx
// for the `!` rationale (createTheme()'s own return type is deep-partial, not this project's
// runtime guarantee).
const iconSize = theme.other!.iconSize!
const boxSize = theme.other!.boxSize!
const layout = theme.other!.layout!

/**
 * Task 1200: the home page's markup, moved unchanged out of `(site)/page.tsx` so the signed-in home (`(site)/page.tsx`, the visitor's session and favourites) and the
 * cached guest home (`guest/page.tsx`, no request read) render the same page. A synchronous component of what its two callers read; `guest` is the one thing that differs:
 * the popular cities of the guest page come from the public cache only.
 */
export function HomeContent({ t, tl, locale, featured, latest, favoriteIds, guest }: {
  t: ReturnType<typeof useTranslations<'home'>>
  tl: ReturnType<typeof useTranslations<'listing'>>
  locale: string
  featured: CardListingData[]
  latest: CardListingData[]
  favoriteIds: ReadonlySet<string>
  guest: boolean
}) {
  return (
    <Stack gap={0}>

      {/* ── Hero ── */}
      {/* Task 770 — py base/md was @theme inline --space-16/--space-24 (§22.1) */}
      <Box component="section" bg="var(--hero-bg)" pos="relative" py={{ base: 'var(--homepage-runtime-space-16)', md: 'var(--homepage-runtime-space-24)' }}>
        <Box className="container-wide">
          <Box maw={boxSize.content} mx="auto" ta="center" mb={layout.headingBlockGap}>
            <Title order={1} c="white" fw={700} lh={1.25} fz={{ base: 'var(--homepage-runtime-font-size-3xl)', sm: 'var(--homepage-runtime-font-size-4xl)', md: 'var(--homepage-runtime-font-size-5xl)' }} mb="md">
              {t('hero_title')}
            </Title>
            <Text c="white" fw={700} fz={{ base: 'var(--homepage-runtime-font-size-xl)', sm: 'var(--homepage-runtime-font-size-2xl)' }} maw={boxSize.prose} mx="auto">
              {t('hero_subtitle')}
            </Text>
          </Box>
          <HeroSearchClient />
        </Box>
      </Box>

      {/* ── Featured listings ── */}
      <MantineHomeSection variant="muted" containIntrinsicSize="auto 600px">
        <FeaturedListings listings={featured} favoriteIds={favoriteIds} />
      </MantineHomeSection>

      {/* ── Latest listings ── */}
      <MantineHomeSection containIntrinsicSize="auto 500px">
        <Group justify="space-between" align="center" wrap="nowrap" mb="xl">
          <Title order={2} fw={700} fz={SECTION_HEADING_FZ}>{tl('latest')}</Title>
          <ViewAllLink href={`/${locale}/listings`} label={tl('view_all')} />
        </Group>
        <LatestListings listings={latest} favoriteIds={favoriteIds} />
      </MantineHomeSection>

      {/* ── Popular locations — section wrapper + heading live inside PopularLocations (J.2);
          component returns null when no featured locations, hiding the entire section. */}
      <PopularLocations guest={guest} />

      {/* ── How it works ── */}
      <MantineHomeSection containIntrinsicSize="auto 340px">
        <HowItWorksSteps
          heading={t('how_it_works')}
          steps={[
            { title: t('step1_title'), desc: t('step1_desc') },
            { title: t('step2_title'), desc: t('step2_desc') },
            { title: t('step3_title'), desc: t('step3_desc') },
          ]}
        />
      </MantineHomeSection>

      {/* ── Agent CTA ── */}
      <MantineHomeSection variant="brandFade" containIntrinsicSize="auto 280px">
        <Box maw={boxSize.ctaSection} mx="auto" ta="center">
          <Box ta="center" mb="md">
            <Building2 size={iconSize.hero} color="var(--mantine-color-brand-7)" />
          </Box>
          <Title order={2} fw={700} fz={SECTION_HEADING_FZ} mb="sm">
            {t('agent_cta_title')}
          </Title>
          <Text c="dimmed" mb="xl">{t('agent_cta_desc')}</Text>
          <AgentCtaButton
            href={`/${locale}/auth/register?type=agent`}
            label={t('agent_cta_button')}
          />
        </Box>
      </MantineHomeSection>

    </Stack>
  )
}
