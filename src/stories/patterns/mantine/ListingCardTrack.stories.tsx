import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, waitFor } from 'storybook/test';
import { AuthContext } from '@/modules/auth/context/AuthContext';
import { ListingCard, type CardListingData } from '@/modules/listings/components/ListingCard';
import type { ExchangeRates } from '@/lib/getExchangeRate';
import type { User } from '@/types/database';
import { storyT } from '@/stories/_storyI18n';
import { StoryPageGutter } from '@/stories/_StoryPageGutter';
import { MantineListingCardTrack } from '@/design-system/mantine/patterns/MantineListingCardTrack';

/**
 * Task 806 (D74-1/D74-2/D74-3) canonical proof for the shared listing-card track. Both `grid` and
 * `rail` modes are driven solely by `--listing-card-min` (280px, `globals.css` `:root`) — zero
 * `@media` rules in `MantineListingCardTrack.module.css` (AC3). No production surface consumes this
 * primitive yet (Task 807); this story is the standalone proof required before any consumer
 * composes it (agent-contract clause 16c).
 *
 * Renders the REAL `ListingCard` with the SAME fixture shape `Mantine/Primitives/ListingCard`
 * already uses — `FIXTURE_RATES`/`FIXTURE_USER`/`MOCK_SIGNED_IN_AUTH`/`makeFixtureListing` below are
 * copied from that file's own fixture (`src/stories/mantine/primitives/ListingCard.stories.tsx`),
 * not a second invented listing shape. Every card in every export below is this same deterministic
 * fixture (no live network, no live auth) — only the item count and `mode` change per export.
 */
const meta: Meta<typeof MantineListingCardTrack> = {
  title: 'Patterns/Mantine/ListingCardTrack',
  component: MantineListingCardTrack,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The canonical listing-card track (Task 806) — one shared primitive with a `grid` mode ' +
          '(`repeat(auto-fill, minmax(var(--listing-card-min), 1fr))`) and a `rail` mode ' +
          '(`min(var(--listing-card-min), 82%)` horizontal scroll), both sized only by ' +
          "`var(--listing-card-min)`. Zero `@media` rules — the column count is the browser's own " +
          'arithmetic (D74-1). Viewport and locale switched via Storybook toolbar.',
      },
    },
  },
};
export default meta;
type Story = StoryObj<typeof MantineListingCardTrack>;

// Copied verbatim from `src/stories/mantine/primitives/ListingCard.stories.tsx` — the existing
// canonical `ListingCard` fixture, reused rather than reinvented (kickoff §10.4).
const FIXTURE_RATES: ExchangeRates = { ALL: 1, EUR: 100 };
const FIXTURE_CREATED_AT = '2026-07-28T00:00:00.000Z';

const FIXTURE_USER: User = {
  id: 'story-user-001',
  public_id: 1,
  name: 'Story User',
  last_name: null,
  phone: null,
  whatsapp: null,
  avatar_url: null,
  role: 'user',
  user_type: 'private',
  status: 'active',
  block_reason: null,
  suspended_until: null,
  company_name: null,
  company_logo_url: null,
  company_id: null,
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
  last_seen_at: null,
  inactivity_warning_sent_at: null,
  preferred_locale: 'en',
  created_at: '2026-01-01T00:00:00.000Z',
};

const MOCK_SIGNED_IN_AUTH = {
  user: FIXTURE_USER,
  status: 'authenticated' as const,
  loading: false,
  signOut: () => {},
  refreshUser: () => {},
};

function makeFixtureListing(l: string, id: string): CardListingData {
  return {
    id,
    public_id: 1234,
    slug: 'modern-apartment-tirana-center',
    title: storyT(l, 'storybook.mantine.card_title_1'),
    price: 80000,
    currency: 'EUR',
    listing_type: 'sale',
    property_type: 'apartment',
    is_premium: false,
    status: 'active',
    created_at: FIXTURE_CREATED_AT,
    images: [
      { url: 'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=800&h=500&fit=crop', is_cover: true, order: 0 },
    ],
    location: { id: 1, name_al: storyT(l, 'storybook.mantine.card_location_tirana'), slug: 'tirane', type: 'city' },
    area_gross: 85,
    bedrooms: 3,
    bathrooms: 2,
  };
}

/** `count` deterministic fixture `ListingCard`s — the track's own children, unwrapped. */
function fixtureCards(l: string, count: number) {
  return Array.from({ length: count }, (_, i) => (
    <ListingCard
      key={`track-fixture-${i}`}
      listing={makeFixtureListing(l, `story-track-listing-${i}`)}
      variant="vertical"
      rates={FIXTURE_RATES}
    />
  ));
}

export const Grid: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="grid">{fixtureCards(l, 8)}</MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
};

// The peek is the thing being proven — the next card must remain partially visible at every width.
export const Rail: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="rail">{fixtureCards(l, 8)}</MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
};

// The auto-fill single-column case — one card must fill the grid's sole column.
export const GridSingleItem: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="grid">{fixtureCards(l, 1)}</MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
};

// A rail that cannot overflow is not a defect (Task 803 §16.4d lesson).
export const RailSingleItem: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="rail">{fixtureCards(l, 1)}</MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
};

// Task 810 (R1/R2) — a rail sized so it does NOT overflow its own toolbar viewport: zero controls,
// zero scrollbar thumb (kickoff §3.3 case 2 — nothing beyond the edge, nothing to peek at). Two
// items only, deliberately fewer than `Rail`'s eight.
export const RailNoOverflow: Story = {
  // Task 886 R26 (GR-3b): no viewport pin. The no-overflow state holds once the track is at least 480px
  // wide (the D74-9 `xs2` rung, where 2 fixed-width cards plus a gap fit); below that the two cards
  // scroll, which is `Rail`'s state. Read it with the toolbar at 1024 and 1440.
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="rail">{fixtureCards(l, 2)}</MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
};

// Task 810 (R4/R5) — a long title beside a short one, same section: both cards must render at the
// SAME height (equal-height proof), and the long title must clamp to two lines with an ellipsis
// (the existing `lineClamp={2}`, MantineListingCardPattern.tsx:224/:360 — R5 asks for proof, not a
// second clamp). Titles are literal per-locale fixture strings, not `storyT()` keys (Task 810 R8 —
// "the only new i18n strings are the two control aria-labels"): deterministic story-only content,
// same convention as `FIXTURE_USER.name` above, never routed through production i18n.
const MIXED_TITLE_LOCALE_TEXT: Record<string, { short: string; long: string }> = {
  en: { short: 'Studio', long: 'Spacious three-bedroom apartment with a panoramic sea view and private parking near the city center' },
  sq: { short: 'Studio', long: 'Apartament i gjerë me tre dhoma gjumi, pamje panoramike nga deti dhe parking privat pranë qendrës së qytetit' },
  uk: { short: 'Студія', long: 'Простора трикімнатна квартира з панорамним видом на море та приватним паркінгом біля центру міста' },
  it: { short: 'Monolocale', long: 'Ampio appartamento con tre camere da letto, vista panoramica sul mare e parcheggio privato vicino al centro città' },
};

function makeMixedTitleListing(l: string, id: string, title: string): CardListingData {
  return { ...makeFixtureListing(l, id), title };
}

// Task 996 — a card without area, rooms and bathrooms: no chips and no price per m².
function makeBareListing(l: string, id: string): CardListingData {
  return { ...makeFixtureListing(l, id), area_gross: null, bedrooms: null, bathrooms: null };
}

// Task 996 AC2 — in one row the price, the ID and the date end at the same distance from the bottom edge of every card (within 1 px).
// It first expects exactly four visible footers, so a page without cards fails.
async function expectFootersAtTheSameDistance(canvasElement: HTMLElement) {
  await waitFor(
    () => {
      const footers = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-card-part="footer"]')).filter(
        footer => footer.getBoundingClientRect().height > 0,
      );
      expect(footers).toHaveLength(4);
      const distances = footers.map(footer => {
        const card = footer.closest('.mantine-Card-root');
        expect(card).not.toBeNull();
        return card!.getBoundingClientRect().bottom - footer.getBoundingClientRect().bottom;
      });
      expect(
        Math.max(...distances) - Math.min(...distances),
        `the distance from each footer to its card's bottom edge: ${distances.map(d => d.toFixed(1)).join(', ')} px`,
      ).toBeLessThanOrEqual(1);
    },
    { timeout: 5000 },
  );
}

export const RailMixedTitleLengths: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    const text = MIXED_TITLE_LOCALE_TEXT[l] ?? MIXED_TITLE_LOCALE_TEXT.en;
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="rail">
          <ListingCard key="mixed-short" listing={makeMixedTitleListing(l, 'story-mixed-short', text.short)} variant="vertical" rates={FIXTURE_RATES} />
          <ListingCard key="mixed-long" listing={makeMixedTitleListing(l, 'story-mixed-long', text.long)} variant="vertical" rates={FIXTURE_RATES} />
          {fixtureCards(l, 1)}
          <ListingCard key="mixed-bare" listing={makeBareListing(l, 'story-mixed-bare')} variant="vertical" rates={FIXTURE_RATES} />
        </MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
  play: async ({ canvasElement }) => {
    await expectFootersAtTheSameDistance(canvasElement);
  },
};

export const GridMixedTitleLengths: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    const text = MIXED_TITLE_LOCALE_TEXT[l] ?? MIXED_TITLE_LOCALE_TEXT.en;
    return (
      <AuthContext.Provider value={MOCK_SIGNED_IN_AUTH}>
      <StoryPageGutter>
        <MantineListingCardTrack mode="grid">
          <ListingCard key="mixed-short" listing={makeMixedTitleListing(l, 'story-mixed-short-grid', text.short)} variant="vertical" rates={FIXTURE_RATES} />
          <ListingCard key="mixed-long" listing={makeMixedTitleListing(l, 'story-mixed-long-grid', text.long)} variant="vertical" rates={FIXTURE_RATES} />
          {fixtureCards(l, 1)}
          <ListingCard key="mixed-bare" listing={makeBareListing(l, 'story-mixed-bare-grid')} variant="vertical" rates={FIXTURE_RATES} />
        </MantineListingCardTrack>
      </StoryPageGutter>
      </AuthContext.Provider>
    );
  },
  play: async ({ canvasElement }) => {
    await expectFootersAtTheSameDistance(canvasElement);
  },
};

// Zero children — the track renders nothing visible and must not reserve height or throw.
export const Empty: Story = {
  render: () => (
    <StoryPageGutter>
      <MantineListingCardTrack mode="grid">{null}</MantineListingCardTrack>
    </StoryPageGutter>
  ),
};
