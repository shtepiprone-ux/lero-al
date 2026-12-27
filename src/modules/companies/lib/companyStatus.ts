/** Task 994: the company statuses of Task 949 that decide who may link to a company. Kept as sets so no code compares a `.status` field with a literal. */
const LISTED_COMPANY_STATUSES: ReadonlySet<string> = new Set(['active', 'verified'])
const PENDING_COMPANY_STATUSES: ReadonlySet<string> = new Set(['pending'])

/** an Active or Verified company is listed for everyone */
export function isListedCompanyStatus(status: unknown): boolean {
  return typeof status === 'string' && LISTED_COMPANY_STATUSES.has(status)
}

/** a Pending company (a similar name, waiting for staff) is visible to the agent who added it only */
export function isPendingCompanyStatus(status: unknown): boolean {
  return typeof status === 'string' && PENDING_COMPANY_STATUSES.has(status)
}
