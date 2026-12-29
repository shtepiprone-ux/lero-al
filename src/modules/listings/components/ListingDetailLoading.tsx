'use client'

import { Avatar, Box, Button, Divider, Flex, Grid, Group, Paper, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core'
import { ListingsPageFrame } from './ListingsPageFrame'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import { theme } from '@/design-system/mantine/theme'
import { TITLE_FZ } from '@/design-system/mantine/typography'
import {
  LISTING_AMENITY_COLS,
  LISTING_DETAIL_GRID,
  LISTING_FEATURE_COLS,
  LISTING_GALLERY_FRAME_HEIGHT,
  listingDetailColumns,
} from '@/design-system/mantine/patterns/listingDetailGeometry'

// The frame clips its blocks to the rounded corners (Mantine has no overflow prop), as `MantineListingGalleryPattern` does with its photo frame.
const galleryClipStyle = { overflow: 'hidden' } as const

const FEATURE_PLACES = [0, 1, 2, 3, 4, 5]
const AMENITY_PLACES = [0, 1, 2, 3, 4, 5]
const CONTACT_BUTTON_PLACES = [0, 1, 2]
const DESCRIPTION_LINE_WIDTHS = ['100%', '100%', '90%', '60%']

/**
 * Task 1004 — the loading shell of the listing page (`/listings/[slug]`, the guest tree and `[slug]/edit` through the route's
 * `loading.tsx`). It is the page's own layout with the text taken out: the same frame (`ListingsPageFrame`), the same columns
 * and gallery height (`listingDetailGeometry.ts`, read by the detail pattern too), the same cards. No prop, no data, no text:
 * every line is a `Skeleton` around the element it stands for with a non-breaking space in it, so its height is the element's
 * own (https://mantine.dev/core/skeleton/). The body is hidden from assistive technology and holds nothing focusable.
 */
export function ListingDetailLoading() {
  const columns = listingDetailColumns('lg')
  return (
    <Box pb="2xl">
      <ListingsPageFrame loading>
        <Stack gap="md" aria-hidden="true">
          <Box>
            {/* No `Button` inside: the border of the `Skeleton` is then within this height, which is the back button's own (`theme.other.touchTarget`). */}
            <Skeleton w="30%" h={theme.other!.touchTarget} />
          </Box>

          <Grid {...LISTING_DETAIL_GRID}>
            <Grid.Col span={columns.left.span} pr={columns.left.pr} mb={columns.left.mb}>
              <Stack gap="lg">
                <Box h={LISTING_GALLERY_FRAME_HEIGHT} bdrs="2xl" style={galleryClipStyle}>
                  <Flex gap="xs" h="100%">
                    <Box flex={1}>
                      <Skeleton h="100%" radius={0} />
                    </Box>
                    <Box flex={1} visibleFrom="md">
                      <SimpleGrid cols={2} spacing="xs" h="100%">
                        <Skeleton h="100%" radius={0} />
                        <Skeleton h="100%" radius={0} />
                        <Skeleton h="100%" radius={0} />
                        <Skeleton h="100%" radius={0} />
                      </SimpleGrid>
                    </Box>
                  </Flex>
                </Box>

                <Stack gap="sm">
                  <Group gap="xs" wrap="nowrap">
                    <Skeleton w="12%">
                      <MantineBadge variant="tone" tone="neutral">&nbsp;</MantineBadge>
                    </Skeleton>
                    <Skeleton w="18%">
                      <MantineBadge variant="tone" tone="neutral">&nbsp;</MantineBadge>
                    </Skeleton>
                  </Group>
                  <Skeleton w="75%">
                    <Text fz={TITLE_FZ.h2} lh="h2">&nbsp;</Text>
                  </Skeleton>
                  <Skeleton w="35%">
                    <Text size="xl">&nbsp;</Text>
                  </Skeleton>
                  <Group gap="md" wrap="nowrap">
                    <Skeleton w="22%">
                      <Text size="sm">&nbsp;</Text>
                    </Skeleton>
                    <Skeleton w="16%">
                      <Text size="sm">&nbsp;</Text>
                    </Skeleton>
                    <Skeleton w="16%">
                      <Text size="sm">&nbsp;</Text>
                    </Skeleton>
                  </Group>
                </Stack>

                <Paper withBorder radius="lg" p="lg">
                  <SimpleGrid cols={LISTING_FEATURE_COLS} spacing="md">
                    {FEATURE_PLACES.map((place) => (
                      <Stack key={place} gap="micro">
                        <Skeleton w="60%">
                          <Text size="xs">&nbsp;</Text>
                        </Skeleton>
                        <Skeleton w="40%">
                          <Text size="sm">&nbsp;</Text>
                        </Skeleton>
                      </Stack>
                    ))}
                  </SimpleGrid>
                </Paper>

                <Paper withBorder radius="lg" p="lg">
                  <Stack gap="sm">
                    <Skeleton w="40%">
                      <Text fz={TITLE_FZ.h4} lh="h4">&nbsp;</Text>
                    </Skeleton>
                    {DESCRIPTION_LINE_WIDTHS.map((width, index) => (
                      <Skeleton key={index} w={width}>
                        <Text>&nbsp;</Text>
                      </Skeleton>
                    ))}
                  </Stack>
                </Paper>

                <Paper withBorder radius="lg" p="lg">
                  <Stack gap="md">
                    <Skeleton w="40%">
                      <Text fz={TITLE_FZ.h4} lh="h4">&nbsp;</Text>
                    </Skeleton>
                    <Divider />
                    <SimpleGrid cols={LISTING_AMENITY_COLS} spacing="sm">
                      {AMENITY_PLACES.map((place) => (
                        <Stack key={place} gap="micro">
                          <Skeleton w="60%">
                            <Text size="xs">&nbsp;</Text>
                          </Skeleton>
                          <Skeleton w="40%">
                            <Text size="sm">&nbsp;</Text>
                          </Skeleton>
                        </Stack>
                      ))}
                    </SimpleGrid>
                  </Stack>
                </Paper>
              </Stack>
            </Grid.Col>

            <Grid.Col span={columns.right.span} visibleFrom="lg">
              {/* No `radius`: the theme's corner, as `MantineListingContactPattern` has it. */}
              <Paper withBorder p="lg">
                <Stack gap="md">
                  <Group gap="sm" wrap="nowrap">
                    <Skeleton w="fit-content">
                      <Avatar size="lg" radius="xl" />
                    </Skeleton>
                    <Stack gap="micro" flex={1}>
                      <Skeleton w="60%">
                        <Text size="sm">&nbsp;</Text>
                      </Skeleton>
                      <Skeleton w="40%">
                        <Text size="xs">&nbsp;</Text>
                      </Skeleton>
                    </Stack>
                  </Group>
                  <Divider />
                  <Skeleton w="50%">
                    <Text size="xl">&nbsp;</Text>
                  </Skeleton>
                  <Divider />
                  {CONTACT_BUTTON_PLACES.map((place) => (
                    <Skeleton key={place}>
                      <Button component="span" variant="default" fullWidth>&nbsp;</Button>
                    </Skeleton>
                  ))}
                </Stack>
              </Paper>
            </Grid.Col>
          </Grid>
        </Stack>
      </ListingsPageFrame>
    </Box>
  )
}
