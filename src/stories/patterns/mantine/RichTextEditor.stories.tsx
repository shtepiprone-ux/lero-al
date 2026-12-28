import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { expect, waitFor } from 'storybook/test'
import { MantineRichTextEditor } from '@/design-system/mantine/patterns/MantineRichTextEditor'
import { useCmsEditorLabels } from '@/components/admin/PageEditorDialogView'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { RICH_LAYOUT_BODIES, richFixtureLocale } from '@/stories/fixtures/richContent.fixtures'

// Task 868 (R12) — the canonical rich-text editor pattern (Mantine `RichTextEditor` on Tiptap, D868-2).
// No canonical Story imported it before (GR-3a: CREATE). It is controlled; `onUploadImage` is a labelled
// fixture that resolves a fixture URL after a short delay, and the pattern does no networking itself.
// The toolbar strings are the real `admin.pages.editor.*` messages, so the locale toolbar switches them.
// Viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof MantineRichTextEditor> = {
  title: 'Patterns/Mantine/RichTextEditor',
  component: MantineRichTextEditor,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Controlled HTML editor in `Input.Wrapper` (label + error), the WordPress classic layout (Task 990, O990-1): "Add media" and the Visual/Text tabs above a two-row icon toolbar (bold, italic, strikethrough, lists, quote, horizontal line, alignment, link, table menu, row toggle, full screen; the Paragraph select with h2–h6 and preformatted, underline, justify, the theme-palette text colour, undo, redo). "Text" mode edits the HTML with the WordPress quicktags. Emits `""` for an empty document.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof MantineRichTextEditor>

// Fixture: a stand-in for the upload route; resolves a fixture image URL.
const FIXTURE_IMAGE_URL = 'https://res.cloudinary.com/demo/image/upload/v1/sample.jpg'
function fakeUpload(): Promise<string> {
  return new Promise(resolve => setTimeout(() => resolve(FIXTURE_IMAGE_URL), 600))
}

function EditorDemo({
  withContent = false,
  withError = false,
  uploading = false,
}: {
  withContent?: boolean
  withError?: boolean
  uploading?: boolean
}) {
  const locale = richFixtureLocale(useLocale())
  const t = useTranslations('admin.pages')
  const labels = useCmsEditorLabels()
  const [value, setValue] = useState(withContent ? RICH_LAYOUT_BODIES[locale] : '')
  return (
    <StoryPageGutter>
      <MantineRichTextEditor
        label={t('field_body_label')}
        value={value}
        onChange={setValue}
        error={withError ? t('sq_body_required') : undefined}
        labels={labels}
        uploading={uploading}
        onUploadImage={fakeUpload}
      />
    </StoryPageGutter>
  )
}

export const Default: Story = { render: () => <EditorDemo /> }

/** The computed colour of a CSS variable, read in `host`. */
function colorOf(host: HTMLElement, variable: string): string {
  const probe = host.appendChild(document.createElement('span'))
  probe.style.color = `var(${variable})`
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
}

// Task 1269 (AC5): Mantine 9 ships its own look for a table and for a disabled control of the editor; both keep that of Mantine 8. The play
// fails when there is no table or no disabled control.
export const WithContent: Story = {
  render: () => <EditorDemo withContent />,
  play: async ({ canvasElement }) => {
    const { table, control } = await waitFor(() => {
      const table = canvasElement.querySelector<HTMLTableElement>('.mantine-RichTextEditor-content table')
      const control = canvasElement.querySelector<HTMLElement>('.mantine-RichTextEditor-control[data-disabled]')
      expect(table).not.toBeNull()
      expect(control).not.toBeNull()
      return { table: table!, control: control! }
    })
    const box = getComputedStyle(table)
    const wrapper = getComputedStyle(table.parentElement!)
    await expect([box.display, box.tableLayout, box.overflowX, box.marginBottom]).toEqual(['block', 'auto', 'auto', '0px'])
    await expect([wrapper.overflowX, wrapper.marginBottom]).toEqual(['visible', '0px'])

    // The header row, the first row under it and the last row
    const [head, first, last] = [table.rows[0], table.rows[1], table.rows[table.rows.length - 1]].map((row) => row.cells[0])
    for (const cell of [head, first, last]) {
      const { paddingTop, paddingLeft, fontSize, verticalAlign } = getComputedStyle(cell)
      await expect([paddingTop, paddingLeft, fontSize, verticalAlign]).toEqual(['8px', '12px', '14px', 'middle'])
    }
    const lines = (cell: HTMLTableCellElement) => {
      const { borderTopWidth, borderRightWidth, borderBottomWidth, borderLeftWidth } = getComputedStyle(cell)
      return [borderTopWidth, borderRightWidth, borderBottomWidth, borderLeftWidth]
    }
    await expect(lines(head)).toEqual(['0px', '0px', '0px', '0px'])
    await expect(lines(first)).toEqual(['0px', '0px', '1px', '0px'])
    await expect(lines(last)).toEqual(['0px', '0px', '0px', '0px'])
    await expect(getComputedStyle(first).borderBottomColor).toBe(colorOf(canvasElement, '--mantine-color-gray-3'))

    // A selected cell has no tint
    first.classList.add('selectedCell')
    const tint = getComputedStyle(first).backgroundColor
    first.classList.remove('selectedCell')
    await expect(tint).toBe('rgba(0, 0, 0, 0)')

    const { opacity, color, backgroundColor } = getComputedStyle(control)
    await expect([opacity, color, backgroundColor]).toEqual(['1', colorOf(canvasElement, '--mantine-color-disabled-color'), colorOf(canvasElement, '--mantine-color-disabled')])
  },
}

export const WithError: Story = { render: () => <EditorDemo withError /> }

// Opens the image dialog on load, with the upload action in its loading state.
export const ImageUploading: Story = {
  render: () => <EditorDemo uploading />,
  play: async ({ canvasElement }) => {
    // Task 990: the image function is "Add media" above the toolbar (it was an item of the Insert menu).
    canvasElement.querySelector<HTMLElement>('.lucide-image-plus')?.closest('button')?.click()
  },
}

// Task 990: the "Text" mode (the body's HTML with the WordPress quicktags), opened on load on a body with content.
export const TextMode: Story = {
  render: () => <EditorDemo withContent />,
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[role="tab"][id$="-tab-text"]')?.click()
  },
}
