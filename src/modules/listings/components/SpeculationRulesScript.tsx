'use client'

import { useEffect, useSyncExternalStore } from 'react'

const subscribeNever = () => () => {}
const readTrue = () => true
const readFalse = () => false

/**
 * The Speculation Rules script of a server component, for a page load and for a click inside the site. React never runs a `<script>` it creates on the client and logs an error for
 * it, so React renders the element only on the server and while hydrating; from then on the rules are a script added through the DOM and removed when the page is left.
 * `json` is already escaped for a script element (`jsonForScript`).
 */
export function SpeculationRulesScript({ json }: { json: string }) {
  const inServerHtml = useSyncExternalStore(subscribeNever, readFalse, readTrue)

  useEffect(() => {
    const script = document.createElement('script')
    script.type = 'speculationrules'
    script.textContent = json
    document.body.append(script)
    return () => script.remove()
  }, [json])

  if (!inServerHtml) return null
  return <script type="speculationrules">{json}</script>
}
