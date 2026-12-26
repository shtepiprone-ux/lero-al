'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireViewer } from '@/lib/auth/requireViewer'
import { isListedCompanyStatus, isPendingCompanyStatus } from '@/modules/companies/lib/companyStatus'

// Task 994. Each action here is a public POST endpoint, so each one checks who calls it inside the function (the page's hidden button is no boundary), takes the role from
// `requireViewer` (S7), builds the row it writes from constants and named fields, and writes through the service role, because a session cannot write `role`, `user_type` or
// `company_id` (the guard and the column grants). A client value is only a selector: `companyId` is looked up and its status checked on the server.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type AgentActionError = 'unauthenticated' | 'lookup_failed' | 'forbidden' | 'already_agent' | 'invalid_company' | 'save_failed'

function viewerError(reason: 'unauthenticated' | 'lookup_failed'): { error: AgentActionError } {
  return { error: reason }
}

/** the id a caller named, or `null` when it is not an id of the form the database stores */
function companyIdOf(value: unknown): string | null {
  return typeof value === 'string' && UUID_RE.test(value) ? value : null
}

/** an Active or Verified company is listed for everyone; a Pending one only for the agent who added it */
async function companyIsLinkable(companyId: string, viewerId: string, ownPendingAllowed: boolean): Promise<boolean> {
  const { data, error } = await createAdminClient().from('companies').select('id, status, created_by').eq('id', companyId).maybeSingle()
  if (error || !data) return false
  if (isListedCompanyStatus(data.status)) return true
  return ownPendingAllowed && isPendingCompanyStatus(data.status) && data.created_by === viewerId
}

/**
 * A private person becomes an agent, once and for good (owner, 2026-11-19: "the upgrade is one way"; O994-2: the agent functions open at once). The role and the type change
 * together in one update that filters on `role = user` and `user_type = private`, so a second call, a second tab or a concurrent call changes nothing and answers `already_agent`.
 * The company is optional and is a listed one (Active or Verified); a Pending company does not exist for a person who is not yet an agent.
 */
export async function upgradeToAgent(input: { companyId?: string | null }): Promise<{ error?: AgentActionError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return viewerError(viewer.reason)
  if (viewer.role === 'agent') return { error: 'already_agent' }
  if (viewer.role !== 'user') return { error: 'forbidden' }

  const db = createAdminClient()
  const { data: person, error: personError } = await db.from('users').select('user_type').eq('id', viewer.userId).maybeSingle()
  if (personError) return { error: 'lookup_failed' }
  if (!person || person.user_type !== 'private') return { error: 'forbidden' }

  const requested: unknown = input?.companyId
  let companyId: string | null = null
  if (requested !== undefined && requested !== null) {
    companyId = companyIdOf(requested)
    if (!companyId || !(await companyIsLinkable(companyId, viewer.userId, false))) return { error: 'invalid_company' }
  }

  const { data: changed, error } = await db
    .from('users')
    .update({ role: 'agent', user_type: 'agent', company_id: companyId })
    .eq('id', viewer.userId)
    .eq('role', 'user')
    .eq('user_type', 'private')
    .select('id')
  if (error) {
    console.error('upgradeToAgent failed', { code: error.code, userId: viewer.userId })
    return { error: 'save_failed' }
  }
  if (!changed || changed.length === 0) return { error: 'already_agent' }

  // the trace of the change (T7): a PostgREST error is returned, never thrown, so it is read here and logged, and the upgrade stands
  const { error: logError } = await db.from('user_change_log').insert([
    { user_id: viewer.userId, changed_by: viewer.userId, field_name: 'role', old_value: 'user', new_value: 'agent' },
    { user_id: viewer.userId, changed_by: viewer.userId, field_name: 'user_type', old_value: 'private', new_value: 'agent' },
  ])
  if (logError) console.error('upgradeToAgent: user_change_log insert failed', { code: logError.code, userId: viewer.userId })

  revalidatePath('/cabinet')
  return {}
}

/** An agent links to a company of the list, or to a Pending company the agent added, or clears the link with `null`. Nobody else has a company. */
export async function setCabinetCompany(input: { companyId: string | null }): Promise<{ error?: AgentActionError }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return viewerError(viewer.reason)
  if (viewer.role !== 'agent') return { error: 'forbidden' }

  const requested: unknown = input?.companyId
  let companyId: string | null = null
  if (requested !== null) {
    companyId = companyIdOf(requested)
    if (!companyId || !(await companyIsLinkable(companyId, viewer.userId, true))) return { error: 'invalid_company' }
  }

  const { data: changed, error } = await createAdminClient()
    .from('users')
    .update({ company_id: companyId })
    .eq('id', viewer.userId)
    .eq('role', 'agent')
    .select('id')
  if (error) {
    console.error('setCabinetCompany failed', { code: error.code, userId: viewer.userId })
    return { error: 'save_failed' }
  }
  if (!changed || changed.length === 0) return { error: 'forbidden' }

  revalidatePath('/cabinet')
  return {}
}
