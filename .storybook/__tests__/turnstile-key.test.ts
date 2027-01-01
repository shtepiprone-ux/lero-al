// Task 1280: a Storybook that gets a real Turnstile site key from the developer's environment never receives a token in the
// automated browser of the Story check, so the plays that wait for it fail on one machine and pass on GitHub.
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('Storybook is built without a Turnstile site key, as on GitHub', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('empties the key the environment gives, before Next reads the env files (a set variable is not overwritten)', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'decoy-site-key')
    vi.resetModules()
    await import('../main')
    expect(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe('')
  })
})
