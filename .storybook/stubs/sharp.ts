// Storybook/Vite resolution stub for `sharp`, the image library of the server.
//
// See next-headers.ts in this same directory for the full rationale. `sharp` is called only inside server code (`src/lib/uploads/photoLocation.ts`, the chat files),
// never at module init or render time, but its package loads a native addon with `createRequire`, which a browser does not have. It never reaches the Next.js build.
export default function sharp(): never {
  throw new Error('sharp is unavailable in Storybook — this stub should never execute (called only inside server code, never during render).')
}
