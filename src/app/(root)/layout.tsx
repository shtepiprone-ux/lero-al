// Task 1200: `src/app/layout.tsx` is gone: the root layout of every page is `src/app/[locale]/layout.tsx`, whose `<html lang>` is the language of the address. The one page
// outside the language segment, `/` (it only redirects to the default language), needs a root layout of its own (`route-groups.md`: "make sure your home route (/) is
// defined within one of the route groups").
export default function RootRedirectLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sq">
      <body>{children}</body>
    </html>
  )
}
