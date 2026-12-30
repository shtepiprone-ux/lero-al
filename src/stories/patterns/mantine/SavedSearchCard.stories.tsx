import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { userEvent } from 'storybook/test'
import { useTranslations } from 'next-intl'
import { SimpleGrid, useMantineTheme } from '@mantine/core'
import { Trash2 } from 'lucide-react'
import { MantineSavedSearchCard } from '@/design-system/mantine/patterns/MantineSavedSearchCard'
import type { DropdownMenuItemDef } from '@/design-system/mantine/patterns/MantineDropdownMenu'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'

// Task 1269 — the card of one saved search (`SavedSearchesTab` draws these). Every word comes from the real messages; the names and the
// places are fixture data. The grid is the tab's own: one card per row below 640px, two from 640px, three from 1024px. Viewport and
// locale come from the Storybook toolbar.
const meta: Meta<typeof MantineSavedSearchCard> = {
  title: 'Patterns/Mantine/SavedSearchCard',
  component: MantineSavedSearchCard,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The card of one saved search: the whole card is the link, the three-dot button opens the e-mail choice and Delete (a menu from 640px, a bottom sheet below). The name and the criteria are written in full; the foot (new listings, e-mail frequency) sits on the bottom edge. No text and no action of its own.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof MantineSavedSearchCard>

type State = 'noFoot' | 'newListings' | 'emailOn' | 'both' | 'longName'

function Cards({ states }: { states: State[] }) {
  const t = useTranslations('saved_search')
  const tc = useTranslations('cabinet')
  const tl = useTranslations('listing')
  const theme = useMantineTheme()

  const criteria = [tl('sale'), tl('property_type_apartment'), 'Tirana'].join(' · ')
  const email = { about: tc('notify_on_email'), frequency: t('frequency_daily') }
  const cards = {
    noFoot: { name: 'Tirana, Blloku', criteria },
    newListings: { name: 'Durrës', criteria, newListingsLabel: t('new_listings_badge', { count: 3 }) },
    emailOn: { name: 'Vlorë', criteria, email },
    both: { name: 'Sarandë', criteria, newListingsLabel: t('new_listings_badge', { count: 12 }), email },
    longName: {
      name: 'Apartamentemeballkonepamjengadetineqenderteqytetitmetedrejtaparkimiperdyvetura',
      criteria: [tl('property_type_apartment'), 'Fshati turistik i ri pranë bregdetit të Jonit në jug të Sarandës', '1,000,000–999,999,999'].join(' · '),
      email,
    },
  }

  const menuItems: DropdownMenuItemDef[] = [
    { label: t('email_off'), heading: tc('notify_on_email'), active: false, onClick: () => {} },
    { label: t('frequency_instant'), active: false, onClick: () => {} },
    { label: t('frequency_daily'), active: true, onClick: () => {} },
    { label: t('frequency_weekly'), active: false, onClick: () => {} },
    { label: t('delete_search'), icon: <Trash2 size={theme.other.iconSize.standard} aria-hidden />, color: 'red.7', separator: true, onClick: () => {} },
  ]

  return (
    <StoryPageGutter>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
        {states.map(state => (
          <MantineSavedSearchCard
            key={state}
            {...cards[state]}
            href="#"
            onOpen={() => {}}
            actionsLabel={t('actions_label', { name: cards[state].name })}
            menuItems={menuItems}
            actionsId={state}
          />
        ))}
      </SimpleGrid>
    </StoryPageGutter>
  )
}

/** Every state in one grid: the cards of a row are equally high and their feet line up */
export const Row: Story = { render: () => <Cards states={['noFoot', 'newListings', 'longName', 'emailOn', 'both']} /> }

export const NoFoot: Story = { render: () => <Cards states={['noFoot']} /> }

export const NewListings: Story = { render: () => <Cards states={['newListings']} /> }

export const EmailOn: Story = { render: () => <Cards states={['emailOn']} /> }

export const Both: Story = { render: () => <Cards states={['both']} /> }

export const LongName: Story = { render: () => <Cards states={['longName']} /> }

export const MenuOpen: Story = {
  render: () => <Cards states={['both']} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(canvasElement.querySelector<HTMLElement>('[data-search-actions]')!)
  },
}
