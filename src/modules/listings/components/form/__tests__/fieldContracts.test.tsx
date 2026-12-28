/**
 * Task 957 Revision 2 (R2-2, AC18; Task 905 R9 taken over): the listing-form fields on canonical Mantine keep every `onChange` contract of the Task 905 kickoff §3.2,
 * through real clicks and typing, and each rendered label is associated with its control.
 *
 * Two deliberate breaks are proven red by hand and restored (the report): `RoomsSelectorField` sending the string instead of `Number(v)`, and `ButtonGroupField`
 * without `allowDeselect`; the cases "rooms" and "button group" below turn red for them.
 */
import React, { useState } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import messages from '../../../../../../messages/en.json'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import { getSchema } from '@/modules/listings/domain/propertyTypeSchema'
import type { FieldDefinition, ListingField } from '@/modules/listings/domain/listingFields'
import type { FormValues } from '@/modules/listings/types/form'
import { NumberTextInput } from '../NumberTextInput'
import { NumInputField } from '../NumInputField'
import { AreaPairField } from '../AreaPairField'
import { BuildingFloorsField } from '../BuildingFloorsField'
import { FloorGroupField } from '../FloorGroupField'
import { ParkingField } from '../ParkingField'
import { RoomsSelectorField } from '../RoomsSelectorField'
import { ButtonGroupField } from '../ButtonGroupField'
import { EnumSelectorField } from '../EnumSelectorField'
import { MultiToggleField } from '../MultiToggleField'
import { YearComboboxField } from '../YearComboboxField'
import { DynamicFieldSection } from '../DynamicFieldSection'
import type { FieldRendererProps } from '../fieldRegistry'

const L = messages.listing
const BASE: FormValues = { listing_type: 'sale', property_type: 'apartment', title: '', currency: 'EUR', multi_storey_building: false, images: [] }

const fieldDef = (key: ListingField, schemaName = 'apartment'): FieldDefinition => {
  const found = getSchema(schemaName).ui.fields.find((f) => f.key === key)
  if (!found) throw new Error(`no field ${key} in ${schemaName}`)
  return found
}

function Harness({ children }: { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider theme={theme} env="test">{children}</MantineProvider>
    </NextIntlClientProvider>
  )
}

function mount(
  Field: React.ComponentType<FieldRendererProps>,
  key: ListingField,
  over: { values?: Partial<FormValues>; errors?: FieldRendererProps['errors']; schema?: string; disabled?: boolean } = {},
) {
  const onChange = vi.fn()
  const schemaName = over.schema ?? 'apartment'
  render(
    <Harness>
      <Field fieldDef={fieldDef(key, schemaName)} schema={getSchema(schemaName)} formValues={{ ...BASE, ...over.values }} errors={over.errors ?? {}} onChange={onChange} disabled={over.disabled} />
    </Harness>,
  )
  return onChange
}

beforeEach(() => { setViewport(1024) })
afterEach(cleanup)

const numberInput = (id: string) => document.getElementById(id) as HTMLInputElement

/**
 * The bounds of a number box. A Mantine `NumberInput` has no native `min` / `max` attribute (O957-20), so a bound is proven by what the stepping does at it: ArrowUp at `max` and ArrowDown at `min`
 * send nothing beyond it. Each bound is checked on its own mount of the field (the field's id is its `FormValues` key); a field without a bound steps past the same value. Clears the document first.
 */
function expectBounds(Field: React.ComponentType<FieldRendererProps>, key: ListingField, id: string, bounds: { min?: number; max?: number }, over: { schema?: string; values?: Partial<FormValues> } = {}) {
  const at = (edge: number, arrow: 'ArrowUp' | 'ArrowDown') => {
    cleanup()
    const onChange = mount(Field, key, { schema: over.schema, values: { ...over.values, [id]: edge } as Partial<FormValues> })
    fireEvent.keyDown(numberInput(id), { key: arrow })
    return onChange.mock.calls.map((c) => (c[0] as Record<string, unknown>)[id])
  }
  if (bounds.max !== undefined) expect(at(bounds.max, 'ArrowUp').every((v) => v === bounds.max), `${id}: ArrowUp at max ${bounds.max}`).toBe(true)
  else expect(at(7, 'ArrowUp'), `${id}: no max, ArrowUp steps`).toEqual([8])
  if (bounds.min !== undefined) expect(at(bounds.min, 'ArrowDown').every((v) => v === bounds.min), `${id}: ArrowDown at min ${bounds.min}`).toBe(true)
  else expect(at(7, 'ArrowDown'), `${id}: no min, ArrowDown steps`).toEqual([6])
}

describe('number fields keep their parsing: "" and a non-number become undefined, "12" becomes 12', () => {
  it('[AC18] NumInputField: the label is associated with the input; "12" -> 12, "" -> undefined; the error shows under it', () => {
    const onChange = mount(NumInputField, 'bedrooms', { values: { bedrooms: 2 }, errors: { bedrooms: 'E-bedrooms' } })
    const input = screen.getByLabelText(L.bedrooms) as HTMLInputElement
    expect(input.id).toBe('bedrooms')
    expect(input.value).toBe('2')
    fireEvent.change(input, { target: { value: '12' } })
    expect(onChange).toHaveBeenLastCalledWith({ bedrooms: 12 })
    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ bedrooms: undefined })
    expect(screen.getByText('E-bedrooms')).toBeTruthy()
    expectBounds(NumInputField, 'bedrooms', 'bedrooms', { min: 0, max: 50 })
  })

  it('[AC18] NumInputField: the floors_total label resolves through listing.floors_total (Task 320)', () => {
    mount(NumInputField, 'floors_total')
    expect((screen.getByLabelText(L.floors_total) as HTMLInputElement).id).toBe('floors_total')
  })

  it('[AC18] AreaPairField: both inputs are labelled, each patches its own key with the same parsing, min 1', () => {
    const onChange = mount(AreaPairField, 'area', { values: { area_gross: 85 } })
    const gross = screen.getByLabelText(L.area_gross_label) as HTMLInputElement
    const net = screen.getByLabelText(L.area_net) as HTMLInputElement
    expect([gross.id, net.id]).toEqual(['area_gross', 'area_net'])
    expect(gross.value).toBe('85')
    fireEvent.change(net, { target: { value: '70' } })
    expect(onChange).toHaveBeenLastCalledWith({ area_net: 70 })
    fireEvent.change(gross, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ area_gross: undefined })
    expectBounds(AreaPairField, 'area', 'area_net', { min: 1 })
    expectBounds(AreaPairField, 'area', 'area_gross', { min: 1 })
  })

  it('[AC18] BuildingFloorsField: the input is labelled, bounds 1-200, patches total_floors', () => {
    const onChange = mount(BuildingFloorsField, 'building_floors', { schema: 'house', values: { total_floors: 5 } })
    const input = screen.getByLabelText(L.building_floors) as HTMLInputElement
    expect(input.id).toBe('total_floors')
    fireEvent.change(input, { target: { value: '9' } })
    expect(onChange).toHaveBeenLastCalledWith({ total_floors: 9 })
    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ total_floors: undefined })
    expectBounds(BuildingFloorsField, 'building_floors', 'total_floors', { min: 1, max: 200 }, { schema: 'house' })
  })
})

// Task 1269, owner "fix now" (2026-12-28): the range error of a number shows under its own field
describe('a range error shows under its own number field', () => {
  it.each([
    ['AreaPairField gross', AreaPairField, 'area', 'apartment', 'area_gross'],
    ['AreaPairField net', AreaPairField, 'area', 'apartment', 'area_net'],
    ['FloorGroupField total floors', FloorGroupField, 'floor', 'apartment', 'total_floors'],
    ['BuildingFloorsField', BuildingFloorsField, 'building_floors', 'house', 'total_floors'],
  ] as const)('%s', (_name, Field, key, schema, id) => {
    mount(Field, key, { schema, errors: { [id]: 'E-range' } })
    const input = numberInput(id)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ').map((ref) => document.getElementById(ref)?.textContent)
    expect(described).toContain('E-range')
  })
})

describe('FloorGroupField', () => {
  it('[AC18] an apartment: the floor and the companion total are labelled inputs (min 0, max 200), the floor error shows, no checkbox', () => {
    const onChange = mount(FloorGroupField, 'floor', { errors: { floor: 'E-floor' }, values: { floor: 3, total_floors: 8 } })
    const floor = screen.getByLabelText(L.floor) as HTMLInputElement
    const total = screen.getByLabelText(messages.common.floors_total_range) as HTMLInputElement
    expect([floor.id, total.id]).toEqual(['floor', 'total_floors'])
    expect(screen.queryByLabelText(L.multi_storey_building)).toBeNull()
    expect(screen.getByText('E-floor')).toBeTruthy()
    fireEvent.change(floor, { target: { value: '4' } })
    expect(onChange).toHaveBeenLastCalledWith({ floor: 4 })
    fireEvent.change(total, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ total_floors: undefined })
    expectBounds(FloorGroupField, 'floor', 'floor', { min: 0, max: 200 })
    expectBounds(FloorGroupField, 'floor', 'total_floors', { min: 1, max: 200 })
  })

  it('[AC18] an underground-capable type: the floor is hidden until the checkbox is on; "multi-storey" is associated with its checkbox (id multi_storey_building)', () => {
    mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: false } })
    expect(screen.queryByLabelText(L.floor)).toBeNull()
    const box = screen.getByLabelText(L.multi_storey_building) as HTMLInputElement
    expect(box.id).toBe('multi_storey_building')
    expect(box.checked).toBe(false)
  })

  it('[AC18] checking the box patches multi_storey_building: true and keeps the floor; the floor then may go down to the type\'s minimum', () => {
    const onChange = mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: false, floor: 2 } })
    fireEvent.click(screen.getByLabelText(L.multi_storey_building))
    expect(onChange).toHaveBeenLastCalledWith({ multi_storey_building: true, floor: 2 })
    cleanup()
    mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: true, floor: -1 } })
    expect((screen.getByLabelText(L.floor) as HTMLInputElement).value).toBe('-1')
    expectBounds(FloorGroupField, 'floor', 'floor', { min: -10, max: 200 }, { schema: 'garage', values: { multi_storey_building: true } })
    // a type without the box has its floor from 0
    expectBounds(FloorGroupField, 'floor', 'floor', { min: 0, max: 200 }, { schema: 'apartment' })
  })

  it('[AC18] unchecking the box with floor -1 clears the floor (undefined); a non-negative floor is kept', () => {
    const onChange = mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: true, floor: -1 } })
    fireEvent.click(screen.getByLabelText(L.multi_storey_building))
    expect(onChange).toHaveBeenLastCalledWith({ multi_storey_building: false, floor: undefined })
    cleanup()
    const keep = mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: true, floor: 3 } })
    fireEvent.click(screen.getByLabelText(L.multi_storey_building))
    expect(keep).toHaveBeenLastCalledWith({ multi_storey_building: false, floor: 3 })
  })
})

// ── Task 957 Revision 7 (R7-1, AC45; Review 6 F42, owner decision O957-20): the number fields are Mantine `NumberInput`s with their own step controls ──────────────────────────────────────────────
// `main` shows the browser's own step arrows on a number field; they differ by browser (Chrome on hover or focus, Firefox none, a touch screen none). Owner decision O957-20 (2026-11-23, translated:
// "the arrows must show on hover in every browser, not only in Chrome and Firefox"; on a touch screen "on focus"): the field is a Mantine `NumberInput` with its own up and down controls, hidden at
// rest and shown on hover (`@media (hover: hover)`) and on focus by `input-chrome.css`. It clamps nothing (`clampBehavior="none"`): a typed value is sent unchanged and the validation decides.
interface NumberCase { name: string; Field: React.ComponentType<FieldRendererProps>; key: ListingField; schema: string; id: string; patchKey: keyof FormValues; min?: number; max?: number }
const NUMBER_CASES: NumberCase[] = [
  { name: 'bedrooms', Field: NumInputField, key: 'bedrooms', schema: 'apartment', id: 'bedrooms', patchKey: 'bedrooms', min: 0, max: 50 },
  { name: 'bathrooms', Field: NumInputField, key: 'bathrooms', schema: 'apartment', id: 'bathrooms', patchKey: 'bathrooms', min: 0, max: 20 },
  { name: 'toilets', Field: NumInputField, key: 'toilets', schema: 'apartment', id: 'toilets', patchKey: 'toilets', min: 0, max: 20 },
  { name: 'floors_total (no bounds)', Field: NumInputField, key: 'floors_total', schema: 'apartment', id: 'floors_total', patchKey: 'floors_total' as keyof FormValues },   // not a FormValues key: NumInputField reads and patches the schema key as given (the existing test above resolves its label)
  { name: 'area gross', Field: AreaPairField, key: 'area', schema: 'apartment', id: 'area_gross', patchKey: 'area_gross', min: 1 },
  { name: 'area net', Field: AreaPairField, key: 'area', schema: 'apartment', id: 'area_net', patchKey: 'area_net', min: 1 },
  { name: 'building floors', Field: BuildingFloorsField, key: 'building_floors', schema: 'house', id: 'total_floors', patchKey: 'total_floors', min: 1, max: 200 },
  { name: 'floor', Field: FloorGroupField, key: 'floor', schema: 'apartment', id: 'floor', patchKey: 'floor', min: 0, max: 200 },
  { name: 'floor companion total', Field: FloorGroupField, key: 'floor', schema: 'apartment', id: 'total_floors', patchKey: 'total_floors', min: 1, max: 200 },
]
const sent = (onChange: ReturnType<typeof vi.fn>, key: keyof FormValues) => onChange.mock.calls.map((c) => (c[0] as Record<string, unknown>)[key as string])

/** A number field the way the form holds it: the value lives in the parent, as in `ListingFormShell` (the mock `onChange` of `mount` keeps none). */
function StatefulNumber() {
  const [value, setValue] = useState<number | undefined>(undefined)
  return (
    <>
      <NumberTextInput id="stateful-number" label="stateful" placeholder="—" value={value} onChange={setValue} />
      <output data-testid="held">{String(value)}</output>
    </>
  )
}

describe('[AC45] the number fields are Mantine NumberInputs with their own step controls (Review 6 F42, O957-20)', () => {
  it.each(NUMBER_CASES)('$name: is a Mantine NumberInput with an up and a down control, its label, id and placeholder, and no native arrows', ({ Field, key, schema, id }) => {
    mount(Field, key, { schema })
    const input = numberInput(id)
    expect(input.className, 'a Mantine NumberInput').toContain('mantine-NumberInput-input')
    expect(input.type, 'not a native number input: the browser draws no arrows of its own').not.toBe('number')
    expect(input.hasAttribute('data-native-steppers'), 'the native-arrows attribute left').toBe(false)
    expect(input.getAttribute('placeholder'), 'the placeholder').toBeTruthy()
    const wrapper = input.closest('.mantine-NumberInput-wrapper')
    expect(wrapper, 'the input sits in the NumberInput wrapper the stylesheet addresses').not.toBeNull()
    const controls = wrapper!.querySelector('.mantine-NumberInput-controls')
    expect(controls, 'the step controls').not.toBeNull()
    expect([...controls!.querySelectorAll('[data-direction]')].map((c) => c.getAttribute('data-direction'))).toEqual(['up', 'down'])
    expect(document.querySelector(`label[for="${id}"]`), 'the label is associated with the control').not.toBeNull()
  })

  it.each(NUMBER_CASES)('$name: ArrowUp adds one and ArrowDown takes one', ({ Field, key, schema, id, patchKey }) => {
    const up = mount(Field, key, { schema, values: { [patchKey]: 4 } as Partial<FormValues> })
    fireEvent.keyDown(numberInput(id), { key: 'ArrowUp' })
    expect(sent(up, patchKey)).toEqual([5])
    cleanup()
    const down = mount(Field, key, { schema, values: { [patchKey]: 4 } as Partial<FormValues> })
    fireEvent.keyDown(numberInput(id), { key: 'ArrowDown' })
    expect(sent(down, patchKey)).toEqual([3])
  })

  it('the stepping stops at the bounds of the field (max 200 and min 1 of the building floors)', () => {
    const top = mount(BuildingFloorsField, 'building_floors', { schema: 'house', values: { total_floors: 200 } })
    fireEvent.keyDown(numberInput('total_floors'), { key: 'ArrowUp' })
    expect(sent(top, 'total_floors').every((v) => v === 200), 'ArrowUp at max').toBe(true)
    cleanup()
    const bottom = mount(BuildingFloorsField, 'building_floors', { schema: 'house', values: { total_floors: 1 } })
    fireEvent.keyDown(numberInput('total_floors'), { key: 'ArrowDown' })
    expect(sent(bottom, 'total_floors').every((v) => v === 1), 'ArrowDown at min').toBe(true)
  })

  it('300 typed in a field with max 200 is sent as 300: nothing is clamped, the validation decides', () => {
    const onChange = mount(BuildingFloorsField, 'building_floors', { schema: 'house' })
    fireEvent.change(numberInput('total_floors'), { target: { value: '300' } })
    fireEvent.blur(numberInput('total_floors'))
    expect(sent(onChange, 'total_floors')).toEqual([300])
  })

  it('a minus sign can be typed before the digits: the box keeps "-" while the form holds no number yet, then "-2" is sent as -2', () => {
    render(<Harness><StatefulNumber /></Harness>)
    const input = numberInput('stateful-number')
    const held = () => screen.getByTestId('held').textContent
    fireEvent.change(input, { target: { value: '-' } })
    expect(input.value, 'the minus is not erased by the parent\'s undefined').toBe('-')
    expect(held(), 'the form holds no number for a lone minus').toBe('undefined')
    fireEvent.change(input, { target: { value: '-2' } })
    expect(input.value).toBe('-2')
    expect(held(), 'the form holds -2').toBe('-2')
    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')
    expect(held()).toBe('undefined')
  })

  it.each(NUMBER_CASES)('$name: a typed value outside the bounds is sent unchanged (the validation decides, as on main)', ({ Field, key, schema, id, patchKey, max }) => {
    const outside = (max ?? 100) + 40
    const onChange = mount(Field, key, { schema })
    fireEvent.change(numberInput(id), { target: { value: String(outside) } })
    fireEvent.blur(numberInput(id))
    expect(sent(onChange, patchKey)).toEqual([outside])
  })

  it.each(NUMBER_CASES)('$name: an emptied box sends undefined', ({ Field, key, schema, id, patchKey }) => {
    const onChange = mount(Field, key, { schema, values: { [patchKey]: 4 } as Partial<FormValues> })
    fireEvent.change(numberInput(id), { target: { value: '' } })
    expect(onChange).toHaveBeenCalled()
    expect(sent(onChange, patchKey).at(-1)).toBeUndefined()
  })

  it('the floor sends a typed -1 unchanged and the net area a typed decimal (the field refuses nothing: `validateListingForm` refuses a negative floor of a type without underground floors)', () => {
    const plain = mount(FloorGroupField, 'floor', { schema: 'apartment' })
    fireEvent.change(numberInput('floor'), { target: { value: '-1' } })
    expect(sent(plain, 'floor').at(-1)).toBe(-1)
    cleanup()
    const area = mount(AreaPairField, 'area', { schema: 'apartment' })
    fireEvent.change(numberInput('area_net'), { target: { value: '85.5' } })
    expect(sent(area, 'area_net').at(-1)).toBe(85.5)
  })

  it('input-chrome.css hides the NumberInput controls at rest, shows them on hover only under (hover: hover) and on focus on every device, and holds no native-arrows rule', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/design-system/mantine/input-chrome.css'), 'utf8')
    interface Found { selector: string; media: string | null; decls: Record<string, string> }
    const found: Found[] = []
    postcss.parse(css).walkRules((rule) => {
      if (!rule.selector.includes('.mantine-NumberInput-controls')) return
      const parent = rule.parent
      const media = parent && parent.type === 'atrule' ? `${(parent as postcss.AtRule).name} ${(parent as postcss.AtRule).params}` : null
      const decls: Record<string, string> = {}
      rule.walkDecls((d) => { decls[d.prop] = d.value })
      found.push({ selector: rule.selector, media, decls })
    })
    const rest = found.filter((r) => !/:hover|:focus-within/.test(r.selector))
    expect(rest.length, 'one rule for the controls at rest').toBe(1)
    expect(rest[0].media, 'at rest on every device').toBeNull()
    expect(rest[0].decls.visibility, 'hidden at rest').toBe('hidden')

    const hover = found.filter((r) => r.selector.includes(':hover'))
    expect(hover.length, 'a hover rule').toBeGreaterThan(0)
    for (const r of hover) {
      expect(r.media, `${r.selector}: hover only where the device hovers`).toBe('media (hover: hover)')
      expect(r.decls.visibility, `${r.selector}: shown`).toBe('visible')
    }

    const focus = found.filter((r) => r.selector.includes(':focus-within'))
    expect(focus.length, 'a focus rule').toBeGreaterThan(0)
    for (const r of focus) {
      expect(r.media, `${r.selector}: focus on every device, outside the hover media query`).toBeNull()
      expect(r.decls.visibility, `${r.selector}: shown`).toBe('visible')
    }

    expect(css, 'the native-arrows attribute left').not.toContain('data-native-steppers')
    expect(css, 'the Firefox native number appearance left').not.toContain('number-input')
  })
})

// ── Task 957 Revision 8 (R8-1, AC46; Review 8 F43): a negative number can be typed on a phone ───────────────────────────────────────────────────────────────────────────────────────────────────
// Mantine's `NumberInput` asks for `inputmode="decimal"`, whose phone keypad has no minus key. The two fields that take a negative number (the floor of a multi-storey building, the underground parking
// floor) ask for `inputmode="text"`; every other field keeps `decimal`. A browser sets no attribute in jsdom's keypad, so the attribute is what is proven; the owner types both on an iPhone.
describe('[AC46] a negative number can be typed on a phone (Review 8 F43)', () => {
  it('the parking floor (-10 to -1) and the floor of a multi-storey building (min below 0) render inputmode="text"', () => {
    mount(ParkingField, 'parking', { values: { parking_type: 'underground', parking_floor: -3 } })
    expect(numberInput('parking_floor').getAttribute('inputmode'), 'the parking floor').toBe('text')
    cleanup()
    mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: true, floor: -1 } })
    expect(numberInput('floor').getAttribute('inputmode'), 'the floor of a multi-storey building').toBe('text')
    expect(numberInput('total_floors')?.getAttribute('inputmode') ?? 'decimal', 'its companion total (min 1) keeps decimal').toBe('decimal')
  })

  it.each(NUMBER_CASES)('$name: a field whose min is 0 or more, or unset, renders inputmode="decimal"', ({ Field, key, schema, id }) => {
    mount(Field, key, { schema })
    expect(numberInput(id).getAttribute('inputmode')).toBe('decimal')
  })

  it('a garage with the multi-storey box off shows no floor box at all (no negative number can be asked for)', () => {
    mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: false } })
    expect(numberInput('floor')).toBeNull()
  })

  it('typing "-2" into the floor of a multi-storey building reaches onChange as -2', () => {
    const onChange = mount(FloorGroupField, 'floor', { schema: 'garage', values: { multi_storey_building: true } })
    fireEvent.change(numberInput('floor'), { target: { value: '-2' } })
    expect(sent(onChange, 'floor').at(-1)).toBe(-2)
  })
})

const group = (name: string) => screen.getByRole('group', { name })
const choice = (name: string, label: string) => within(group(name)).getByRole('button', { name: label })

describe('choice fields', () => {
  it('[AC18] rooms: the group is labelled; a click sends a NUMBER, a re-click clears it, "5" is shown as "5+"', () => {
    const onChange = mount(RoomsSelectorField, 'rooms')
    fireEvent.click(choice(L.rooms, '3'))
    expect(onChange).toHaveBeenLastCalledWith({ rooms: 3 })
    expect(typeof onChange.mock.calls[0][0].rooms).toBe('number')
    expect(within(group(L.rooms)).getByRole('button', { name: '5+' })).toBeTruthy()
    fireEvent.click(choice(L.rooms, '5+'))
    expect(onChange).toHaveBeenLastCalledWith({ rooms: 5 })
    cleanup()
    const again = mount(RoomsSelectorField, 'rooms', { values: { rooms: 3 } })
    fireEvent.click(choice(L.rooms, '3'))
    expect(again).toHaveBeenLastCalledWith({ rooms: undefined })
  })

  it('[AC18] button group (heating): a click sets the value, a re-click clears it to undefined', () => {
    const onChange = mount(ButtonGroupField, 'heating')
    fireEvent.click(choice(L.heating_label, L.heating_gas))
    expect(onChange).toHaveBeenLastCalledWith({ heating: 'gas' })
    cleanup()
    const again = mount(ButtonGroupField, 'heating', { values: { heating: 'gas' } })
    fireEvent.click(choice(L.heating_label, L.heating_gas))
    expect(again).toHaveBeenLastCalledWith({ heating: undefined })
  })

  it('[AC18] button group: wall type and offer type are labelled with their own keys', () => {
    mount(ButtonGroupField, 'wall_type')
    expect(group(L.wall_type_label)).toBeTruthy()
    cleanup()
    mount(ButtonGroupField, 'offer_type')
    expect(group(L.offer_type)).toBeTruthy()
  })

  it('[AC18] enum selector (condition): a click sets, a re-click clears, the error shows', () => {
    const onChange = mount(EnumSelectorField, 'condition', { errors: { condition: 'E-condition' } })
    fireEvent.click(choice(L.condition_label, L.condition_good))
    expect(onChange).toHaveBeenLastCalledWith({ condition: 'good' })
    expect(screen.getByText('E-condition')).toBeTruthy()
    cleanup()
    const again = mount(EnumSelectorField, 'condition', { values: { condition: 'good' } })
    fireEvent.click(choice(L.condition_label, L.condition_good))
    expect(again).toHaveBeenLastCalledWith({ condition: undefined })
  })

  it('[AC18] enum selector on a land type is labelled with its own key', () => {
    mount(EnumSelectorField, 'land_legal_status', { schema: 'land' })
    expect(group(L.land_legal_status)).toBeTruthy()
  })

  it('[AC18] multi toggle (purchase conditions): add, add, remove one, remove the last -> undefined', () => {
    const onChange = mount(MultiToggleField, 'purchase_conditions', { values: { purchase_conditions: ['mortgage'] } })
    fireEvent.click(choice(L.purchase_conditions, L.purchase_negotiable))
    expect(onChange).toHaveBeenLastCalledWith({ purchase_conditions: ['mortgage', 'negotiable'] })
    fireEvent.click(choice(L.purchase_conditions, L.purchase_mortgage))
    expect(onChange).toHaveBeenLastCalledWith({ purchase_conditions: undefined })
    cleanup()
    const two = mount(MultiToggleField, 'purchase_conditions', { values: { purchase_conditions: ['mortgage', 'negotiable'] } })
    fireEvent.click(choice(L.purchase_conditions, L.purchase_mortgage))
    expect(two).toHaveBeenLastCalledWith({ purchase_conditions: ['negotiable'] })
  })
})

// Task 957 Revision 3 (owner decision O1001-2, 2026-11-21): the parking field
describe('parking', () => {
  it('the kinds are a labelled choice with nothing chosen by default; no floor shows until an underground parking is chosen', () => {
    mount(ParkingField, 'parking')
    const chips = within(group(L.parking_label))
    expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual([L.parking_underground, L.parking_private_street, L.parking_city])
    for (const b of chips.getAllByRole('button')) expect(b.getAttribute('data-variant')).toBe('default')
    expect(document.getElementById('parking_floor')).toBeNull()
  })

  it('a click sends the kind, a re-click clears it; the other kinds send no floor', () => {
    const onChange = mount(ParkingField, 'parking')
    fireEvent.click(choice(L.parking_label, L.parking_city))
    expect(onChange).toHaveBeenLastCalledWith({ parking_type: 'city', parking_floor: undefined })
    fireEvent.click(choice(L.parking_label, L.parking_underground))
    expect(onChange).toHaveBeenLastCalledWith({ parking_type: 'underground' })
    cleanup()
    const again = mount(ParkingField, 'parking', { values: { parking_type: 'city' } })
    fireEvent.click(choice(L.parking_label, L.parking_city))
    expect(again).toHaveBeenLastCalledWith({ parking_type: undefined, parking_floor: undefined })
  })

  it('an underground parking shows its floor (-10 to -1), with the error under it, and the typed floor is sent', () => {
    const onChange = mount(ParkingField, 'parking', { values: { parking_type: 'underground', parking_floor: -3 }, errors: { parking_floor: 'E-floor' } })
    const input = document.getElementById('parking_floor') as HTMLInputElement
    expect(input.className, 'a Mantine NumberInput (O957-20)').toContain('mantine-NumberInput-input')
    expect(screen.getByLabelText(L.parking_floor)).toBe(input)
    expect(screen.getByText('E-floor')).toBeTruthy()
    fireEvent.change(input, { target: { value: '-2' } })
    expect(onChange).toHaveBeenLastCalledWith({ parking_floor: -2 })
    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ parking_floor: undefined })
    // the floor of an underground parking is -10 to -1: the stepping stops there
    expectBounds(ParkingField, 'parking', 'parking_floor', { min: -10, max: -1 }, { values: { parking_type: 'underground' } })
  })

  it('a form that is being saved disables the kinds and the floor', () => {
    mount(ParkingField, 'parking', { values: { parking_type: 'underground' }, disabled: true })
    for (const b of within(group(L.parking_label)).getAllByRole('button')) expect((b as HTMLButtonElement).disabled).toBe(true)
    expect((document.getElementById('parking_floor') as HTMLInputElement).disabled).toBe(true)
  })

  it('the section shows the field for an apartment and not for land', () => {
    render(<Harness><DynamicFieldSection schema={getSchema('apartment')} formValues={{ ...BASE, multi_storey_building: false }} errors={{}} onChange={vi.fn()} /></Harness>)
    expect(screen.getByRole('group', { name: L.parking_label })).toBeTruthy()
    cleanup()
    render(<Harness><DynamicFieldSection schema={getSchema('land')} formValues={{ ...BASE, property_type: 'land', multi_storey_building: false }} errors={{}} onChange={vi.fn()} /></Harness>)
    expect(screen.queryByRole('group', { name: L.parking_label })).toBeNull()
  })
})

describe('year built', () => {
  it('[AC18] the label shows and the combobox is named, and picking a year patches year_built', () => {
    const onChange = mount(YearComboboxField, 'year_built')
    expect(screen.getByText(L.year_built)).toBeTruthy()
    const input = screen.getByRole('textbox', { name: L.year_built_placeholder }) as HTMLInputElement
    fireEvent.change(input, { target: { value: '2020' } })
    expect(onChange).toHaveBeenLastCalledWith({ year_built: 2020 })
  })
})

describe('disabled while the form is saved (R2-7)', () => {
  it('[AC23] every field control is disabled when the section is disabled', () => {
    const onChange = vi.fn()
    const schema = getSchema('apartment')
    const { container } = render(
      <Harness>
        <DynamicFieldSection schema={schema} formValues={{ ...BASE, multi_storey_building: false }} errors={{}} onChange={onChange} disabled />
      </Harness>,
    )
    const controls = [...container.querySelectorAll<HTMLElement>('input, button, textarea, select')]
    expect(controls.length).toBeGreaterThan(20)
    const enabled = controls.filter((el) => !(el as HTMLInputElement).disabled && el.getAttribute('aria-disabled') !== 'true' && el.getAttribute('data-disabled') !== 'true')
    expect(enabled.map((el) => el.outerHTML.slice(0, 120))).toEqual([])
  })

  it('[AC23] an enabled section leaves them enabled (the check above is not vacuous)', () => {
    const { container } = render(
      <Harness>
        <DynamicFieldSection schema={getSchema('apartment')} formValues={{ ...BASE, multi_storey_building: false }} errors={{}} onChange={vi.fn()} />
      </Harness>,
    )
    const controls = [...container.querySelectorAll<HTMLElement>('input, button')]
    expect(controls.some((el) => !(el as HTMLInputElement).disabled)).toBe(true)
  })
})

describe('DynamicFieldSection layout', () => {
  it('[AC18] renders no filter-only field and no field owned by another; the grid group holds bedrooms, bathrooms and toilets', () => {
    render(
      <Harness>
        <DynamicFieldSection schema={getSchema('apartment')} formValues={{ ...BASE, multi_storey_building: false }} errors={{}} onChange={vi.fn()} />
      </Harness>,
    )
    for (const label of [L.bedrooms, L.bathrooms, L.toilets]) expect(screen.getByLabelText(label)).toBeTruthy()
    expect(screen.getAllByLabelText(messages.common.floors_total_range)).toHaveLength(1)
  })
})

// ── Task 957 Revision 10 (R10-1, AC51; Review 10 F49): a number field at its lower bound does not fade ──────────────────────────────────────────────────────────────────────────────────────────
// Mantine disables the down control at the lower bound; a root rule that fades on any `:disabled` descendant (as the `TextInput` one, whose only descendant that can be disabled is the field) fades the
// whole field and its label. The root fades only when the FIELD is disabled.
describe('[AC51] a number field at its lower bound is not faded (Review 10 F49)', () => {
  /** Every selector of `input-chrome.css` that fades a NumberInput root (a rule on `.mantine-NumberInput-root` declaring `opacity`). */
  function fadeSelectors(): string[] {
    const css = readFileSync(path.join(process.cwd(), 'src/design-system/mantine/input-chrome.css'), 'utf8')
    const found: string[] = []
    postcss.parse(css).walkRules((rule) => {
      let fades = false
      rule.walkDecls('opacity', () => { fades = true })
      if (fades) found.push(...rule.selectors.filter((selector) => selector.includes('.mantine-NumberInput-root')))
    })
    return found
  }

  it('bedrooms at 0 (min 0): the down control is disabled, the field is not, and the root matches no fade selector', () => {
    mount(NumInputField, 'bedrooms', { values: { bedrooms: 0 } })
    const input = numberInput('bedrooms')
    const root = input.closest('.mantine-NumberInput-root') as HTMLElement
    expect(root, 'the NumberInput root').not.toBeNull()
    expect(root.querySelector('.mantine-NumberInput-control[data-direction="down"]')?.hasAttribute('disabled'), 'the down control is disabled at the bound').toBe(true)
    expect(input.disabled, 'the field itself is enabled').toBe(false)
    const selectors = fadeSelectors()
    expect(selectors.length, 'the fade rule exists').toBeGreaterThan(0)
    for (const selector of selectors) expect(root.matches(selector), selector).toBe(false)
  })

  it('a disabled field still fades its root (the check above is not vacuous)', () => {
    mount(NumInputField, 'bedrooms', { values: { bedrooms: 3 }, disabled: true })
    const root = numberInput('bedrooms').closest('.mantine-NumberInput-root') as HTMLElement
    expect(numberInput('bedrooms').disabled).toBe(true)
    expect(fadeSelectors().some((selector) => root.matches(selector)), 'a selector of the fade rule matches a disabled field').toBe(true)
  })
})

// ── Task 957 Revision 10 (R10-3, AC53; Review 10 F51): a step from an empty field goes as `main`'s <input type="number"> did ─────────────────────────────────────────────────────────────────────
// `main` steps an empty field as from 0 by one step and then clamps: up gives clamp(1, min, max), down gives clamp(-1, min, max). Mantine gives clamp(0, min, max) both ways, so `NumberTextInput` corrects
// the first step from an empty field from the direction that was pressed (the arrow key or the control).
describe('[AC53] the first step from an empty field is as on main (Review 10 F51)', () => {
  const press = (control: 'up' | 'down') => {
    const element = document.querySelector(`.mantine-NumberInput-control[data-direction="${control}"]`) as HTMLElement
    fireEvent.pointerDown(element)
    fireEvent.pointerUp(element)
  }
  const last = (onChange: ReturnType<typeof vi.fn>, key: keyof FormValues) => sent(onChange, key).at(-1)

  it.each([
    { name: 'bedrooms (min 0)', Field: NumInputField, key: 'bedrooms' as ListingField, schema: 'apartment', id: 'bedrooms', up: 1, down: 0 },
    { name: 'total_floors (min 1)', Field: BuildingFloorsField, key: 'building_floors' as ListingField, schema: 'house', id: 'total_floors', up: 1, down: 1 },
  ])('$name: from empty ArrowUp and the up control give $up, ArrowDown and the down control give $down', ({ Field, key, schema, id, up, down }) => {
    const id_ = id as keyof FormValues
    for (const how of ['key', 'control'] as const) {
      cleanup()
      const upSent = mount(Field, key, { schema })
      if (how === 'key') fireEvent.keyDown(numberInput(id), { key: 'ArrowUp' }); else press('up')
      expect(last(upSent, id_), `${how} up`).toBe(up)
      cleanup()
      const downSent = mount(Field, key, { schema })
      if (how === 'key') fireEvent.keyDown(numberInput(id), { key: 'ArrowDown' }); else press('down')
      expect(last(downSent, id_), `${how} down`).toBe(down)
    }
  })

  it('a field without a minimum: from empty up gives 1 and down gives -1, as the native field did', () => {
    for (const how of ['key', 'control'] as const) {
      cleanup()
      render(<Harness><StatefulNumber /></Harness>)
      if (how === 'key') fireEvent.keyDown(numberInput('stateful-number'), { key: 'ArrowUp' }); else press('up')
      expect(screen.getByTestId('held').textContent, `${how} up`).toBe('1')
      cleanup()
      render(<Harness><StatefulNumber /></Harness>)
      if (how === 'key') fireEvent.keyDown(numberInput('stateful-number'), { key: 'ArrowDown' }); else press('down')
      expect(screen.getByTestId('held').textContent, `${how} down`).toBe('-1')
    }
  })

  it('the parking floor (-10 to -1) gives -1 both ways from empty', () => {
    for (const how of ['key', 'control'] as const) {
      for (const direction of ['up', 'down'] as const) {
        cleanup()
        const onChange = mount(ParkingField, 'parking', { values: { parking_type: 'underground' } })
        if (how === 'key') fireEvent.keyDown(numberInput('parking_floor'), { key: direction === 'up' ? 'ArrowUp' : 'ArrowDown' }); else press(direction)
        expect(last(onChange, 'parking_floor'), `${how} ${direction}`).toBe(-1)
      }
    }
  })

  it('a filled field steps by one (the control too), and an emptied field stays empty', () => {
    const onChange = mount(NumInputField, 'bedrooms', { values: { bedrooms: 3 } })
    press('up')
    expect(last(onChange, 'bedrooms')).toBe(4)
    cleanup()
    const down = mount(NumInputField, 'bedrooms', { values: { bedrooms: 3 } })
    press('down')
    expect(last(down, 'bedrooms')).toBe(2)
    cleanup()
    const emptied = mount(NumInputField, 'bedrooms', { values: { bedrooms: 3 } })
    fireEvent.change(numberInput('bedrooms'), { target: { value: '' } })
    expect(last(emptied, 'bedrooms')).toBeUndefined()
  })
})
