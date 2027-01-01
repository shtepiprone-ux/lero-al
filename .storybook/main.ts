// This file has been automatically migrated to valid ESM format by Storybook.
import { fileURLToPath } from "node:url";
import type { StorybookConfig } from '@storybook/nextjs-vite';
import path, { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Task 1280 — no Turnstile site key in Storybook, as on GitHub, whose build has none: with the real key of a developer's
// env file the widget gives the automated browser of the Story check no token (Cloudflare: "Automated testing suites (like
// Selenium, Cypress, or Playwright) are detected as bots by Turnstile"), and the plays that wait for the button fail on
// that machine alone. Next does not overwrite a variable already set ("stopping once the variable is found"). The
// application and its server-side check are not touched: Storybook answers these actions with stubs.
process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '';

const config: StorybookConfig = {
  // Story locations: colocated *.stories.tsx + src/stories/
  stories: [
    '../src/**/*.stories.@(ts|tsx)',
    '../src/stories/**/*.stories.@(ts|tsx)',
  ],

  addons: ['@storybook/addon-docs'],

  // Uses @storybook/nextjs-vite (stable, Vite-based).
  // Migrated from @storybook/experimental-nextjs-vite (SB8) as part of Task 394 SB10 upgrade.
  framework: {
    name: '@storybook/nextjs-vite',
    options: {},
  },

  // Resolve @/* path alias (mirrors tsconfig.json paths)
  viteFinal: async (config) => {
    config.resolve = config.resolve ?? {};
    config.resolve.alias = {
      ...(config.resolve.alias as Record<string, string>),
      // Task 939 — the browser Supabase client needs env a Storybook build lacks; the inert stub keeps Stories that call it from ending on the error screen. Before '@': first match wins.
      '@/lib/supabase/client': path.resolve(__dirname, './stubs/supabase-client.ts'),
      // Task 957 Revision 2 (R2-5) — the photo widget would load Cloudinary's script and build a frame that takes the focus from an open picker; no Story opens it. The inert stub renders its children only.
      'next-cloudinary': path.resolve(__dirname, './stubs/next-cloudinary.ts'),
      // Task 991 — the real `'use server'` modules of the auth actions now reach the service-role client and the mail helper (no browser build); the `LoginBlocked` and `RegisterSuccess` Stories need the
      // sheet's calls to ANSWER, so these two exact specifiers resolve to stubs that answer without a network or a database. Before '@': first match wins.
      '@/modules/auth/actions/captcha': path.resolve(__dirname, './stubs/auth-captcha-actions.ts'),
      '@/modules/auth/actions/explainRefusedSignIn': path.resolve(__dirname, './stubs/auth-explain-refused-sign-in.ts'),
      // Task 1236 — the chat thread's send action reaches Node's network code (the link preview), which stops a browser; the Stories of `ChatThread` and `ChatDrawer` get an answer instead. Before '@'.
      '@/modules/chats/actions/sendChatMessage': path.resolve(__dirname, './stubs/chat-send-action.ts'),
      // Task 1238 — the same for the action that starts an arbitration. Before '@'.
      '@/modules/chats/actions/startArbitration': path.resolve(__dirname, './stubs/chat-arbitration-action.ts'),
      '@': path.resolve(__dirname, '../src'),
      // Task 757 (§15.1a) — narrow resolution stubs so the real production AuthSheet.tsx
      // (which statically imports 'use server' action modules) can be bundled by Vite at
      // all. Next.js's own build splits 'use server' files into RSC-only references so their
      // bodies never reach the browser; Vite has no equivalent split. Both stubbed calls
      // (`headers()`, `createHash()`) only ever execute inside a server-action body, never at
      // module init or render time, so no Story can actually invoke them — see
      // .storybook/stubs/*.ts for the full rationale. Exact-specifier aliases only; nothing
      // else resolving 'next/headers' or 'crypto' anywhere else in the module graph is
      // affected beyond these two literal import specifiers.
      'next/headers': path.resolve(__dirname, './stubs/next-headers.ts'),
      'crypto': path.resolve(__dirname, './stubs/crypto.ts'),
      // The photo check of Task 1245 brought `sharp` into the graph of every Story whose component imports a server action; its native loader stops a browser (stubs/sharp.ts).
      'sharp': path.resolve(__dirname, './stubs/sharp.ts'),
    };
    return config;
  },

  // Static dir for public assets
  staticDirs: ['../public'],

  typescript: {
    check: false,
  }
};

export default config;
