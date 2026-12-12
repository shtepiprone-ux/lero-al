import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { within, userEvent } from 'storybook/test'
import { ListingReportDialog } from '@/modules/listings/components/ListingReportDialog'
import { MantineStoryShell } from '../_MantineStoryShell'
import { storyT } from '@/stories/_storyI18n'

/**
 * Task 795 (clause 16d tier-1) — canonical Mantine story for the real production `ListingReportDialog` (rendered by `ListingContact` in the contact card's `reportTrigger` slot, the listing page's
 * only report button). Statically imports the real component. Enrolled in `scripts/mantine-migration-scope.json`; the overlay rows are in `scripts/rendered-interaction-states.json`.
 *
 * Three states, as `SaveToCollectionButton.stories.tsx` (the real component, the action unmocked, the open states by `play`): `Closed` (the quiet trigger, unopened; the closed state after a successful
 * report is this one), `DialogOpen` (the trigger clicked: six reason cards, none chosen, the comment, Cancel and a disabled Submit) and `ReasonChosen` (a card chosen, Submit enabled). The sending state
 * is not a Story (the real action answers within a second): `ReportListingDialog.smoke.test.tsx` proves that Submit and Cancel are disabled while the report is sending; the result toasts are `main`'s.
 */
const meta: Meta<typeof ListingReportDialog> = {
  title: 'Mantine/Primitives/ListingReportDialog',
  component: ListingReportDialog,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof ListingReportDialog>

const render = () => (
  <MantineStoryShell>
    <ListingReportDialog listingId="story-listing-1" />
  </MantineStoryShell>
)

type PlayContext = { canvasElement: HTMLElement; context: { globals?: Record<string, unknown> } }

/** Opens the dialog through its trigger; the dialog is named by its title, which differs from the trigger's text. */
async function openDialog({ canvasElement, context }: PlayContext) {
  const locale = (context?.globals?.locale as string) ?? 'en'
  const canvas = within(canvasElement.ownerDocument.body)
  const trigger = await canvas.findByRole('button', { name: storyT(locale, 'listing.report_listing') })
  await userEvent.click(trigger)
  await canvas.findByRole('dialog', { name: storyT(locale, 'listing.report_dialog_title') }, { timeout: 4000 })
  return { locale, canvas }
}

export const Closed: Story = { render }

export const DialogOpen: Story = {
  render,
  play: async (play: PlayContext) => {
    await openDialog(play)
  },
}

export const ReasonChosen: Story = {
  render,
  play: async (play: PlayContext) => {
    const { locale, canvas } = await openDialog(play)
    await userEvent.click(await canvas.findByRole('radio', { name: storyT(locale, 'listing.report_reason_fraud') }))
  },
}
