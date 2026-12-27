import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { storyT } from '@/stories/_storyI18n';
import { StoryPageGutter } from '@/stories/_StoryPageGutter';
import { MantineDashboardMetricPanel, type DashboardMetric } from '@/design-system/mantine/patterns/MantineDashboardMetricPanel';
import { formatCount, formatDateRange, formatDayNumber, formatShortDate } from '@/lib/formatters';
import { tiraneAbsoluteLabel } from '@/lib/dashboard/period';
import { theme } from '@/design-system/mantine/theme';

const meta: Meta<typeof MantineDashboardMetricPanel> = {
  title: 'Patterns/Mantine/DashboardMetricPanel',
  component: MantineDashboardMetricPanel,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Canonical dashboard metric switch over one chart (Task 1258, D78-36): one tab per metric with its label, total and change, and the chart of the chosen metric only. A failed metric shows "—" and its error with Retry; the others stay. Composes `MantineDashboardCard` and `MantineDashboardLineChart`. Viewport and locale switched via Storybook toolbar (Task 799 caveat).' } },
  },
};
export default meta;
type Story = StoryObj<typeof MantineDashboardMetricPanel>;

// Fixed fixture dates and values (never `Math.random()`, check:stories §14.10).
const DATES = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10));
const points = (base: number) => DATES.map((date, i) => ({ date, value: base + ((i * 7) % 11) }));
const sumOf = (values: { value: number }[]) => values.reduce((total, p) => total + p.value, 0);
const STALE_AT_ISO = '2026-09-30T08:05:00.000Z';

function metricsOf(l: string): DashboardMetric[] {
  const metric = (key: string, label: string, color: string, base: number, extra: Partial<DashboardMetric> = {}): DashboardMetric => ({
    key,
    label,
    total: formatCount(sumOf(points(base)), l),
    color,
    points: points(base),
    state: 'ready',
    ...extra,
  });
  return [
    metric('recordedViews', storyT(l, 'admin.dashboard.activity_series_views'), theme.other!.chartSeries!.recordedViews!, 40, {
      change: { text: '+12%', tone: 'success' },
      description: storyT(l, 'admin.dashboard.activity_desc_views'),
    }),
    metric('whatsappClicks', storyT(l, 'admin.dashboard.activity_series_whatsapp'), theme.other!.chartSeries!.whatsappClicks!, 6, {
      change: { text: '-4%', tone: 'danger' },
      description: storyT(l, 'admin.dashboard.activity_desc_whatsapp'),
    }),
    metric('newListings', storyT(l, 'admin.dashboard.trends_series_listings'), 'brand.4', 3),
    metric('newUsers', storyT(l, 'admin.dashboard.trends_series_users'), 'gray.4', 1),
  ];
}

function Panel({ l, metrics }: { l: string; metrics: DashboardMetric[] }) {
  return (
    <StoryPageGutter>
      <MantineDashboardMetricPanel
        title={storyT(l, 'admin.dashboard.activity_card_title').replace('{period}', storyT(l, 'dashboard.period.label_30d'))}
        scopeLabel={formatDateRange(DATES[0], DATES[DATES.length - 1], l)}
        metrics={metrics}
        dateLabel={formatDayNumber}
        tooltipDateLabel={(date) => formatShortDate(date, l)}
        valueLabel={(n) => formatCount(n, l)}
        errorText={storyT(l, 'admin.dashboard.error_generic')}
        retryLabel={storyT(l, 'dashboard.common.retry')}
        onRetry={() => {}}
        loadingAriaLabel={storyT(l, 'dashboard.common.loading_label')}
      />
    </StoryPageGutter>
  );
}

const localeOf = (context: { globals?: Record<string, unknown> }) => (context.globals?.locale as string) ?? 'en';
/** The first metric with a state of its own; the others as in `Default`. */
const withFirst = (l: string, patch: Partial<DashboardMetric>) => metricsOf(l).map((m, i) => (i === 0 ? { ...m, ...patch } : m));

export const Default: Story = {
  render: (_, context) => <Panel l={localeOf(context)} metrics={metricsOf(localeOf(context))} />,
  parameters: { throwPlayFunctionExceptions: true },
  play: async ({ canvasElement }) => {
    const tabs = within(canvasElement).getAllByRole('tab');
    expect(tabs.length).toBe(4);
    await userEvent.click(tabs[1]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(within(canvasElement).getAllByRole('tabpanel').length).toBe(1); // one chart at a time
  },
};

export const Failed: Story = {
  render: (_, context) => <Panel l={localeOf(context)} metrics={withFirst(localeOf(context), { state: 'error' })} />,
};

export const Stale: Story = {
  render: (_, context) => {
    const l = localeOf(context);
    return <Panel l={l} metrics={withFirst(l, { stale: { label: storyT(l, 'admin.dashboard.activity_stale_label'), time: tiraneAbsoluteLabel(STALE_AT_ISO, l) } })} />;
  },
};

export const Empty: Story = {
  render: (_, context) => {
    const l = localeOf(context);
    return <Panel l={l} metrics={withFirst(l, { state: 'empty', total: formatCount(0, l), change: undefined, emptyText: storyT(l, 'admin.dashboard.activity_empty') })} />;
  },
};

export const Loading: Story = {
  render: (_, context) => <Panel l={localeOf(context)} metrics={withFirst(localeOf(context), { state: 'loading', total: '—', change: undefined })} />,
};

/** Labels longer than a phone holds: the tab list scrolls sideways and nothing is cut. */
export const LongLabels: Story = {
  render: (_, context) => {
    const l = localeOf(context);
    const long = [
      storyT(l, 'admin.dashboard.location_requests_title'),
      storyT(l, 'admin.dashboard.cities_card_title'),
      storyT(l, 'cabinet.statistics.agt01_expiring'),
      storyT(l, 'admin.dashboard.recent_listings_title'),
    ];
    return <Panel l={l} metrics={metricsOf(l).map((m, i) => ({ ...m, label: long[i] }))} />;
  },
};
