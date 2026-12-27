/**
 * The data of the `ListingDetailView` Story names messages that exist: a label the site would never send
 * shows on the Story page as its raw key (`listing.condition`), so the Story does not look like the site.
 */
import { describe, expect, it } from 'vitest'
import en from '../../../../../messages/en.json'
import it_ from '../../../../../messages/it.json'
import sq from '../../../../../messages/sq.json'
import uk from '../../../../../messages/uk.json'
import meta from '../ListingDetailView.stories'

describe('the data of the ListingDetailView Story', () => {
  const keys = [
    ...meta.args!.features!.map((feature) => feature.labelKey),
    ...meta.args!.detailAttrs!.flatMap((attribute) => [attribute.labelKey, attribute.valueKey]),
  ]

  it.each(Object.entries({ en, it: it_, sq, uk }))('every label and value has its message in %s', (_locale, messages) => {
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((key) => !(key in messages.listing))).toEqual([])
  })
})
