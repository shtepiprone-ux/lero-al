'use client'

import { useMemo, useRef, useState } from 'react'
import { AdminArbitrationView } from '@/components/admin/AdminArbitrationView'
import { ArbitrationDetailDialogView, type ArbitrationStepError } from '@/components/admin/ArbitrationDetailDialogView'
import { useStateFromProp } from '@/hooks/useStateFromProp'
import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'
import { openArbitrationChat, setArbitrationStatus, type ArbitrationChatData, type ChatSide, type OpenArbitrationChatResult } from '@/modules/admin/actions/arbitration'

export interface ArbitrationRow {
  id: string
  chatId: string
  status: ArbitrationStatusValue
  listingTitle: string
  visitorName: string | null
  ownerName: string | null
  startedBy: ChatSide | null
  createdAt: string
}

/** the open dialog: its chat, what was read of it and what was typed in it */
interface OpenChat {
  chatId: string
  data: ArbitrationChatData | null
  failed: boolean
  loadingEarlier: boolean
  decision: string
  saving: boolean
  error: ArbitrationStepError | null
}

const openChat = (chatId: string, data: ArbitrationChatData | null = null): OpenChat => ({ chatId, data, failed: false, loadingEarlier: false, decision: '', saving: false, error: null })

/** a call that never answered is a failed read, like a refusal */
function read(input: Parameters<typeof openArbitrationChat>[0]): Promise<OpenArbitrationChatResult> {
  return openArbitrationChat(input).catch(() => ({ error: 'failed' as const }))
}

function dataOf(answer: { ok: true } & ArbitrationChatData): ArbitrationChatData {
  return { chat: answer.chat, tickets: answer.tickets, messages: answer.messages, hasEarlier: answer.hasEarlier }
}

/**
 * Container of `/admin/arbitration` (Task 1238): the loaded arbitrations, the active tab, the chat ID field and the open chat; it renders `AdminArbitrationView` and, when a chat is
 * open, `ArbitrationDetailDialogView`. Every read and step goes through the two staff actions, which check the person themselves.
 */
export function AdminArbitrationManager({ rows: initial, now }: { rows: ArbitrationRow[]; locale: string; now?: string }) {
  const [rows, setRows] = useStateFromProp<ArbitrationRow[]>(initial)
  const [filter, setFilter] = useState<ArbitrationStatusValue>('open')
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [dialog, setDialog] = useState<OpenChat | null>(null)
  /** raised on every opening and closing, so a late answer of a closed or replaced dialog is dropped */
  const generation = useRef(0)

  const filtered = useMemo(() => rows.filter((row) => row.status === filter), [rows, filter])
  const counts = useMemo(() => {
    const result: Record<ArbitrationStatusValue, number> = { open: 0, in_review: 0, done: 0 }
    for (const row of rows) result[row.status] += 1
    return result
  }, [rows])

  /** changes the dialog only while it is the one the request was made from */
  function change(from: number, next: (previous: OpenChat) => OpenChat) {
    if (from === generation.current) setDialog((previous) => (previous ? next(previous) : previous))
  }

  async function load(chatId: string) {
    const from = ++generation.current
    setDialog(openChat(chatId))
    const answer = await read({ chatId })
    change(from, (previous) => ('ok' in answer ? { ...previous, data: dataOf(answer) } : { ...previous, failed: true }))
  }

  async function find() {
    const chatId = search.trim()
    if (chatId === '' || searching) return
    setSearching(true)
    setNotFound(false)
    const from = ++generation.current
    const answer = await read({ chatId })
    setSearching(false)
    if (from !== generation.current) return
    if ('ok' in answer) setDialog(openChat(chatId, dataOf(answer)))
    else if (answer.error === 'not_found' || answer.error === 'validation') setNotFound(true)
    else setDialog({ ...openChat(chatId), failed: true })
  }

  async function loadEarlier() {
    const data = dialog?.data
    const oldest = data?.messages[0]
    if (!dialog || !oldest || dialog.loadingEarlier) return
    const from = generation.current
    change(from, (previous) => ({ ...previous, loadingEarlier: true, failed: false }))
    const answer = await read({ chatId: dialog.chatId, before: { id: oldest.id, createdAt: oldest.createdAt } })
    change(from, (previous) => {
      if (!('ok' in answer) || !previous.data) return { ...previous, loadingEarlier: false, failed: true }
      return { ...previous, loadingEarlier: false, data: { ...previous.data, messages: [...answer.messages, ...previous.data.messages], hasEarlier: answer.hasEarlier } }
    })
  }

  async function step(arbitrationId: string, status: 'in_review' | 'done') {
    if (!dialog || dialog.saving) return
    const from = generation.current
    const decision = dialog.decision.trim()
    change(from, (previous) => ({ ...previous, saving: true, error: null }))
    const answer = await setArbitrationStatus(status === 'done' ? { arbitrationId, status, decision } : { arbitrationId, status }).catch(() => ({ error: 'failed' as const }))
    if ('error' in answer) {
      change(from, (previous) => ({ ...previous, saving: false, error: answer.error === 'forbidden' ? 'failed' : answer.error }))
      return
    }
    setRows((previous) => previous.map((row) => (row.id === arbitrationId ? { ...row, status } : row)))
    change(from, (previous) => ({
      ...previous,
      saving: false,
      decision: '',
      data: previous.data && { ...previous.data, tickets: previous.data.tickets.map((ticket) => (ticket.id === arbitrationId ? { ...ticket, status, decision: status === 'done' ? decision : ticket.decision } : ticket)) },
    }))
  }

  function close() {
    generation.current += 1
    setDialog(null)
  }

  return (
    <>
      <AdminArbitrationView
        rows={filtered}
        filter={filter}
        counts={counts}
        onFilterChange={setFilter}
        onSelect={(row) => load(row.chatId)}
        searchValue={search}
        onSearchChange={(value) => { setSearch(value); setNotFound(false) }}
        onSearch={find}
        searching={searching}
        notFound={notFound}
        now={now}
      />
      {dialog && (
        <ArbitrationDetailDialogView
          data={dialog.data}
          failed={dialog.failed}
          onRetry={() => load(dialog.chatId)}
          onLoadEarlier={loadEarlier}
          loadingEarlier={dialog.loadingEarlier}
          decision={dialog.decision}
          onDecisionChange={(decision) => setDialog((previous) => (previous ? { ...previous, decision } : previous))}
          onTake={(arbitrationId) => step(arbitrationId, 'in_review')}
          onFinish={(arbitrationId) => step(arbitrationId, 'done')}
          saving={dialog.saving}
          error={dialog.error}
          onClose={close}
          now={now}
        />
      )}
    </>
  )
}
