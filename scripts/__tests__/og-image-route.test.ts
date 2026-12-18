// @vitest-environment node
/**
 * Task 1225 AC1: only a route that draws a link's preview image is an Open Graph image route.
 *
 * Run: npx vitest run scripts/__tests__/og-image-route.test.ts
 */
import { describe, expect, it } from 'vitest';
import { isOgImageRoute } from '../lib/og-image-route.mjs';

describe('isOgImageRoute', () => {
  it.each([
    'src/app/[locale]/(site)/listings/[slug]/og.png/route.tsx',
    'src/app/[locale]/(site)/listings/[slug]/og.jpg/route.tsx',
    'src/app/og.png/route.tsx',
  ])('is true for %s', (path) => {
    expect(isOgImageRoute(path)).toBe(true);
  });

  it.each([
    'src/app/[locale]/page.tsx',
    'src/app/x/og.png/page.tsx',
    'src/app/x/og.png/route.ts',
    'src/app/x/og.gif/route.tsx',
    'src/app/x/xog.png/route.tsx',
    'src/components/og.png/route.tsx',
    'scripts/og.png/route.tsx',
    'src\\app\\x\\og.png\\route.tsx',
  ])('is false for %s', (path) => {
    expect(isOgImageRoute(path)).toBe(false);
  });

  it('is false for an empty or missing input', () => {
    expect(isOgImageRoute('')).toBe(false);
    expect(isOgImageRoute(undefined)).toBe(false);
    expect(isOgImageRoute(null)).toBe(false);
  });
});
