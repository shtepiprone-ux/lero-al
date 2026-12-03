/**
 * Task 998 AC6: the rule that decides whether the "Verified" control is SHOWN mirrors the server's rule for `toggleUserVerified`
 * (`checkStaff` with `users.verify`, then `checkActorRank`): the key is needed, and an administrator's account is acted on only by an administrator.
 * The server still enforces both; this rule only keeps the control away from rows where the server always refuses.
 * The table below is written out by hand (every combination of key, viewer role and target role), not computed from the rule.
 */
import { describe, expect, it } from 'vitest'
import { staffMayVerify } from '../verifyRule'

type Row = { hasVerifyKey: boolean; viewerRole: 'admin' | 'moderator'; targetRole: 'admin' | 'moderator' | 'agent' | 'user'; shown: boolean }

const TABLE: Row[] = [
  // the administrator holds every key: the control is shown on every account
  { hasVerifyKey: true, viewerRole: 'admin', targetRole: 'admin', shown: true },
  { hasVerifyKey: true, viewerRole: 'admin', targetRole: 'moderator', shown: true },
  { hasVerifyKey: true, viewerRole: 'admin', targetRole: 'agent', shown: true },
  { hasVerifyKey: true, viewerRole: 'admin', targetRole: 'user', shown: true },
  // a moderator with the key: every account but an administrator's
  { hasVerifyKey: true, viewerRole: 'moderator', targetRole: 'admin', shown: false },
  { hasVerifyKey: true, viewerRole: 'moderator', targetRole: 'moderator', shown: true },
  { hasVerifyKey: true, viewerRole: 'moderator', targetRole: 'agent', shown: true },
  { hasVerifyKey: true, viewerRole: 'moderator', targetRole: 'user', shown: true },
  // no key: no control, whoever views whom
  { hasVerifyKey: false, viewerRole: 'admin', targetRole: 'admin', shown: false },
  { hasVerifyKey: false, viewerRole: 'admin', targetRole: 'moderator', shown: false },
  { hasVerifyKey: false, viewerRole: 'admin', targetRole: 'agent', shown: false },
  { hasVerifyKey: false, viewerRole: 'admin', targetRole: 'user', shown: false },
  { hasVerifyKey: false, viewerRole: 'moderator', targetRole: 'admin', shown: false },
  { hasVerifyKey: false, viewerRole: 'moderator', targetRole: 'moderator', shown: false },
  { hasVerifyKey: false, viewerRole: 'moderator', targetRole: 'agent', shown: false },
  { hasVerifyKey: false, viewerRole: 'moderator', targetRole: 'user', shown: false },
]

describe('staffMayVerify (Task 998 AC6)', () => {
  it('the table names every combination of key, viewer role and target role once', () => {
    expect(new Set(TABLE.map((r) => `${r.hasVerifyKey}/${r.viewerRole}/${r.targetRole}`)).size).toBe(2 * 2 * 4)
  })

  it.each(TABLE)('key $hasVerifyKey, $viewerRole viewing a $targetRole → shown: $shown', ({ shown, ...input }) => {
    expect(staffMayVerify(input)).toBe(shown)
  })
})
