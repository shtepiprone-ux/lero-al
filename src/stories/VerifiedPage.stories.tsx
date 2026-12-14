/**
 * Storybook stories for the card of the e-mail link pages (`/auth/verified`, `/auth/confirm-email`; Task 446), on `MantineAuthCard` with the status
 * layout of `ResetPasswordView` (owner, 2026-12-13).
 *
 * States: Confirm (the step a link of an e-mail opens: its button spends the one-time token, the opening spends nothing), Success, ErrorState, SyncFail,
 * and LocaleStress (the error copy, the longest of the four locales). All stories follow the toolbar's locale and viewport; the harness iterates
 * LOCALES × VIEWPORTS for every ASSERT_STORIES entry.
 */

import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { storyT } from './_storyI18n'
import { StoryPageGutter } from './_StoryPageGutter'
import { VerifiedCard } from '@/app/[locale]/(site)/auth/verified/VerifiedCard'

const meta: Meta = {
  title: 'Patterns/Mantine/VerifiedCard',
  tags: ['autodocs'],
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj

export const Confirm: Story = {
  render: (_, context) => {
    const locale = (context?.globals?.locale as string) ?? 'sq'
    return (
      <StoryPageGutter>
        <VerifiedCard
          variant="confirm"
          title={storyT(locale, 'auth.link_confirm_title')}
          body={storyT(locale, 'auth.link_confirm_body')}
          ctaLabel={storyT(locale, 'auth.link_confirm_button')}
          form={{ action: '/auth/confirm', fields: { token_hash: 'story-token', type: 'signup', next: `/${locale}/auth/verified` } }}
        />
      </StoryPageGutter>
    )
  },
}

export const Success: Story = {
  render: (_, context) => {
    const locale = (context?.globals?.locale as string) ?? 'sq'
    return (
      <StoryPageGutter>
        <VerifiedCard
          variant="success"
          title={storyT(locale, 'auth.verified_title')}
          body={storyT(locale, 'auth.verified_body')}
          ctaLabel={storyT(locale, 'auth.verified_browse')}
          ctaHref={`/${locale}/listings`}
        />
      </StoryPageGutter>
    )
  },
}

export const ErrorState: Story = {
  render: (_, context) => {
    const locale = (context?.globals?.locale as string) ?? 'sq'
    return (
      <StoryPageGutter>
        <VerifiedCard
          variant="error"
          title={storyT(locale, 'auth.verified_error_title')}
          body={storyT(locale, 'auth.verified_error_body')}
          ctaLabel={storyT(locale, 'auth.login')}
          ctaHref={`/${locale}/auth/login`}
        />
      </StoryPageGutter>
    )
  },
}

export const SyncFail: Story = {
  render: (_, context) => {
    const locale = (context?.globals?.locale as string) ?? 'sq'
    return (
      <StoryPageGutter>
        <VerifiedCard
          variant="syncfail"
          title={storyT(locale, 'auth.verified_error_title')}
          body={storyT(locale, 'auth.verified_nosession_body')}
          ctaLabel={storyT(locale, 'auth.login')}
          ctaHref={`/${locale}/auth/login`}
        />
      </StoryPageGutter>
    )
  },
}

export const LocaleStress: Story = {
  render: (_, context) => {
    const locale = (context?.globals?.locale as string) ?? 'sq'
    return (
      <StoryPageGutter>
        <VerifiedCard
          variant="error"
          title={storyT(locale, 'auth.confirm_email_error_title')}
          body={storyT(locale, 'auth.confirm_email_error_expired')}
          ctaLabel={storyT(locale, 'auth.confirm_email_go_login')}
          ctaHref={`/${locale}/cabinet?tab=profile`}
          ctaVariant="outline"
        />
      </StoryPageGutter>
    )
  },
}
