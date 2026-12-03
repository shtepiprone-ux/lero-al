// The uptime check's route (Task 1101): a constant answer, no database, session or request read, never cached.
export async function GET() {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } })
}
