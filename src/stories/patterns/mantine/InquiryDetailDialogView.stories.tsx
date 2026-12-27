import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { InquiryDetailDialogView } from '@/components/admin/InquiryDetailDialogView'
import type { InquiryRow, ReplyRow } from '@/components/admin/AdminInquiriesManager'
import type { StatusSelectOption } from '@/components/admin/StatusChangeSelect'
import type { ContactStatus } from '@/types/database'
import { expect, within } from 'storybook/test'
import { storyT } from '@/stories/_storyI18n'
import {
  FIXTURE_EMAIL_INQUIRY,
  FIXTURE_EMAIL_INQUIRY_REPLIES,
  FIXTURE_INQUIRIES,
  FIXTURE_INQUIRY_REPLIES,
  FIXTURE_LONG_ATTACHMENT_INQUIRY,
  FIXTURE_LONG_ATTACHMENT_INQUIRY_REPLIES,
  FIXTURE_REFUSED_ATTACHMENT_INQUIRY,
  FIXTURE_STORED_ATTACHMENT_INQUIRY,
  FIXTURE_STORED_ATTACHMENT_INQUIRY_REPLIES,
} from '@/stories/fixtures/admin.fixtures'

// Task 894 — presentational View of the inquiry detail dialog (Container/Presentational split of
// `AdminInquiriesManager`). GR-3a: CREATE — no canonical Story imported this View. Overlay-only Story (GR-3d: no
// gutter wrapper): each export opens the controlled `MantineModal` on mount — centred from 640px, bottom sheet
// below. The reply text is local state; the inquiries and replies are labelled fixture data. Viewport and locale
// come from the Storybook toolbar.
const meta: Meta<typeof InquiryDetailDialogView> = {
  title: 'Patterns/Mantine/InquiryDetailDialogView',
  component: InquiryDetailDialogView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Inquiry detail in the canonical `MantineModal`: sender, topic and mailbox, received date, the status select, the original message with line breaks kept, the reply history (or a notice when it could not be loaded) and the reply composer.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof InquiryDetailDialogView>

// Fixture data (labelled).
const STATUS_OPTIONS: StatusSelectOption<ContactStatus>[] = [
  { code: 'new', labelKey: 'status_new' },
  { code: 'in_progress', labelKey: 'status_in_progress' },
  { code: 'closed', labelKey: 'status_closed' },
]

function DialogDemo({
  inquiry,
  replies = [],
  isPending = false,
  initialBody = '',
  canDelete = false,
  initialDeleteConfirm = false,
}: { inquiry: InquiryRow; replies?: ReplyRow[]; isPending?: boolean; initialBody?: string; canDelete?: boolean; initialDeleteConfirm?: boolean }) {
  const [body, setBody] = useState(initialBody)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(initialDeleteConfirm)
  return (
    <InquiryDetailDialogView
      inquiry={inquiry}
      replies={replies}
      subject={inquiry.custom_subject ?? inquiry.topic}
      statusOptions={STATUS_OPTIONS}
      replyBody={body}
      onReplyBodyChange={setBody}
      isPending={isPending}
      onStatusSubmit={() => {}}
      onSendReply={() => {}}
      onClose={() => {}}
      canDelete={canDelete}
      showDeleteConfirm={showDeleteConfirm}
      deleting={false}
      onRequestDelete={() => setShowDeleteConfirm(true)}
      onCancelDelete={() => setShowDeleteConfirm(false)}
      onConfirmDelete={() => setShowDeleteConfirm(false)}
    />
  )
}

export const New: Story = { render: () => <DialogDemo inquiry={FIXTURE_INQUIRIES[0]} /> }

// Task 1048 (O1048-2, O1048-3): an administrator's footer is Delete (resting, red label) and Send reply; every other Story keeps the moderator's footer, Send reply with Close below 640px only.
export const Administrator: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_INQUIRIES[1]} replies={FIXTURE_INQUIRY_REPLIES} canDelete />,
}

// Task 1048: Delete asks first. The confirmation names what goes and that it is final; while it is open it is the only exposed dialog.
export const DeleteConfirm: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_INQUIRIES[1]} replies={FIXTURE_INQUIRY_REPLIES} canDelete initialDeleteConfirm />,
}

export const WithReplies: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_INQUIRIES[1]} replies={FIXTURE_INQUIRY_REPLIES} />,
}

export const RepliesLoadFailed: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_INQUIRIES[1]} replies={[]} />,
}

// Task 1044: an inquiry received by mail, its two attachment names, a staff reply and the customer's answer (neutral badge and address, its attachment name).
export const EmailThread: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_EMAIL_INQUIRY} replies={FIXTURE_EMAIL_INQUIRY_REPLIES} />,
}

// Task 1044: a 200-character file name without a space and the customer's answer from a long address wrap inside the dialog and are never clipped.
export const LongAttachmentName: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_LONG_ATTACHMENT_INQUIRY} replies={FIXTURE_LONG_ATTACHMENT_INQUIRY_REPLIES} />,
}

// Task 1047: the files of a received mail are stored: each name is a link (a photo and a PDF open in a new tab, the DOCX is downloaded), under "Attachments".
export const StoredAttachments: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_STORED_ATTACHMENT_INQUIRY} replies={FIXTURE_STORED_ATTACHMENT_INQUIRY_REPLIES} />,
}

// Task 1193: a file that was not kept shows its name, its size and why, under "Attachments": one stored photo, then each reason code once (the last name has 200 characters and wraps).
// The dialog is a portal, so `play` reads `document.body`; every reason is the text of the locale of the toolbar.
export const RefusedAttachments: Story = {
  render: () => <DialogDemo inquiry={FIXTURE_REFUSED_ATTACHMENT_INQUIRY} replies={FIXTURE_STORED_ATTACHMENT_INQUIRY_REPLIES} />,
  play: async ({ globals }) => {
    const locale = (globals?.locale as string | undefined) ?? 'en'
    const body = within(document.body)
    for (const code of ['type_not_allowed', 'office_legacy_or_protected', 'active_content', 'pdf_protected', 'unreadable']) {
      await expect(await body.findByText(storyT(locale, `admin.inquiries.attachment_refused_${code}`))).toBeTruthy()
    }
    // the first list is titled "Attachments": every file is stored or has its reason
    await expect((await body.findAllByText(storyT(locale, 'admin.inquiries.attachments_title'))).length).toBeGreaterThan(0)
    await expect(body.queryByText(storyT(locale, 'admin.inquiries.attachments_not_kept'))).toBeNull()
  },
}

export const Sending: Story = {
  render: () => (
    <DialogDemo
      inquiry={FIXTURE_INQUIRIES[1]}
      replies={FIXTURE_INQUIRY_REPLIES}
      isPending
      initialBody="Thank you, the address is correct."
    />
  ),
}
