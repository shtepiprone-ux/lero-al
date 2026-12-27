'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MantineBackButton } from '@/design-system/mantine/patterns/MantineBackButton'
import { readSavedPosition } from '@/modules/listings/lib/savedListingsPosition'

interface Props {
  locale: string
  label: string
}

export function ListingBackButton({ locale, label }: Props) {
  const router = useRouter()
  // Read when the button first renders; nothing on the page shows it, only the click uses it.
  const [returnUrl] = useState<string | null>(() => readSavedPosition()?.returnUrl ?? null)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  function handleBack() {
    router.push(returnUrl ?? `/${locale}/listings`)
  }

  return <MantineBackButton label={label} onClick={handleBack} />
}
