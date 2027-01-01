import { z } from 'zod'
import { MIN_PROPERTY_YEAR } from '@/modules/listings/constants'
import { getSchema } from '@/modules/listings/domain/propertyTypeSchema'

/**
 * The largest price a listing may carry, per currency (Task 923 R101, owner decision D71). The largest stored prices are 80 000 000 lek and 456 000 euro, and none has a fraction.
 * This map is the one source for the schema, the form and the server. Hardening v8b's per-currency CHECK on `listings.price` / `price_old` takes the same two numbers, so the
 * code refuses a value before the database would.
 */
export const MAX_LISTING_PRICE_BY_CURRENCY = { EUR: 10_000_000_000, ALL: 1_000_000_000_000 } as const

/** True for a price in `0 < price <= ceiling` of its currency. */
export function isListingPriceWithinCeiling(price: number, currency: keyof typeof MAX_LISTING_PRICE_BY_CURRENCY): boolean {
  return price > 0 && price <= MAX_LISTING_PRICE_BY_CURRENCY[currency]
}

/**
 * The bounds of the numbers a person types into the listing form (Task 1269, owner "fix now", 2026-12-28). One source for the server (this schema) and the form (`validateListingForm`,
 * which shows the refusal under its field instead of the one general save error). The floor of an underground parking keeps its own check and message (O1001-2).
 */
export const LISTING_WHOLE_NUMBER_BOUNDS = {
  floor:        { min: -10, max: 200 },
  total_floors: { min: 1, max: 200 },
  bedrooms:     { min: 0, max: 50 },
  bathrooms:    { min: 0, max: 20 },
  toilets:      { min: 0, max: 20 },
} as const

/** An area is above 0, up to this many square metres. */
export const MAX_LISTING_AREA = 100_000

const wholeNumber = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max).optional()
const area = () => z.number().positive().max(MAX_LISTING_AREA).optional()

const listingBaseSchema = z.object({
  // trim BEFORE the length rule (Task 923 Revision 7): five spaces used to pass `min(5)` and be stored as an empty title
  title:        z.string().trim().min(5).max(150),
  description:  z.string().max(5000).optional().transform(v => v?.trim() || undefined),
  // the base bound is the largest ceiling; the ceiling of the listing's own currency is checked in `listingSchema`'s superRefine below
  price:        z.number().positive().max(MAX_LISTING_PRICE_BY_CURRENCY.ALL),
  price_old:    z.number().positive().max(MAX_LISTING_PRICE_BY_CURRENCY.ALL).optional(),
  currency:     z.enum(['ALL', 'EUR']),
  listing_type: z.enum(['sale', 'rent']),
  property_type: z.enum(['apartment', 'house', 'room', 'land', 'commercial', 'office', 'garage', 'parking', 'warehouse', 'other']),
  condition:    z.enum(['new_build', 'good', 'needs_repair', 'needs_renovation', 'under_construction']).optional(),
  wall_type:    z.enum(['brick', 'concrete', 'panel', 'wood', 'other']).optional(),
  heating:      z.enum(['electric', 'wood', 'central', 'gas', 'none']).optional(),
  // the kind of parking and its underground floor (Task 957 Revision 3, O1001-2); the rules between them and the property type are in `listingSchema`'s superRefine
  parking_type: z.enum(['underground', 'private_street', 'city']).optional(),
  parking_floor: z.number().int().min(-10).max(-1).optional(),
  rooms:        z.number().int().min(0).max(50).optional(),
  bedrooms:     wholeNumber(LISTING_WHOLE_NUMBER_BOUNDS.bedrooms),
  bathrooms:    wholeNumber(LISTING_WHOLE_NUMBER_BOUNDS.bathrooms),
  toilets:      wholeNumber(LISTING_WHOLE_NUMBER_BOUNDS.toilets),
  area_gross:   area(),
  area_net:     area(),
  // Technical floor range: -10 to 200. Business constraint enforced in superRefine below.
  floor:        wholeNumber(LISTING_WHOLE_NUMBER_BOUNDS.floor),
  // total_floors serves as "building floors" for house and total floors for apartments.
  total_floors: wholeNumber(LISTING_WHOLE_NUMBER_BOUNDS.total_floors),
  year_built:   z.number().int().min(MIN_PROPERTY_YEAR).max(new Date().getFullYear() + 5).optional(),
  location_id:  z.number().int().positive().optional(),
  address:      z.string().max(300).optional().transform(v => v?.trim() || undefined),
  lat:          z.number().min(-90).max(90).optional(),
  lng:          z.number().min(-180).max(180).optional(),
  multi_storey_building: z.boolean().optional(),
  land_legal_status:          z.enum(['agricultural', 'urban', 'forest', 'pasture']).optional(),
  land_zoning:                z.enum(['residential', 'commercial', 'tourism', 'industrial', 'mixed_use']).optional(),
  land_development_potential: z.enum(['buildable', 'change_of_use_required', 'non_buildable']).optional(),
  offer_type:                 z.enum(['owner', 'agency', 'developer']).optional(),
  purchase_conditions:        z.array(z.enum(['installment', 'mortgage', 'assignment', 'negotiable', 'no_commission'])).optional(),
})

export const listingSchema = listingBaseSchema.superRefine((data, ctx) => {
  const schema = getSchema(data.property_type)

  // Rule 0: a price is bounded by the ceiling of its own currency (Task 923 R101, D71); `price_old` is set by the server, and the schema bounds it the same way.
  if (!isListingPriceWithinCeiling(data.price, data.currency)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price'], message: 'error_price' })
  }
  if (data.price_old !== undefined && !isListingPriceWithinCeiling(data.price_old, data.currency)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price_old'], message: 'error_price' })
  }

  // Parking (O1001-2): a floor belongs to an underground parking only, and a type that has no parking field (land) takes neither
  if (data.parking_floor !== undefined && data.parking_type !== 'underground') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['parking_floor'], message: 'error_parking_floor' })
  }
  const hasParkingField = schema.ui.fields.find(f => f.key === 'parking')?.visible ?? false
  if (!hasParkingField && (data.parking_type !== undefined || data.parking_floor !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['parking_type'], message: 'error_parking_type' })
  }

  // Rule 1: negative floors only when the type permits it AND checkbox is on.
  if (data.floor !== undefined && data.floor < 0) {
    const allowed = schema.floor.allowNegative && data.multi_storey_building === true
    if (!allowed) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['floor'], message: 'error_floor_negative' })
    }
  }

  // Rule 2: floor cannot exceed the total number of building floors.
  if (data.floor !== undefined && data.total_floors !== undefined && data.floor > data.total_floors) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['floor'], message: 'error_floor_exceeds_building' })
  }

  // Rule 3: enforce schema-declared required fields (derived from ui.fields).
  for (const fieldDef of schema.ui.fields.filter(f => f.required)) {
    if (!(data as Record<string, unknown>)[fieldDef.key]) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [fieldDef.key], message: 'error_required' })
    }
  }
})

export type ListingInput = z.infer<typeof listingSchema>

export const step1Schema = listingBaseSchema.pick({
  title: true, listing_type: true, property_type: true,
  description: true, price: true, price_old: true, currency: true,
})

export type Step1Input = z.infer<typeof step1Schema>
