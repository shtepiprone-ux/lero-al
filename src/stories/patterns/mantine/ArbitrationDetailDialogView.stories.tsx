import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { ArbitrationDetailDialogView, type ArbitrationDetailDialogViewProps } from '@/components/admin/ArbitrationDetailDialogView'
import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'
import type { ArbitrationChatData } from '@/modules/admin/actions/arbitration'

// Task 1238 — presentational View of the chat of an arbitration, `/admin/arbitration`. Overlay only: each export opens the controlled `MantineModal` on mount (centred from 640px, the
// bottom sheet below). The typed decision is local state; nothing is called. The chat is labelled fixture data. Viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof ArbitrationDetailDialogView> = {
  title: 'Patterns/Mantine/ArbitrationDetailDialogView',
  component: ArbitrationDetailDialogView,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof ArbitrationDetailDialogView>

function chatData(status: ArbitrationStatusValue): ArbitrationChatData {
  return {
    chat: { id: '33333333-3333-4333-8333-333333333331', listingTitle: 'Apartament 2+1 në Tiranë', visitorName: 'Blerina Hoxha', ownerName: 'Agim Krasniqi' },
    tickets: [{
      id: 'a-1',
      status,
      reason: 'The flat was not as in the listing and the deposit was not returned.',
      decision: status === 'done' ? 'The deposit is returned to the visitor within five days.' : null,
      startedBy: 'visitor',
      createdAt: '2026-07-28T10:30:00Z',
    }],
    messages: [
      { id: 'm-1', kind: 'text', body: 'Is the flat still free for a viewing on Saturday?', side: 'visitor', createdAt: '2026-07-20T09:00:00Z', file: null },
      { id: 'm-2', kind: 'text', body: 'Yes. Saturday at 11:00 works for me.', side: 'owner', createdAt: '2026-07-20T09:05:00Z', file: null },
      { id: 'm-3', kind: 'text', body: 'Please send the deposit of 300 EUR before the viewing, the price is per month without the utility bills.', side: 'owner', createdAt: '2026-07-20T09:06:00Z', file: null },
      { id: 'm-4', kind: 'file', body: '', side: 'visitor', createdAt: '2026-07-21T12:00:00Z', file: { id: '44444444-4444-4444-8444-444444444444', filename: 'payment-confirmation.pdf' } },
    ],
    hasEarlier: true,
  }
}

type DemoProps = Partial<Pick<ArbitrationDetailDialogViewProps, 'data' | 'failed' | 'saving' | 'error' | 'loadingEarlier'>> & { initialDecision?: string }

function DialogDemo({ data = chatData('open'), failed = false, saving = false, error = null, loadingEarlier = false, initialDecision = '' }: DemoProps) {
  const [decision, setDecision] = useState(initialDecision)
  return (
    <ArbitrationDetailDialogView
      data={data}
      failed={failed}
      onRetry={() => {}}
      onLoadEarlier={() => {}}
      loadingEarlier={loadingEarlier}
      decision={decision}
      onDecisionChange={setDecision}
      onTake={() => {}}
      onFinish={() => {}}
      saving={saving}
      error={error}
      onClose={() => {}}
      now="2026-07-30T00:00:00.000Z"
    />
  )
}

export const Open: Story = { render: () => <DialogDemo /> }
/** taken for review: the decision field, and `Finish` off until it is filled */
export const InReview: Story = { render: () => <DialogDemo data={chatData('in_review')} /> }
export const Finishing: Story = { render: () => <DialogDemo data={chatData('in_review')} initialDecision="The deposit is returned to the visitor within five days." saving /> }
export const Finished: Story = { render: () => <DialogDemo data={chatData('done')} /> }
/** a step refused because the staff member is a side of the chat */
export const Refused: Story = { render: () => <DialogDemo error="own_chat" /> }
/** a chat found by its ID that has no arbitration and no message yet read */
export const ChatOnly: Story = { render: () => <DialogDemo data={{ ...chatData('open'), tickets: [], messages: [], hasEarlier: false }} /> }
export const Loading: Story = { render: () => <DialogDemo data={null} /> }
export const LoadFailed: Story = { render: () => <DialogDemo data={null} failed /> }
