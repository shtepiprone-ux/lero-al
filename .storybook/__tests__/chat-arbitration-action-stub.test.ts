// @vitest-environment node
// Task 1238: the chat thread starts an arbitration through the server action `startArbitration`, which reaches server-only modules, so a Story of `ChatThread` or `ChatDrawer`
// resolves it to a stub that answers without a network or a database, as it does for the send action.
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../main'
import { startArbitration } from '../stubs/chat-arbitration-action'

describe('Storybook chat arbitration action stub', () => {
  it('is what Storybook resolves the action to, before the generic @ alias', async () => {
    const resolved = await config.viteFinal?.({ resolve: { alias: {} } } as never, { configType: 'PRODUCTION' } as never)
    const alias = (resolved as { resolve: { alias: Record<string, string> } }).resolve.alias
    const keys = Object.keys(alias)
    const key = '@/modules/chats/actions/startArbitration'
    expect(path.normalize(alias[key] ?? '')).toBe(path.normalize(path.resolve(__dirname, '../stubs/chat-arbitration-action.ts')))
    expect(keys.indexOf(key)).toBeLessThan(keys.indexOf('@'))
  })

  it('answers that nothing was saved, so no Story shows an arbitration as started', async () => {
    await expect(startArbitration()).resolves.toEqual({ error: 'save_failed' })
  })
})
