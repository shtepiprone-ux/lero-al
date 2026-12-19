// Is this file a route that draws a link's preview image? (Task 1225.)
//
// `src/app/**/og.png/route.tsx` and `og.jpg/route.tsx` are Route Handlers whose elements `next/og` draws into a 1200x630
// image (flexbox and a subset of CSS, no Mantine component). They are not rendered in a page, so the mobile-adaptation
// check does not read them as page UI and the surface census does not read them as an unmigrated component. The test is
// a string comparison, not a regular expression, so no input can make it slow.

/** True when `path` (repository-relative, forward slashes) is such a route. Anything that is not a string is not. */
export function isOgImageRoute(path) {
  return (
    typeof path === 'string' &&
    path.startsWith('src/app/') &&
    (path.endsWith('/og.png/route.tsx') || path.endsWith('/og.jpg/route.tsx'))
  );
}
