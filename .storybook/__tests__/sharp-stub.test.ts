// @vitest-environment node
// `sharp` runs only in Node. A Story whose component imports a server action reaches it through `src/lib/media/listingPhoto.ts` -> `src/lib/uploads/photoLocation.ts`
// (Task 1245), and the browser then stops at `createRequire is not a function`. Storybook resolves `sharp` to a stub that loads without Node and throws when called.
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../main'
import sharp from '../stubs/sharp'

describe('Storybook sharp stub', () => {
  it('is what Storybook resolves sharp to, before the generic @ alias', async () => {
    const resolved = await config.viteFinal?.({ resolve: { alias: {} } } as never, { configType: 'PRODUCTION' } as never)
    const alias = (resolved as { resolve: { alias: Record<string, string> } }).resolve.alias
    expect(path.normalize(alias.sharp ?? '')).toBe(path.normalize(path.resolve(__dirname, '../stubs/sharp.ts')))
  })

  it('throws when a Story calls it, so no Story passes on a picture that was never read', () => {
    expect(() => sharp()).toThrow('sharp is unavailable in Storybook')
  })
})
