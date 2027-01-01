import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Stack, Group, Text, Button, ActionIcon, useMantineTheme } from '@mantine/core'
import { MoreVertical, Globe, ChevronDown } from 'lucide-react'
import { BADGE_TONES } from '@/design-system/mantine/badgeTones'
import { storyT } from '../../_storyI18n'
// Direct file import (not the `patterns` barrel) — check:story-coverage resolves import specifiers
// to concrete file paths (Task 820 — same rationale as `Patterns/Mantine/FilterSection`'s header comment).
import { MantineDropdownMenu, type DropdownMenuItemDef } from '@/design-system/mantine/patterns/MantineDropdownMenu'
import { MantineStoryShell } from '../_MantineStoryShell'

const meta: Meta = {
  title: 'Mantine/Primitives/DropdownMenu',
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    const t = (key: string) => storyT(locale, `storybook.mantine.${key}`)

    const items: DropdownMenuItemDef[] = [
      { label: t('dm_item_view'), onClick: () => {} },
      { label: t('dm_item_edit'), onClick: () => {} },
      { label: t('dm_item_archive'), onClick: () => {} },
      { label: t('dm_item_delete'), onClick: () => {}, color: 'red.7', separator: true },
    ]

    return (
      <MantineStoryShell>
        <Stack gap="xl">

          {/* 1 — trigger (closed/resting): click trigger to open
              at ≥640 → anchored Mantine Menu; at <640 → full-width bottom sheet
              Use the toolbar viewport switcher to verify both paths on this ONE section. */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              trigger (closed/resting) — click trigger to open; ≥640: anchored Mantine Menu; &lt;640: full-width bottom sheet (drag handle · ≥44px rows · long uk wraps · no h-scroll@320)
            </Text>
            <MantineDropdownMenu
              trigger={<Button variant="default">{t('dm_trigger')}</Button>}
              title={t('dm_title')}
              items={items}
            />
          </Stack>

          {/* 2 — disabled: trigger tap is a no-op on both paths */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              disabled — trigger tap is a no-op; menu/sheet does NOT open
            </Text>
            <MantineDropdownMenu
              trigger={<Button variant="default" disabled>{t('dm_trigger')}</Button>}
              title={t('dm_title')}
              items={items}
              disabled
            />
          </Stack>

          {/* 3 — icon-only exemption (clause 11): compact at <640, does NOT stretch */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              icon-only trigger (clause-11 exempt) — compact at &lt;640; taps still open the sheet
            </Text>
            <MantineDropdownMenu
              trigger={
                <ActionIcon
                  variant="default"
                  aria-label={t('dm_icononly_aria')}
                  mih="2.75rem"
                  miw="2.75rem"
                >
                  <MoreVertical size={16} />
                </ActionIcon>
              }
              title={t('dm_title')}
              items={items}
              iconOnlyTrigger
            />
          </Stack>

          {/* 4 — locale-switcher abbreviation trigger (Task 574 §0, owner 2026-07-11): the exact
              trigger construction the Header's LocaleSwitcher will consume. COPIED from example 1's
              Button-trigger + storyT + caption construction — zero invented className/style/size/color.
              Globe/ChevronDown live in Mantine's own leftSection/rightSection slots; the abbreviation
              is the Button's plain children. variant="default" chrome IS the entire styling. */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              {t('dm_locale_caption')}
            </Text>
            <MantineDropdownMenu
              name={storyT(locale, 'nav.language')}
              trigger={
                <Button variant="default" leftSection={<Globe size={16} />} rightSection={<ChevronDown size={16} />}>
                  SQ
                </Button>
              }
              items={[
                { label: `SQ ${t('dm_locale_name_sq')}`, onClick: () => {} },
                { label: `EN ${t('dm_locale_name_en')}`, onClick: () => {} },
                { label: `UA ${t('dm_locale_name_uk')}`, onClick: () => {} },
                { label: `IT ${t('dm_locale_name_it')}`, onClick: () => {} },
              ]}
            />
          </Stack>

          {/* 5 — Task 852 R26/GR-3b: fullWidthTrigger — the text trigger fills its fluid parent
              Stack at every width, not only <640 (the mobile bottom-sheet path already stretched
              it). No fixed-width wrapper: the Stack below is fluid, per GR-3b. */}
          <Stack gap="xs">
            <Text size="xs" c="gray.5" fw={500}>
              {t('dm_fullwidth_trigger_caption')}
            </Text>
            <Stack>
              <MantineDropdownMenu
                trigger={<Button variant="default" fullWidth>{t('dm_trigger')}</Button>}
                title={t('dm_title')}
                items={items}
                fullWidthTrigger
              />
            </Stack>
          </Stack>

        </Stack>
      </MantineStoryShell>
    )
  },
}

// Task 1236 — an item with `href` is a link in both presentations (the menu of the chat panel's list leads to the chats page with one).
export const WithLinkItem: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    const t = (key: string) => storyT(locale, `storybook.mantine.${key}`)

    return (
      <MantineStoryShell>
        <Stack align="flex-start">
          <MantineDropdownMenu
            trigger={<Button variant="default">{t('dm_trigger')}</Button>}
            title={t('dm_title')}
            items={[
              { label: t('dm_item_edit'), onClick: () => {} },
              { label: t('dm_item_view'), href: `/${locale}/listings`, separator: true },
            ]}
          />
        </Stack>
      </MantineStoryShell>
    )
  },
}

// Task 868 R29 — `active` marks the current item with a trailing check (and `data-active`). Items without it
// render as in `Default`. Open the trigger at ≥640 (anchored menu) and <640 (bottom sheet) with the toolbar.
export const WithActiveItems: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    const t = (key: string) => storyT(locale, `storybook.mantine.${key}`)

    const items: DropdownMenuItemDef[] = [
      { label: t('dm_item_view'), onClick: () => {} },
      { label: t('dm_item_edit'), onClick: () => {}, active: true },
      { label: t('dm_item_archive'), onClick: () => {}, active: false },
      { label: t('dm_item_delete'), onClick: () => {}, color: 'red.7', separator: true },
    ]

    return (
      <MantineStoryShell>
        <Stack gap="xs">
          <Text size="xs" c="gray.5" fw={500}>
            {t('dm_active_items_caption')}
          </Text>
          <MantineDropdownMenu
            trigger={<Button variant="default">{t('dm_trigger')}</Button>}
            title={t('dm_title')}
            items={items}
          />
        </Stack>
      </MantineStoryShell>
    )
  },
}

// Task 1269 — the items are one choice named by a heading, a destructive action stands apart under it, and the sheet (<640) opens
// with the focus on the current item. The menu stands at the right edge of an icon trigger at >=640.
export const ChoiceWithHeading: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    const t = (key: string) => storyT(locale, `storybook.mantine.${key}`)
    const theme = useMantineTheme()

    return (
      <MantineStoryShell>
        <Group justify="flex-end">
          <MantineDropdownMenu
            iconOnlyTrigger
            position="bottom-end"
            focusCurrent
            trigger={
              <ActionIcon variant="subtle" color={BADGE_TONES.neutral} size={theme.other.touchTarget} aria-label={t('dm_icononly_aria')}>
                <MoreVertical size={theme.other.iconSize.roomy} />
              </ActionIcon>
            }
            title={t('dm_title')}
            items={[
              { label: t('dm_item_view'), heading: t('dm_heading'), active: false, onClick: () => {} },
              { label: t('dm_item_edit'), active: true, onClick: () => {} },
              { label: t('dm_item_delete'), color: 'red.7', separator: true, onClick: () => {} },
            ]}
          />
        </Group>
      </MantineStoryShell>
    )
  },
}
