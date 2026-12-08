import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { storyT } from '@/stories/_storyI18n';
import { NotFoundView } from '@/components/layout/NotFoundView';

/**
 * Task 1109 — the page a visitor sees at an address under a language that names no page. The composition of ListingAccessRestrictedView: the listings page frame
 * and the canonical empty state; the View receives strings only. Strings come from the real messages through the toolbar locale.
 */
const meta: Meta<typeof NotFoundView> = {
  title: 'Patterns/Mantine/NotFoundView',
  component: NotFoundView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Task 1109 — the not-found page: breadcrumb band, then the empty state with a search icon, title, text and one action to the home page (full width below 640px). Viewport and locale switched via Storybook toolbar.' } },
  },
};
export default meta;
type Story = StoryObj<typeof NotFoundView>;

const localeOf = (context?: { globals?: Record<string, unknown> }) => (context?.globals?.locale as string) ?? 'en';

export const Default: Story = {
  render: (_, context) => {
    const l = localeOf(context);
    return (
      <NotFoundView
        homeHref={`/${l}`}
        homeLabel={storyT(l, 'nav.home')}
        currentLabel={storyT(l, 'not_found.title')}
        breadcrumbAriaLabel={storyT(l, 'common.aria_breadcrumb')}
        title={storyT(l, 'not_found.title')}
        description={storyT(l, 'not_found.text')}
        actionLabel={storyT(l, 'not_found.home_action')}
      />
    );
  },
};
