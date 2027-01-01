'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { Fragment } from 'react'
import { Check } from 'lucide-react'
import { Menu, Box, Stack, Group, Text, UnstyledButton, Divider, useMantineTheme } from '@mantine/core'
import type { MenuProps } from '@mantine/core'
import { useResponsiveDropdown, ResponsiveBottomSheet } from './responsiveBottomSheet'

export interface DropdownMenuItemDef {
  label: ReactNode
  onClick?: () => void
  /** Task 1236: the item is a link to this address, not a button */
  href?: string
  /** Leading icon — optional */
  icon?: ReactNode
  /** Mantine color key (e.g. 'red' for destructive), shade optional ('brand.8'). Applied to icon and label text. */
  color?: string
  disabled?: boolean
  /** Render a Divider/separator BEFORE this item */
  separator?: boolean
  /**
   * Task 868 R29 — marks the item as the current one: a trailing check at `iconSize.compact` and a
   * `data-active` attribute. `undefined` (the default) renders exactly as before, so no existing consumer changes.
   */
  active?: boolean
  /** Task 1269: a heading above this item, naming the group of choices it starts */
  heading?: ReactNode
}

/**
 * Below 640px the menu is a dialog, and a dialog has a name (Task 1269): the sheet's visible title, or, for a menu without one, `name`, which a
 * screen reader reads and the sheet never draws.
 */
type DropdownMenuNaming =
  | {
      /** The heading of the bottom sheet (mobile only), which names it */
      title: ReactNode
      name?: string
    }
  | { title?: undefined; name: string }

export type MantineDropdownMenuProps = DropdownMenuBaseProps & DropdownMenuNaming

interface DropdownMenuBaseProps {
  /** Trigger element — activates the menu on click */
  trigger: ReactNode
  /** Menu items — rendered as Menu.Items (≥640) or tappable ≥44px rows (<640) */
  items: DropdownMenuItemDef[]
  /** Disable the trigger entirely — no menu/sheet on either path */
  disabled?: boolean
  /**
   * Icon-only trigger exemption (clause 11). Set true for ⋮ kebab / icon-only triggers
   * to keep them compact at <640. Default false = text trigger = full-width at <640.
   */
  iconOnlyTrigger?: boolean
  /**
   * Task 852 R24 — when true, the desktop (>= 640px) trigger fills its container instead of
   * rendering at natural content width (the default). Forward the trigger's own `fullWidth`
   * (or equivalent) prop alongside this — this only removes the wrapper's own
   * `alignSelf: 'flex-start'` constraint; it does not itself make a non-full-width trigger
   * element stretch. The mobile (<640px) path already stretches the trigger and is unaffected.
   * Default `false` — every existing consumer renders byte-identically.
   */
  fullWidthTrigger?: boolean
  /** Task 1269: where the anchored menu stands at >= 640px; an icon trigger at the end of a row takes 'bottom-end' */
  position?: MenuProps['position']
  /**
   * Task 1269: the items are one choice, so the bottom sheet opens with the focus on the current one, not on the first (which would read as
   * chosen). WAI-ARIA APG, listbox: 'If an option is selected before the listbox receives focus, focus is set on the selected option.'
   * Default false: every other menu opens as before.
   */
  focusCurrent?: boolean
}

/**
 * Canonical P0-compliant responsive DropdownMenu.
 *
 * ONE component — no "plain Menu vs bottom-sheet Menu" choice.
 * Anchored Mantine Menu at ≥640px; full-width bottom sheet at <640px.
 * Consumes the Task 514 single-source foundation (useResponsiveDropdown +
 * ResponsiveBottomSheet from ./responsiveBottomSheet) — same source as
 * MantineSelect and MantinePopover; no DragHandle copy, no Drawer block copy.
 *
 * Desktop (≥640px): uncontrolled Mantine Menu anchored to trigger. Menu.Items
 * with optional icon, color (destructive via 'red'), disabled, separator.
 *
 * Mobile (<640px): the trigger is wrapped in an inline-block span that captures
 * the click (bubbled from the trigger button) → openDrawer(). Items rendered as
 * ≥44px UnstyledButton rows inside ResponsiveBottomSheet. Tapping an item fires
 * its onClick and closes the sheet. Backdrop tap + Esc close without action.
 *
 * Same span-onClick mechanism as MantinePopover (avoids Mantine v8 controlled-mode
 * onChange quirk). Desktop uses uncontrolled Menu (no opened prop).
 *
 * API: items array (label + onClick + icon? + color? + disabled? + separator?).
 * Both paths render from the same items source — no duplication.
 *
 * SSR/hydration: isMobile=false on first render (Mantine v8 getInitialValueInEffect=true).
 * Desktop Menu path on SSR + initial client render; mobile path mounts after hydration.
 * No flash — same documented caveat as MantineDialogDrawerPattern and MantineSelect.
 */
// The control that was pressed takes the focus in the capture phase, before the menu opens, so the menu returns it there on close: a control that
// keeps an editor selection by preventing the mousedown focus (the rich text toolbar) never took it (WCAG 2.4.3; Task 923 R33, Story 243).
const focusPressed = (event: React.MouseEvent<HTMLElement>) =>
  (event.target as HTMLElement).closest<HTMLElement>('button, a[href], [role="button"]')?.focus({ preventScroll: true })

/** an item with an address renders as a link in both presentations (Mantine `renderRoot`); a disabled one stays a button */
const linkRoot = ({ href, disabled }: DropdownMenuItemDef) =>
  href && !disabled ? (props: Record<string, unknown>) => <Link {...props} href={href} /> : undefined

/** Menu.Item gets the colour without its shade: from a shade Mantine makes a solid dark hover under words of the same colour; the shade paints the words (`c`) */
const hoverHue = ({ color }: DropdownMenuItemDef) => color?.split('.')[0]

export function MantineDropdownMenu({
  trigger,
  items,
  disabled = false,
  title,
  name,
  iconOnlyTrigger = false,
  fullWidthTrigger = false,
  position,
  focusCurrent = false,
}: MantineDropdownMenuProps) {
  const theme = useMantineTheme()
  const { isMobile, drawerOpened, openDrawer, closeDrawer } = useResponsiveDropdown()

  return (
    <>
      {isMobile ? (
        /* Mobile: click is captured on the wrapper and delegates to openDrawer().
           Text trigger (default): flex column container so the trigger fills full width
           via align-items:stretch without needing to clone/patch the ReactNode.
           Icon-only exemption (iconOnlyTrigger=true): inline-block keeps it compact. */
        <Box
          component={iconOnlyTrigger ? 'span' : 'div'}
          style={iconOnlyTrigger
            ? { display: 'inline-block' }
            : { display: 'flex', flexDirection: 'column' }
          }
          onClick={(event: React.MouseEvent<HTMLElement>) => {
            if (disabled) return
            // The control that was pressed takes the focus before the sheet opens, so the sheet returns it there on close. A control that
            // keeps an editor selection by preventing the mousedown focus (the rich text toolbar) never took it, and the sheet had only `body`
            // to return to (WCAG 2.4.3; Task 923 R33, Story 243).
            const pressed = (event.target as HTMLElement).closest<HTMLElement>('button, a[href], [role="button"]')
            pressed?.focus({ preventScroll: true })
            openDrawer()
          }}
        >
          {trigger}
        </Box>
      ) : fullWidthTrigger ? (
        /* Desktop, Task 852 R24 — no `alignSelf: 'flex-start'`: the trigger fills its container
           (e.g. a Stack align="stretch" parent), matching the mobile path's behaviour. */
        <Box w="100%" onClickCapture={focusPressed}>
          <Menu disabled={disabled} position={position}>
            <Menu.Target>{trigger}</Menu.Target>
            <Menu.Dropdown>
              {items.map((item, i) => (
                <Fragment key={i}>
                  {item.separator && <Menu.Divider />}
                  {item.heading && <Menu.Label>{item.heading}</Menu.Label>}
                  <Menu.Item
                    renderRoot={linkRoot(item)}
                    leftSection={item.icon}
                    rightSection={item.active ? <Check size={theme.other.iconSize.compact} aria-hidden /> : undefined}
                    data-active={item.active || undefined}
                    aria-current={item.active || undefined}
                    color={hoverHue(item)}
                    c={item.color?.includes('.') ? item.color : undefined}
                    disabled={item.disabled}
                    onClick={item.onClick}
                  >
                    {item.label}
                  </Menu.Item>
                </Fragment>
              ))}
            </Menu.Dropdown>
          </Menu>
        </Box>
      ) : (
        /* Desktop: alignSelf:flex-start prevents a Stack align="stretch" parent from
           over-stretching the trigger — trigger renders at natural content width. */
        <Box style={{ alignSelf: 'flex-start' }} onClickCapture={focusPressed}>
          <Menu disabled={disabled} position={position}>
            <Menu.Target>{trigger}</Menu.Target>
            <Menu.Dropdown>
              {items.map((item, i) => (
                <Fragment key={i}>
                  {item.separator && <Menu.Divider />}
                  {item.heading && <Menu.Label>{item.heading}</Menu.Label>}
                  <Menu.Item
                    renderRoot={linkRoot(item)}
                    leftSection={item.icon}
                    rightSection={item.active ? <Check size={theme.other.iconSize.compact} aria-hidden /> : undefined}
                    data-active={item.active || undefined}
                    aria-current={item.active || undefined}
                    color={hoverHue(item)}
                    c={item.color?.includes('.') ? item.color : undefined}
                    disabled={item.disabled}
                    onClick={item.onClick}
                  >
                    {item.label}
                  </Menu.Item>
                </Fragment>
              ))}
            </Menu.Dropdown>
          </Menu>
        </Box>
      )}

      {/* P0 bottom sheet — rendered via shared foundation (Task 514) */}
      {isMobile && (
        <ResponsiveBottomSheet
          opened={drawerOpened}
          onClose={closeDrawer}
          title={title}
          name={name}
        >
          <Stack gap={0}>
            {items.length === 0 ? (
              <Box py="md" px="md">
                <Text size="sm" c="gray.5" ta="center">—</Text>
              </Box>
            ) : (
              items.map((item, i) => {
                // 'red' is shade 6; a colour may name its own shade ('brand.8')
                const [hue, shade = '6'] = item.color?.split('.') ?? []
                return (
                  <Fragment key={i}>
                    {item.separator && <Divider />}
                    {item.heading && <Text size="xs" c="dimmed" px="md" py="xs">{item.heading}</Text>}
                    <UnstyledButton
                      renderRoot={linkRoot(item)}
                      onClick={() => {
                        if (!item.disabled) {
                          item.onClick?.()
                          closeDrawer()
                        }
                      }}
                      disabled={item.disabled}
                      data-active={item.active || undefined}
                      aria-current={item.active || undefined}
                      data-autofocus={(focusCurrent && item.active) || undefined}
                      w="100%"
                      mih={theme.other.touchTarget}
                      py="sm"
                      px="md"
                      style={{ opacity: item.disabled ? 0.5 : 1 }}
                    >
                      <Group gap="sm" align="center" wrap="nowrap" w={item.active === undefined ? undefined : '100%'}>
                        {item.icon && (
                          <Box
                            style={{
                              flexShrink: 0,
                              color: item.color
                                ? `var(--mantine-color-${hue}-${shade})`
                                : undefined,
                            }}
                          >
                            {item.icon}
                          </Box>
                        )}
                        <Text
                          size="sm"
                          c={hue ? `${hue}.${shade}` : 'gray.8'}
                          style={{ wordBreak: 'break-word', whiteSpace: 'normal', minWidth: 0 }}
                        >
                          {item.label}
                        </Text>
                        {item.active && (
                          <Box ms="auto" flex="0 0 auto">
                            <Check size={theme.other.iconSize.compact} aria-hidden />
                          </Box>
                        )}
                      </Group>
                    </UnstyledButton>
                  </Fragment>
                )
              })
            )}
          </Stack>
        </ResponsiveBottomSheet>
      )}
    </>
  )
}
