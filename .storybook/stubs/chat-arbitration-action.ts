// Storybook/Vite resolution stub for the server action `@/modules/chats/actions/startArbitration`.
//
// The real action reads the session cookie and writes to the database. This stub opens no connection: it answers as an action that saved nothing. It never reaches the Next.js build
// (`next build` does not read `.storybook/`).
export async function startArbitration(): Promise<{ error: 'save_failed' }> {
  return { error: 'save_failed' }
}
