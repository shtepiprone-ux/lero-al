import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { within, userEvent } from 'storybook/test'
import { ClearRecentlyViewedButton } from '@/modules/listings/components/ClearRecentlyViewedButton'
import { MantineStoryShell } from '../_MantineStoryShell'
import { storyT } from '@/stories/_storyI18n'

/**
 * Task 795 (clause 16d tier-1) — canonical Mantine story for the real production `ClearRecentlyViewedButton` (rendered by `RecentlyViewedSection` on the cabinet profile only). Statically imports the real
 * component. Enrolled in `scripts/mantine-migration-scope.json`; the overlay rows are in `scripts/rendered-interaction-states.json`.
 *
 * Three states, as `SaveToCollectionButton.stories.tsx` (the real component, the action unmocked, the open states by `play`): `Closed` (the quiet trigger, unopened), `ConfirmOpen` (the trigger clicked:
 * the consequence, Cancel and the red Clear) and `Clearing` (Clear pressed: both buttons are disabled and Clear shows its loader, captured at the click without awaiting the action's own answer; the toasts
 * and the refresh are `main`'s).
 */
const meta: Meta<typeof ClearRecentlyViewedButton> = {
  title: 'Mantine/Primitives/ClearRecentlyViewedButton',
  component: ClearRecentlyViewedButton,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof ClearRecentlyViewedButton>

const render = () => (
  <MantineStoryShell>
    <ClearRecentlyViewedButton />
  </MantineStoryShell>
)

type PlayContext = { canvasElement: HTMLElement; context: { globals?: Record<string, unknown> } }

/** Opens the confirmation through its trigger; the dialog is named by its title, which differs from the trigger's text. */
async function openConfirm({ canvasElement, context }: PlayContext) {
  const locale = (context?.globals?.locale as string) ?? 'en'
  const canvas = within(canvasElement.ownerDocument.body)
  const trigger = await canvas.findByRole('button', { name: storyT(locale, 'listing.recently_viewed_clear') })
  await userEvent.click(trigger)
  await canvas.findByRole('dialog', { name: storyT(locale, 'listing.recently_viewed_clear_title') }, { timeout: 4000 })
  return { locale, canvas }
}

export const Closed: Story = { render }

export const ConfirmOpen: Story = {
  render,
  play: async (play: PlayContext) => {
    await openConfirm(play)
  },
}

export const Clearing: Story = {
  render,
  play: async (play: PlayContext) => {
    const { locale, canvas } = await openConfirm(play)
    // Deliberately not awaited past the click: `clearing` flips synchronously when the confirm starts, before the action answers.
    await userEvent.click(await canvas.findByRole('button', { name: storyT(locale, 'listing.recently_viewed_clear_confirm') }))
  },
}
