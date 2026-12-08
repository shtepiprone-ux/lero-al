import { notFound } from 'next/navigation'

// Task 1109 (O1109-1): an address under a language that no other route matches, of any depth, reaches the site's not-found page inside the site layout.
export default function UnknownSitePage() {
  notFound()
}
