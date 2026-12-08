'use client'

import Link from 'next/link'
import { SearchX } from 'lucide-react'
import { Button } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'
import { MantineEmptyLoadingErrorState } from '@/design-system/mantine/patterns/MantineEmptyLoadingErrorState'
import { ListingsPageFrame } from '@/modules/listings/components/ListingsPageFrame'

// The caller of MantineEmptyLoadingErrorState states the action's width at its own call site (Task 809 Revision 3), as ListingAccessRestrictedView does.
const FULL_BELOW_SM = { base: '100%', sm: 'auto' } as const

export interface NotFoundViewProps {
  homeHref: string
  homeLabel: string
  currentLabel: string
  breadcrumbAriaLabel: string
  title: string
  description: string
  actionLabel: string
}

/**
 * Task 1109: the page a visitor sees at an address under a language that names no page. The composition of `ListingAccessRestrictedView` (Task 923 R103): the
 * listings page frame (breadcrumb band and gutter) around the canonical empty state with one action home. It receives strings only, never the requested address,
 * so nothing of the request can reach it. It adds no style, class or value of its own.
 */
export function NotFoundView({ homeHref, homeLabel, currentLabel, breadcrumbAriaLabel, title, description, actionLabel }: NotFoundViewProps) {
  return (
    <ListingsPageFrame homeHref={homeHref} homeLabel={homeLabel} currentLabel={currentLabel} breadcrumbAriaLabel={breadcrumbAriaLabel}>
      <MantineEmptyLoadingErrorState
        state="empty"
        title={title}
        description={description}
        icon={<SearchX size={theme.other!.iconSize!.decorative} />}
        action={
          <Button component={Link} href={homeHref} color="brand" w={FULL_BELOW_SM}>
            {actionLabel}
          </Button>
        }
      />
    </ListingsPageFrame>
  )
}
