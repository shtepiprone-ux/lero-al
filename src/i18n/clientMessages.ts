import type { AbstractIntlMessages } from 'next-intl'

/**
 * The text catalogue a layout gives `NextIntlClientProvider`, and so writes into the page and the browser's scripts (Task 1002). Server Components keep the whole catalogue
 * (`request.ts`); only what the browser code reads is sent (https://next-intl.dev/docs/environments/server-client-components, Option 3: "provide the relevant messages").
 * Both picks build a new object and never change their argument: `getMessages()` is shared by the request. The names are fixed, no key comes from input.
 * `src/i18n/__tests__/clientMessages.test.ts` walks the browser code of the public pages and requires each text it reads to be in the public pick.
 */

function isRecord(value: unknown): value is AbstractIntlMessages {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** a copy of `messages` without the namespace `omitted`, `replacement` taking the place of `admin` when it is given */
function without(messages: AbstractIntlMessages, omitted: readonly string[], admin?: AbstractIntlMessages): AbstractIntlMessages {
  const copy = Object.fromEntries(Object.entries(messages).filter(([name]) => !omitted.includes(name)))
  return admin === undefined ? copy : { ...copy, admin }
}

/** the two parts of `admin` the public browser code reads: `common.status_control` and the `avatar_*` keys of `users` */
function publicAdmin(admin: AbstractIntlMessages): AbstractIntlMessages {
  const picked: AbstractIntlMessages = {}
  if (isRecord(admin.common) && admin.common.status_control !== undefined) picked.common = { status_control: admin.common.status_control }
  if (isRecord(admin.users)) picked.users = Object.fromEntries(Object.entries(admin.users).filter(([key]) => key.startsWith('avatar_')))
  return picked
}

/** the catalogue of a public page: no `storybook`, and `admin` reduced to what the public browser code reads */
export function publicClientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  return without(messages, ['storybook', 'admin'], isRecord(messages.admin) ? publicAdmin(messages.admin) : undefined)
}

/** the catalogue of an admin page: everything but `storybook` (the admin's texts are all read by its browser code) */
export function adminClientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  return without(messages, ['storybook'])
}
