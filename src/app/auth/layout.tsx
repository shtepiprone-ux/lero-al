import { RootDocument } from '../RootDocument'

export { viewport } from '../RootDocument'

// Task 1200 Revision 2 (R2-1): the root layout of the `/auth/*` pages (`/auth/google/callback` renders a page; `/auth/callback` and `/auth/confirm` are route handlers). They are
// outside the language segment and outside the proxy's matcher (`src/proxy.ts`, `auth` is excluded), so no language header ever reached them: `main`'s root layout gave
// `lang="sq"` here, as this does. Next.js: every page needs a root layout above it, and it "must define `<html>` and `<body>`" (`layout.md`).
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <RootDocument lang="sq">{children}</RootDocument>
}
