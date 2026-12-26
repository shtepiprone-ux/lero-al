// @vitest-environment node
// The chat thread sends through the server action `sendChatMessage`, whose link preview reaches Node's network code, so a Story of `ChatThread` or `ChatDrawer` (Task 1236) stopped at
// `Module "node:net" has been externalized`. Storybook resolves the action to a stub that answers without a network or a database, as it does for the auth actions.
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../main'
import { sendChatMessage } from '../stubs/chat-send-action'

describe('Storybook chat send action stub', () => {
  it('is what Storybook resolves the action to, before the generic @ alias', async () => {
    const resolved = await config.viteFinal?.({ resolve: { alias: {} } } as never, { configType: 'PRODUCTION' } as never)
    const alias = (resolved as { resolve: { alias: Record<string, string> } }).resolve.alias
    const keys = Object.keys(alias)
    const key = '@/modules/chats/actions/sendChatMessage'
    expect(path.normalize(alias[key] ?? '')).toBe(path.normalize(path.resolve(__dirname, '../stubs/chat-send-action.ts')))
    expect(keys.indexOf(key)).toBeLessThan(keys.indexOf('@'))
  })

  it('answers that nothing was sent, so no Story shows a message as delivered', async () => {
    await expect(sendChatMessage()).resolves.toEqual({ error: 'save_failed' })
  })
})
