import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ListingDetailLoading } from '@/modules/listings/components/ListingDetailLoading';

const meta: Meta<typeof ListingDetailLoading> = {
  title: 'Patterns/Mantine/ListingDetailLoading',
  component: ListingDetailLoading,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Task 1004 — the listing page\'s loading shell: the page\'s own frame, columns, gallery height and cards with the text taken out. No prop, no data, no text; hidden from assistive technology. Viewport switched via Storybook toolbar.' } },
  },
};
export default meta;
type Story = StoryObj<typeof ListingDetailLoading>;

export const Default: Story = {
  render: () => <ListingDetailLoading />,
};
