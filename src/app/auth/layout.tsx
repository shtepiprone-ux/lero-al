import { getTranslations } from 'next-intl/server'
import { RootDocument } from '../RootDocument'

export { viewport } from '../RootDocument'

// Task 1200 Revision 2 (R2-1): the root layout of the `/auth/*` pages (`/auth/google/callback` renders a page; `/auth/callback` and `/auth/confirm` are route handlers). They are
// outside the language segment and outside the proxy's matcher (`src/proxy.ts`, `auth` is excluded), so no language header ever reached them: `main`'s root layout gave
// `lang="sq"` here, as this does. Next.js: every page needs a root layout above it, and it "must define `<html>` and `<body>`" (`layout.md`).
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Task 1269: the word of the pop-up messages' close button, in the language of this document; naming the language, it reads no request header
  const tc = await getTranslations({ locale: 'sq', namespace: 'common' })
  return <RootDocument lang="sq" closeLabel={tc('close')}>{children}</RootDocument>
}
