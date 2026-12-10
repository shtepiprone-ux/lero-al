'use client'

import { useState, useEffect } from 'react'
import type { DBCurrency } from '@/types/database'

// Module-level singleton cache — survives SPA navigations, resets on full reload.
let cachedCurrencies: DBCurrency[] | null = null
let fetchedAt = 0
let inflight: Promise<DBCurrency[]> | null = null
const CACHE_TTL_MS = 5 * 60 * 1000

function isCacheFresh(): boolean {
  return cachedCurrencies !== null && Date.now() - fetchedAt < CACHE_TTL_MS
}

function fetchCurrenciesSingleton(): Promise<DBCurrency[]> {
  if (cachedCurrencies !== null && isCacheFresh()) {
    return Promise.resolve(cachedCurrencies)
  }
  if (inflight) return inflight

  // Task 1183: the server route answers, a guest's list from the public cache
  inflight = fetch('/api/currencies')
    .then(res => {
      if (!res.ok) throw new Error(`/api/currencies answered ${res.status}`)
      return res.json() as Promise<DBCurrency[]>
    })
    .then(data => {
      cachedCurrencies = data
      fetchedAt = Date.now()
      return data
    })
    .catch(() => cachedCurrencies ?? [])
    .finally(() => { inflight = null })

  return inflight!
}

// Fallback when DB not yet migrated or unavailable — mirrors the canonical seed rows
const FALLBACK: DBCurrency[] = [
  { id: 1, code: 'ALL', symbol: 'L',  name_sq: 'Lekë',           name_en: 'Albanian Lek',   name_uk: 'Лек',                name_it: 'Lek',                  is_active: true, is_default: true,  decimals: 0, created_at: '', updated_at: '' },
  { id: 2, code: 'EUR', symbol: '€',  name_sq: 'Euro',           name_en: 'Euro',            name_uk: 'Євро',               name_it: 'Euro',                 is_active: true, is_default: false, decimals: 2, created_at: '', updated_at: '' },
  { id: 3, code: 'USD', symbol: '$',  name_sq: 'Dollar amerikan',name_en: 'US Dollar',       name_uk: 'Долар США',          name_it: 'Dollaro USA',          is_active: true, is_default: false, decimals: 2, created_at: '', updated_at: '' },
  { id: 4, code: 'GBP', symbol: '£',  name_sq: 'Paund britanik', name_en: 'British Pound',   name_uk: 'Британський фунт',   name_it: 'Sterlina britannica',  is_active: true, is_default: false, decimals: 2, created_at: '', updated_at: '' },
]

export function useCurrencies() {
  const [currencies, setCurrencies] = useState<DBCurrency[]>(cachedCurrencies ?? FALLBACK)
  // Loading from the first render unless the cache is fresh: the state is known before any effect runs.
  const [loading, setLoading] = useState(() => !isCacheFresh())

  useEffect(() => {
    let cancelled = false

    // A fresh cache answers at once (an already-resolved promise); a stale or empty one is fetched.
    fetchCurrenciesSingleton().then(data => {
      if (!cancelled) {
        setCurrencies(data.length > 0 ? data : FALLBACK)
        setLoading(false)
      }
    })

    return () => { cancelled = true }
  }, [])

  return { currencies, loading }
}
