'use client'

import { useEffect, useState } from 'react'
import type { Location } from '@/types/database'

export function useLocations() {
  const [locations, setLocations] = useState<Location[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Task 1182: the server route answers, a guest's list from the public cache
    fetch('/api/locations')
      .then((res) => {
        if (!res.ok) throw new Error(`/api/locations answered ${res.status}`)
        return res.json() as Promise<Location[]>
      })
      .then(setLocations)
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [])

  return { locations, loading }
}
