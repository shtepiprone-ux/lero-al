import { isListingPriceWithinCeiling, LISTING_WHOLE_NUMBER_BOUNDS, MAX_LISTING_AREA } from '@/modules/listings/validations'
import type { getSchema } from '@/modules/listings/domain/propertyTypeSchema'
import type { FormValues } from '@/modules/listings/types/form'

/** The errors of the listing form, keyed by field; a key with no message is not an error. */
export type ListingFormErrors = Partial<Record<keyof FormValues, string>>

/**
 * The checks the listing form makes before it saves (Task 957 Revision 3, R3-4; Review 3 F19). They are the checks `ListingFormShell.handleSubmit` made inline, moved here unchanged and
 * made pure, so that the container and the Story harness (`src/stories/fixtures/ListingFormHarness.tsx`) refuse exactly the same values. `t` is the `listing` translator: the messages are
 * its `error_title`, `error_property_type`, `error_price`, `error_images`, `error_floor_negative`, `error_floor_exceeds_building`, `error_parking_floor` (Revision 3, O1001-2; the one check that
 * did not exist on `main`) and `error_required`. The server actions check the same
 * values again (`createListing`, `updateListing`); this function only decides what the form shows.
 *
 * Task 1269 (owner "fix now", 2026-12-28): a typed number outside the bounds of `listingSchema` gets `error_whole_number_range` or `error_area_range` under its field. Only a field the
 * form shows for the type is checked; the field keeps what was typed (it clamps nothing, O957-20).
 */
export function validateListingForm(data: FormValues, schema: ReturnType<typeof getSchema>, t: (key: string, values?: Record<string, number>) => string): ListingFormErrors {
  const errors: ListingFormErrors = {}

  if (!data.title || data.title.trim().length < 5) {
    errors.title = t('error_title')
  }
  if (!data.property_type) {
    errors.property_type = t('error_property_type')
  }
  // a price above the ceiling of its currency is refused with the same message as an invalid price (Task 923 R101): the server and the database refuse it too
  if (!data.price || !isListingPriceWithinCeiling(data.price, data.currency)) {
    errors.price = t('error_price')
  }
  if (data.images.length === 0) {
    errors.images = t('error_images')
  }

  const shows = (key: string) => schema.ui.fields.some(f => f.key === key && f.visible)
  const floorShown = schema.floor.requiresCheckbox ? data.multi_storey_building === true : shows('floor')
  const notWholeWithin = (value: number, min: number, max: number) => !Number.isInteger(value) || value < min || value > max

  if (data.floor !== undefined && data.property_type) {
    const allowsNeg = schema.floor.allowNegative && data.multi_storey_building === true
    const min = allowsNeg ? LISTING_WHOLE_NUMBER_BOUNDS.floor.min : 0
    const { max } = LISTING_WHOLE_NUMBER_BOUNDS.floor
    if (data.floor < 0 && !allowsNeg) {
      errors.floor = t('error_floor_negative')
    } else if (floorShown && notWholeWithin(data.floor, min, max)) {
      errors.floor = t('error_whole_number_range', { min, max })
    } else if (data.total_floors !== undefined && data.floor > data.total_floors) {
      errors.floor = t('error_floor_exceeds_building')
    }
  }

  if (data.property_type) {
    const wholeFields = [
      ['total_floors', (floorShown && shows('floors_total')) || shows('building_floors')],
      ['bedrooms', shows('bedrooms')],
      ['bathrooms', shows('bathrooms')],
      ['toilets', shows('toilets')],
    ] as const
    for (const [field, shown] of wholeFields) {
      const value = data[field]
      const { min, max } = LISTING_WHOLE_NUMBER_BOUNDS[field]
      if (shown && value !== undefined && notWholeWithin(value, min, max)) errors[field] = t('error_whole_number_range', { min, max })
    }
    for (const field of ['area_gross', 'area_net'] as const) {
      const value = data[field]
      if (shows('area') && value !== undefined && !(value > 0 && value <= MAX_LISTING_AREA)) errors[field] = t('error_area_range', { max: MAX_LISTING_AREA })
    }
  }

  // the floor of an underground parking: a whole number from -10 to -1, and only for an underground parking (O1001-2)
  if (data.parking_floor !== undefined && (data.parking_type !== 'underground' || !Number.isInteger(data.parking_floor) || data.parking_floor < -10 || data.parking_floor > -1)) {
    errors.parking_floor = t('error_parking_floor')
  }

  // Schema-declared required fields — derived from ui.fields.
  const dataRecord = data as unknown as Record<string, unknown>
  for (const fieldDef of schema.ui.fields.filter(f => f.required)) {
    if (!dataRecord[fieldDef.key]) {
      errors[fieldDef.key as keyof FormValues] = t('error_required')
    }
  }

  return errors
}
