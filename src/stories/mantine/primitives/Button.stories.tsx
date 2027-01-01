import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Button, Group, Stack, Text, useMantineTheme } from '@mantine/core'
import { ArrowRight, LogOut, Save } from 'lucide-react'
import { BADGE_TONES } from '@/design-system/mantine/badgeTones'
import { storyT } from '../../_storyI18n'
import { MantineStoryShell } from '../_MantineStoryShell'

const meta: Meta = {
  title: 'Mantine/Primitives/Button',
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
  },
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    const t = (key: string) => storyT(locale, `storybook.mantine.${key}`)
    const theme = useMantineTheme()
    // Buttons of this page are at most 20em wide from 640px (owner, 2026-12-29: at most 320px); below it they take the whole line
    const fullWidthMax = { base: '100%', sm: theme.breakpoints.xs }

    return (
      <MantineStoryShell>
        <Stack gap="xl">

          {/* ── Variants ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              variants — filled · default · subtle · light(red) · transparent
            </Text>
            <Group>
              <Button variant="filled" color="brand" w={{ base: '100%', sm: 'auto' }}>
                {t('button_variant_filled')}
              </Button>
              <Button variant="default" w={{ base: '100%', sm: 'auto' }}>
                {t('button_variant_default')}
              </Button>
              <Button variant="subtle" w={{ base: '100%', sm: 'auto' }}>
                {t('button_variant_subtle')}
              </Button>
              <Button variant="light" color={BADGE_TONES.danger} w={{ base: '100%', sm: 'auto' }}>
                {t('button_variant_light_red')}
              </Button>
              <Button variant="transparent" w={{ base: '100%', sm: 'auto' }}>
                {t('button_variant_transparent')}
              </Button>
            </Group>
          </Stack>

          {/* ── Sizes: xs and sm only (NOT md — density rule) ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              sizes — xs · sm (no md per density rule)
            </Text>
            <Group>
              <Button size="xs" w={{ base: '100%', sm: 'auto' }}>
                {t('button_xs')}
              </Button>
              <Button size="sm" w={{ base: '100%', sm: 'auto' }}>
                {t('button_sm')}
              </Button>
            </Group>
          </Stack>

          {/* ── With leading icon (leftSection, lucide-react) ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              with leading icon (leftSection)
            </Text>
            <Group>
              <Button
                variant="filled"
                color="brand"
                leftSection={<Save size={theme.other.iconSize.standard} aria-hidden />}
                w={{ base: '100%', sm: 'auto' }}
              >
                {t('button_save_changes')}
              </Button>
            </Group>
          </Stack>

          {/* ── Full-width <640 (P0 mobile gate) ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              full-width — fills the container (fullWidth prop), at most 20em wide from 640px
            </Text>
            <Button variant="filled" color="brand" fullWidth maw={fullWidthMax}>
              {t('button_add_listing')}
            </Button>
          </Stack>

          {/* ── Disabled (negative flow) ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              disabled — dimmed, no pointer, no hover
            </Text>
            <Group>
              <Button variant="filled" color="brand" disabled w={{ base: '100%', sm: 'auto' }}>
                {t('button_save_changes')}
              </Button>
              <Button variant="default" disabled w={{ base: '100%', sm: 'auto' }}>
                {t('button_cancel')}
              </Button>
            </Group>
          </Stack>

          {/* ── Loading (negative flow) ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              loading — Mantine loader shown, height unchanged (44px)
            </Text>
            <Group>
              <Button variant="filled" color="brand" loading w={{ base: '100%', sm: 'auto' }}>
                {t('button_saving')}
              </Button>
            </Group>
          </Stack>

          {/* ── Long label wrap (negative flow — theme default, no local override) ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              long label — wraps to ≥2 lines at 320 via theme default; no clip; ≥44px (Task 502 fix)
            </Text>
            <Button
              variant="filled"
              color="brand"
              fullWidth
              maw={fullWidthMax}
            >
              {t('button_long_label')}
            </Button>
          </Stack>

          {/* ── Link / tertiary (§6a-link) — no-icon, with-icon, destructive ── */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              link / tertiary (§6a-link) — transparent, no border, no hover fill
            </Text>
            <Group>
              <Button variant="transparent" w={{ base: '100%', sm: 'auto' }}>
                {t('button_link_no_icon')}
              </Button>
              <Button
                variant="transparent"
                leftSection={<ArrowRight size={16} aria-hidden />}
                w={{ base: '100%', sm: 'auto' }}
              >
                {t('button_link_with_icon')}
              </Button>
              <Button
                variant="transparent"
                color="red"
                leftSection={<LogOut size={16} aria-hidden />}
                w={{ base: '100%', sm: 'auto' }}
              >
                {t('button_link_destructive')}
              </Button>
            </Group>
          </Stack>

        </Stack>
      </MantineStoryShell>
    )
  },
}
