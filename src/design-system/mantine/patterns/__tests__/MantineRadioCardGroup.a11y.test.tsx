/**
 * Task 795 (AC4, O795-3): a choice group is named by its heading. `MantineRadioCardGroup` renders a `Radio.Group` (`role="radiogroup"`, WAI-ARIA 1.2: "Accessible Name Required: True"),
 * whose `aria-labelledby` points at `labelProps.id`; with no `labelProps.id` Mantine points it at an id no element holds (`InputsGroupFieldset.mjs`), so the group has no name.
 * `labelledBy` is the id of the group's visible heading. The two admin dialogs that render a group each render one named group.
 */
import React from 'react'
import { cleanup, screen } from '@testing-library/react'
import { Text } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import messages from '../../../../../messages/en.json'
import { renderApp, setViewport } from './viewportKit'
import { MantineRadioCardGroup, MantineRadioCardOption } from '../MantineRadioCardOption'
import { PremiumDialogView } from '@/components/admin/PremiumDialogView'
import { TicketDetailDialogView } from '@/components/admin/TicketDetailDialogView'
import type { SupportTicketRow } from '@/components/admin/AdminSupportManager'

beforeEach(() => { setViewport(1024); Element.prototype.scrollIntoView = vi.fn() })
afterEach(cleanup)

function Named({ labelledBy }: { labelledBy: string }) {
  return (
    <>
      <Text id="status-heading">Status</Text>
      <MantineRadioCardGroup defaultValue="a" labelledBy={labelledBy}>
        <MantineRadioCardOption value="a" label="Active" />
        <MantineRadioCardOption value="b" label="Paused" />
      </MantineRadioCardGroup>
    </>
  )
}

describe('MantineRadioCardGroup is named by its heading', () => {
  it('[AC4] with <Text id={id}>Status</Text> and labelledBy={id}, the radiogroup resolves by the name "Status"', () => {
    renderApp(<Named labelledBy="status-heading" />)
    const group = screen.getByRole('radiogroup', { name: 'Status' })
    expect(group.getAttribute('aria-labelledby')).toBe('status-heading')
    expect(screen.getAllByRole('radio')).toHaveLength(2)
  })

  it('[AC4] empty input: a labelledBy that no element holds leaves the group with no name, so the lookup by name throws', () => {
    renderApp(<Named labelledBy="no-such-heading" />)
    expect(() => screen.getByRole('radiogroup', { name: 'Status' })).toThrow()
  })
})

const TICKET = {
  id: 't-1', subject: 'Cannot upload photos', status: 'open', ticket_type: 'support', complaint_type: null, reason: null, assigned_to: null,
  created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z', reporter: null, reported: null, created_by_admin: null,
} as SupportTicketRow

describe('the admin dialogs name their one choice group', () => {
  it('[AC4] PremiumDialogView renders one radiogroup, named by its section title', () => {
    renderApp(
      <PremiumDialogView
        listingTitle="Flat in Tirana" isPremium={false} premiumUntil={null}
        presets={[{ label: '7 days', days: 7 }, { label: '30 days', days: 30 }]}
        choice="" customDate="" saving={false}
        onChoiceChange={vi.fn()} onCustomDateChange={vi.fn()} onSave={vi.fn()} onRemove={vi.fn()} onClose={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('radiogroup')).toHaveLength(1)
    expect(screen.getByRole('radiogroup', { name: messages.admin.listings.premium_quick_label })).toBeTruthy()
  })

  it('[AC4] TicketDetailDialogView renders one radiogroup, named by its section title', () => {
    renderApp(
      <TicketDetailDialogView
        ticket={TICKET} events={[]} newStatus="open" onNewStatusChange={vi.fn()} note="" onNoteChange={vi.fn()} updating={false} onUpdate={vi.fn()} onClose={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('radiogroup')).toHaveLength(1)
    expect(screen.getByRole('radiogroup', { name: messages.admin.support.status_change_label })).toBeTruthy()
  })
})
