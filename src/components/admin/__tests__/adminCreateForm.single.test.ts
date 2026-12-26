// Task 982 AC1 (in Task 1245 R1-9): a second create form that no page rendered showed the raw code of a refused save. One form creates an account.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

const ROOTS = ['src/components/admin', 'src/app/[locale]/admin']

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full)
    return /\.tsx?$/.test(entry.name) ? [full] : []
  })
}

describe('one admin create form', () => {
  it('[ONE-CREATE-FORM] only AdminUserProfile calls createAdminUser', () => {
    const callers = ROOTS.flatMap(sources)
      .filter((file) => /\bcreateAdminUser\s*\(/.test(readFileSync(file, 'utf8')))
      .map((file) => file.replace(/\\/g, '/'))
    expect(callers).toEqual(['src/components/admin/AdminUserProfile.tsx'])
  })
})
