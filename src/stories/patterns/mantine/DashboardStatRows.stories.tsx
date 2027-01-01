import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { SimpleGrid } from '@mantine/core';
import { Inbox } from 'lucide-react';
import { storyT } from '@/stories/_storyI18n';
import { MantineDashboardStatRows, type DashboardStatRow } from '@/design-system/mantine/patterns/MantineDashboardStatRows';
import { MantineDashboardCard } from '@/design-system/mantine/patterns/MantineDashboardCard';
import { theme } from '@/design-system/mantine/theme';
import { StoryPageGutter } from '@/stories/_StoryPageGutter';

const meta: Meta<typeof MantineDashboardStatRows> = {
  title: 'Patterns/Mantine/DashboardStatRows',
  component: MantineDashboardStatRows,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Canonical dashboard labelled-count-row list (spec v3.3 §17.2 ADM-09, §17.3 AGT-01/AGT-02). Each row is its own link at least `touchTarget` (44px) tall; a row without `href` (Task 890, the activity totals strip) is plain text with no anchor and no chevron. `allZeroState` replaces the rows only when the caller passes it. Task 843. Viewport and locale switched via Storybook toolbar (Task 799 caveat).' } },
  },
};
export default meta;
type Story = StoryObj<typeof MantineDashboardStatRows>;

function threeRows(l: string): DashboardStatRow[] {
  return [
    { label: storyT(l, 'storybook.mantine.dashboard_rows_label_pending'), count: 3, href: '/admin/reports?status=pending', tone: 'warning' },
    { label: storyT(l, 'storybook.mantine.dashboard_rows_label_in_review'), count: 0, href: '/admin/reports?status=in_review', tone: 'neutral' },
    { label: storyT(l, 'storybook.mantine.dashboard_rows_label_rejected'), count: 1, href: '/admin/reports?status=rejected', tone: 'danger' },
  ];
}

export const Default: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <StoryPageGutter>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          <MantineDashboardStatRows rows={threeRows(l)} state="ready" />

          {/* Revision 1, F1 — the all-zero demo passes real rows with count 0 (AC3's own
              `[0, 0, 0]` shape), not `rows={[]}`, since the pattern now evaluates
              `rows.every((r) => r.count === 0)` itself rather than trusting the caller alone. */}
          <MantineDashboardStatRows
            rows={[
              { label: storyT(l, 'storybook.mantine.dashboard_rows_label_pending'), count: 0, href: '/admin/reports?status=pending', tone: 'warning' },
              { label: storyT(l, 'storybook.mantine.dashboard_rows_label_in_review'), count: 0, href: '/admin/reports?status=in_review', tone: 'neutral' },
              { label: storyT(l, 'storybook.mantine.dashboard_rows_label_rejected'), count: 0, href: '/admin/reports?status=rejected', tone: 'danger' },
            ]}
            allZeroState={{
              icon: <Inbox size={theme.other!.iconSize!.decorative} aria-hidden="true" />,
              text: storyT(l, 'storybook.mantine.dashboard_rows_all_zero_text'),
            }}
            state="ready"
          />

          <MantineDashboardStatRows
            rows={threeRows(l)}
            state="loading"
            loadingAriaLabel={storyT(l, 'dashboard.common.loading_label')}
          />

          <MantineDashboardStatRows
            rows={threeRows(l)}
            state="error"
            errorMessage={storyT(l, 'storybook.mantine.dashboard_rows_error')}
            retryLabel={storyT(l, 'dashboard.common.retry')}
            onRetry={() => {}}
          />
        </SimpleGrid>
      </StoryPageGutter>
    );
  },
  parameters: { throwPlayFunctionExceptions: true },
  // AC3 — three rows with counts [3,0,1] render three links; AC6 — each link is >= touchTarget tall.
  play: async ({ canvasElement }) => {
    const firstGroupLinks = canvasElement.querySelectorAll('a');
    expect(firstGroupLinks.length).toBe(3); // the "ready" three-row group only renders <a> rows
    const minPx = 44; // resolved theme.other.touchTarget at a 16px root
    for (const link of firstGroupLinks) {
      const rect = link.getBoundingClientRect();
      expect(rect.height).toBeGreaterThanOrEqual(minPx - 1); // -1: sub-pixel rounding tolerance
    }
  },
};

/** Task 890 (R5, AC5) — rows with no `href`: three rows of text and counts, no `<a>`, no chevron. */
export const NoLinks: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    const rows: DashboardStatRow[] = threeRows(l).map(({ label, count }) => ({ label, count }));
    return (
      <StoryPageGutter>
        <MantineDashboardStatRows rows={rows} state="ready" />
      </StoryPageGutter>
    );
  },
  parameters: { throwPlayFunctionExceptions: true },
  play: async ({ canvasElement }) => {
    expect(canvasElement.querySelectorAll('a').length).toBe(0);
    expect(canvasElement.querySelectorAll('svg').length).toBe(0); // no chevron
    expect(canvasElement.textContent).toContain('3');
  },
};

/** Task 1258 (D78-36) — `bars`, the ranked list: rows with links, rows without, and a row at zero (no bar). */
export const Bars: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    const linked = threeRows(l).map(({ label, count, href }) => ({ label, count: count * 4, href }));
    return (
      <StoryPageGutter>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <MantineDashboardStatRows bars rows={linked} state="ready" />
          <MantineDashboardStatRows bars rows={linked.map(({ label, count }) => ({ label, count }))} state="ready" />
        </SimpleGrid>
      </StoryPageGutter>
    );
  },
  parameters: { throwPlayFunctionExceptions: true },
  // Each list has counts 12, 0 and 4: two bars, the second a third of the first.
  play: async ({ canvasElement }) => {
    const bars = [...canvasElement.querySelectorAll<HTMLElement>('[data-bar]')];
    expect(bars.length).toBe(4);
    for (const bar of bars) expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(Math.round(bars[0].getBoundingClientRect().width / bars[1].getBoundingClientRect().width)).toBe(3);
    expect(canvasElement.querySelectorAll('a').length).toBe(3);
  },
};

/** Task 1258 Revision 1 (Review 1, F4) — a short ranked list beside a longer one, in two cards of one grid row: the rows of the short list start at the top, one under the other. */
export const BarsShort: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    const labels = threeRows(l).map(({ label }) => label);
    const rows = (counts: number[]): DashboardStatRow[] =>
      counts.map((count, i) => ({ key: `row-${i}`, label: labels[i % labels.length], count }));
    const title = storyT(l, 'storybook.mantine.dashboard_card_title');
    return (
      <StoryPageGutter>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <MantineDashboardCard title={title} state="ready" fill>
            <MantineDashboardStatRows bars rows={rows([12, 9, 7, 5, 3, 1])} state="ready" />
          </MantineDashboardCard>
          <MantineDashboardCard title={title} state="ready" fill>
            <MantineDashboardStatRows bars rows={rows([8, 2])} state="ready" />
          </MantineDashboardCard>
        </SimpleGrid>
      </StoryPageGutter>
    );
  },
  parameters: { throwPlayFunctionExceptions: true },
  play: async ({ canvasElement }) => {
    const short = canvasElement.querySelectorAll('.mantine-Card-root')[1];
    // A bar is as tall as its row (top 0, bottom 0), so the two bars measure the two rows.
    const bars = [...short.querySelectorAll<HTMLElement>('[data-bar]')].map((bar) => bar.getBoundingClientRect());
    expect(bars.length).toBe(2);
    expect(bars[1].top - bars[0].bottom).toBeLessThanOrEqual(8);
  },
};

export const Loading: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <StoryPageGutter>
        <MantineDashboardStatRows
          rows={threeRows(l)}
          state="loading"
          loadingAriaLabel={storyT(l, 'dashboard.common.loading_label')}
        />
      </StoryPageGutter>
    );
  },
};

export const Error: Story = {
  render: (_, context) => {
    const l = (context?.globals?.locale as string) ?? 'en';
    return (
      <StoryPageGutter>
        <MantineDashboardStatRows
          rows={threeRows(l)}
          state="error"
          errorMessage={storyT(l, 'storybook.mantine.dashboard_rows_error')}
          retryLabel={storyT(l, 'dashboard.common.retry')}
          onRetry={() => {}}
        />
      </StoryPageGutter>
    );
  },
};
