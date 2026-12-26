import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { userEvent, within } from 'storybook/test'
import { StartArbitrationDialogView, type StartArbitrationDialogViewProps } from '@/modules/chats/components/StartArbitrationDialogView'
import { storyT } from '../../_storyI18n'

/**
 * Task 1238 — canonical Mantine story for the real production `StartArbitrationDialogView`, the dialog that asks for the reason of an arbitration. Overlay only: each export opens the
 * controlled `MantineModal` on mount (centred from 640px, the bottom sheet below). The typed reason and the send in flight are local state; nothing is called. Locale and viewport come
 * from the Storybook toolbar.
 */
const meta: Meta<typeof StartArbitrationDialogView> = {
  title: 'Mantine/Primitives/StartArbitrationDialogView',
  component: StartArbitrationDialogView,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof StartArbitrationDialogView>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

interface DemoProps {
  initialReason?: string
  initialSending?: boolean
  error?: StartArbitrationDialogViewProps['error']
}

function Demo({ initialReason = '', initialSending = false, error = null }: DemoProps) {
  const [reason, setReason] = useState(initialReason)
  const [sending, setSending] = useState(initialSending)
  return <StartArbitrationDialogView opened reason={reason} onReasonChange={setReason} onSubmit={() => setSending(true)} onClose={() => {}} sending={sending} error={error} />
}

function stateOf(props: (locale: string) => DemoProps): Story {
  return { render: (_args, context) => <Demo {...props(localeOf(context?.globals))} /> }
}

/** the empty dialog: the send button is off until a reason is typed */
export const Empty: Story = stateOf(() => ({}))
/** a reason is typed and sent: the buttons wait for the answer */
export const TypedAndSent: Story = {
  render: () => <Demo />,
  play: async ({ canvasElement, globals }) => {
    const locale = localeOf(globals)
    const body = within(canvasElement.ownerDocument.body)
    const dialog = within(await body.findByRole('dialog', {}, { timeout: 4000 }))
    await userEvent.type(dialog.getByLabelText(storyT(locale, 'chats.arbitration_reason_label')), storyT(locale, 'storybook.chats.dispute_reason'))
    await userEvent.click(dialog.getByRole('button', { name: storyT(locale, 'chats.arbitration_submit') }))
  },
}
/** a refused send keeps the typed text and says why */
export const Refused: Story = stateOf((locale) => ({ initialReason: storyT(locale, 'storybook.chats.dispute_reason'), error: 'already_open' }))
/** the longest reason, 2000 characters */
export const LongestReason: Story = stateOf((locale) => ({ initialReason: `${storyT(locale, 'storybook.chats.dispute_reason')} `.repeat(40).slice(0, 2000) }))
