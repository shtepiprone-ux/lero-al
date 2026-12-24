// Storybook/Vite resolution stub for the server action `@/modules/chats/actions/sendChatMessage`.
//
// The real action stores the card of a web address in the message, which reaches Node's network code (`src/lib/security/publicFetch.ts`), and a browser stops there. This stub opens no
// connection: it answers as an action that saved nothing. It never reaches the Next.js build (`next build` does not read `.storybook/`).
export async function sendChatMessage(): Promise<{ error: 'save_failed' }> {
  return { error: 'save_failed' }
}
