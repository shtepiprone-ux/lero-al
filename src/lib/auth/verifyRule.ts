import type { UserRole } from '@/types/database'

/**
 * Whether the "Verified" control is SHOWN to a staff viewer on one account (Task 998). It mirrors the server's rule for `toggleUserVerified` (`checkStaff` with the
 * `users.verify` key, then `checkActorRank`): the key is needed, and an administrator's account is acted on only by an administrator. The server still enforces both
 * on every call; this only keeps the control away from the rows where the server always refuses. Plain data in, plain boolean out, so a client component can import it.
 */
export function staffMayVerify({ hasVerifyKey, viewerRole, targetRole }: { hasVerifyKey: boolean; viewerRole: UserRole | null; targetRole: UserRole | null }): boolean {
  return hasVerifyKey && (targetRole !== 'admin' || viewerRole === 'admin')
}
