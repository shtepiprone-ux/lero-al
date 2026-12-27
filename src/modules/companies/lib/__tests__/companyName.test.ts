import { describe, expect, it } from 'vitest'
import { companyNameTokens, isSimilarCompanyName } from '../companyName'

describe('companyNameTokens', () => {
  it('lower-cases, removes marks and splits on every non-letter, non-digit', () => {
    expect(companyNameTokens('Rent-Agency  Inc.')).toEqual(['rent', 'agency', 'inc'])
    expect(companyNameTokens('Shtëpia Ime 24')).toEqual(['shtepia', 'ime', '24'])
  })

  it('has no tokens for a name of symbols only', () => {
    expect(companyNameTokens(' -- ')).toEqual([])
    expect(companyNameTokens('')).toEqual([])
  })
})

describe('isSimilarCompanyName [AC3]', () => {
  it.each([
    ['Rent Agency', 'Rent Agency Inc.'],
    ['Rent Agency Inc.', 'Rent Agency'],
    ['Rent-Agency', 'rent agency'],
    ['RENT AGENCY', 'rent agency'],
    ['Shtëpia', 'Shtepia Ime'],
  ])('%j and %j are similar', (a, b) => {
    expect(isSimilarCompanyName(a, b)).toBe(true)
  })

  it.each([
    ['Rent Agency', 'Rental Agency'],
    ['Agency Rent', 'Rent Agency'],
    ['Rent Agency', 'The Rent Agency'],
  ])('%j and %j are not similar', (a, b) => {
    expect(isSimilarCompanyName(a, b)).toBe(false)
  })

  it('an empty token list is never similar, to anything or to itself', () => {
    expect(isSimilarCompanyName('---', 'Rent Agency')).toBe(false)
    expect(isSimilarCompanyName('Rent Agency', '')).toBe(false)
    expect(isSimilarCompanyName('', '')).toBe(false)
  })
})
