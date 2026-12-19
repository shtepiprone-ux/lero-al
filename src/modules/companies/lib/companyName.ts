/**
 * Task 994 (S11): a company name is similar to another when the shorter list of its words is a non-empty prefix of the longer list, so "Rent Agency" and
 * "Rent Agency Inc." are similar and "Rent Agency" and "Rental Agency" are not. A similar name is held for review (Pending), a unique one is Active at once.
 * Both functions are pure and linear: the split pattern has no nested quantifier.
 */

/** the words of a name: decomposed (NFKD), marks removed, lower case, split on every character that is neither a letter nor a digit */
export function companyNameTokens(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(token => token !== '')
}

export function isSimilarCompanyName(a: string, b: string): boolean {
  const first = companyNameTokens(a)
  const second = companyNameTokens(b)
  const [shorter, longer] = first.length <= second.length ? [first, second] : [second, first]
  if (shorter.length === 0) return false
  return shorter.every((token, index) => token === longer[index])
}
