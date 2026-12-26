/**
 * Task 994 Revision 2 (R2-1, F7) and Revision 3: the logo of the add-company modal takes the avatar's pick and crop flow in a field of its own (`CompanyLogoField`): any image
 * within the avatar's source limits is picked, cropped in `AvatarCropModal` to a PNG of at most 256 x 256, shown as the preview in a rounded-square tile, replaced or
 * removed, and the confirmed crop is the `logo` of the request.
 * The REAL `CabinetCompanyField`, `AddCompanyModalView`, `CompanyLogoField`, `CompanyLogoFieldView`, `useAdminAvatarUpload` and `AvatarCropModal` render. The doubles are what
 * jsdom lacks (image decoding, the canvas, `URL.createObjectURL`), the cropper's own measuring (`react-easy-crop`), the city control, the actions, the router and the toast.
 * The last case is the guard of the unchanged avatar: `AvatarCropModal` with no output type still crops to JPEG.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../../messages/en.json'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  toBlobCalls: [] as Array<{ type: string | undefined; width: number; height: number }>,
  drawImage: vi.fn(),
}))

vi.mock('@/modules/cabinet/actions/agent', () => ({ upgradeToAgent: vi.fn(), setCabinetCompany: vi.fn() }))
vi.mock('@/modules/admin/actions', () => ({ removeUserAvatar: vi.fn() }))
vi.mock('@/modules/companies/hooks/useCompanies', () => ({ useCompanies: () => ({ companies: [], loading: false, refetch: vi.fn() }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/shared/LocationCombobox', () => ({
  LocationCombobox: ({ placeholder, onChange }: { placeholder?: string; onChange: (id: string | null) => void }) => (
    <input aria-label={placeholder} onChange={e => onChange(e.target.value || null)} />
  ),
}))
// the cropper measures the image in a browser; here it reports a crop area at once, as it does after the image has loaded
vi.mock('react-easy-crop', async () => {
  const { useEffect } = await import('react')
  function CropperDouble({ onCropComplete }: { onCropComplete: (a: unknown, b: unknown) => void }) {
    useEffect(() => { onCropComplete({ x: 0, y: 0, width: 400, height: 400 }, { x: 0, y: 0, width: 400, height: 400 }) }, [onCropComplete])
    return <div data-testid="cropper" />
  }
  return { default: CropperDouble }
})

import { CabinetCompanyField } from '../CabinetCompanyField'
import { AdminUserAvatarField } from '@/components/admin/AdminUserAvatarField'

const t = messages.cabinet
const common = messages.common
const CITIES = [{ id: 1, name_al: 'Tiranë', region_id: 10 }]

beforeEach(() => {
  mocks.toBlobCalls.length = 0
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
  vi.stubGlobal('fetch', mocks.fetch)
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ id: 'company-new', status: 'active' }) })
  // a 600 x 400 source: larger than the route's 256 on a side, so only the crop can make it fit
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 600
    naturalHeight = 400
    set src(_value: string) { queueMicrotask(() => this.onload?.()) }
  })
  URL.createObjectURL = vi.fn(() => 'blob:fixture')
  URL.revokeObjectURL = vi.fn()
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: mocks.drawImage })) as never
  HTMLCanvasElement.prototype.toBlob = function toBlob(this: HTMLCanvasElement, callback: BlobCallback, type?: string) {
    mocks.toBlobCalls.push({ type, width: this.width, height: this.height })
    callback(new Blob(['pixels'], { type: type ?? 'image/png' }))
  }
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })

function renderWith(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider theme={theme}>{node}</MantineProvider>
    </NextIntlClientProvider>,
  )
}

async function openAdd() {
  renderWith(<CabinetCompanyField companyId={null} cities={CITIES} />)
  fireEvent.click(screen.getByRole('button', { name: t.company_add }))
  return await screen.findByRole('dialog')
}

const SOURCE = () => new File([new Uint8Array(2048)], 'wide-logo.png', { type: 'image/png' })

function pickSource(dialog: HTMLElement) {
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')
  expect(input, 'the logo field has a file input').toBeTruthy()
  fireEvent.change(input!, { target: { files: [SOURCE()] } })
}

async function cropAndSave() {
  const area = await screen.findByRole('application', { name: common.aria_avatar_crop })
  const cropDialog = area.closest<HTMLElement>('[role="dialog"]')!
  fireEvent.click(await within(cropDialog).findByRole('button', { name: common.save }))
  await waitFor(() => expect(screen.queryByRole('application', { name: common.aria_avatar_crop })).toBeNull())
}

describe('the add-company modal takes its logo through the avatar crop flow (Task 994 Revision 2, R2-1)', () => {
  it('a 600 x 400 source opens the crop modal, and the confirmed crop is the `logo` of the request, a PNG of at most 256 x 256', async () => {
    const dialog = await openAdd()
    pickSource(dialog)
    await cropAndSave()

    expect(mocks.toBlobCalls.length, 'the crop wrote one image').toBe(1)
    expect(mocks.toBlobCalls[0].type, 'a logo keeps its transparency: PNG, never JPEG (S35)').toBe('image/png')
    expect(mocks.toBlobCalls[0].width).toBeLessThanOrEqual(256)
    expect(mocks.toBlobCalls[0].height).toBeLessThanOrEqual(256)

    fireEvent.change(within(dialog).getByLabelText(t.company_add_name), { target: { value: 'Nova Homes' } })
    fireEvent.change(within(dialog).getByLabelText(t.company_add_city), { target: { value: '1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.company_add_submit }))
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))

    const body = (mocks.fetch.mock.calls[0][1] as { body: FormData }).body
    const logo = body.get('logo') as File
    expect(logo, 'the request carries the cropped file').toBeInstanceOf(File)
    expect(logo.type).toBe('image/png')
    expect(logo.size, 'it is the crop, not the 2 KB source').toBe(new Blob(['pixels']).size)
    expect(logo.name, 'the server reads the file by its field name; the name is a constant').not.toBe('wide-logo.png')
  })

  it('a source below the avatar limit is refused under the field and the crop modal stays closed', async () => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      naturalWidth = 100
      naturalHeight = 100
      set src(_value: string) { queueMicrotask(() => this.onload?.()) }
    })
    const dialog = await openAdd()
    pickSource(dialog)
    expect(await within(dialog).findByText(t.avatar_error_too_small)).toBeTruthy()
    expect(screen.queryByRole('application', { name: common.aria_avatar_crop })).toBeNull()
  })

  it('removing the cropped logo makes the form refuse with the logo error and send nothing', async () => {
    const dialog = await openAdd()
    pickSource(dialog)
    await cropAndSave()
    fireEvent.click(within(dialog).getByRole('button', { name: t.avatar_remove }))
    fireEvent.change(within(dialog).getByLabelText(t.company_add_name), { target: { value: 'Nova Homes' } })
    fireEvent.change(within(dialog).getByLabelText(t.company_add_city), { target: { value: '1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.company_add_submit }))
    expect(await within(dialog).findByText(t.company_error_logo_required)).toBeTruthy()
    expect(mocks.fetch, 'nothing is sent without a logo').not.toHaveBeenCalled()
  })

  it('the logo field names itself a logo, not an avatar or a photo', async () => {
    const dialog = await openAdd()
    expect(within(dialog).getByText(t.company_add_logo)).toBeTruthy()
    expect(within(dialog).queryByText(/avatar/i)).toBeNull()
    expect(within(dialog).queryByText(/256 × 256/)).toBeNull()
    expect(t.company_add_logo_hint, 'the person no longer prepares the size').not.toMatch(/256/)
  })

  it('the logo error stands under the logo row at the theme spacing step `tight` (4px), the distance the name error keeps under its input (Task 994 Revision 3, R3-4, F10)', async () => {
    const dialog = await openAdd()
    fireEvent.change(within(dialog).getByLabelText(t.company_add_name), { target: { value: 'Nova Homes' } })
    fireEvent.change(within(dialog).getByLabelText(t.company_add_city), { target: { value: '1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.company_add_submit }))
    const error = await within(dialog).findByText(t.company_error_logo_required)
    const row = within(dialog).getByTestId('company-logo-field')
    expect(error.parentElement, 'the error and the row are siblings of one Stack').toBe(row.parentElement)
    expect(error.parentElement!.style.getPropertyValue('--stack-gap'), 'the gap is the theme token, not a local value').toBe('var(--mantine-spacing-tight)')
  })

  it('choosing a file has exactly one trigger: the empty field holds one button, the chosen field Replace and Remove (two different actions), and the tile is never a button', async () => {
    const dialog = await openAdd()
    const field = within(within(dialog).getByTestId('company-logo-field'))
    expect(field.getAllByRole('button').map(b => b.textContent), 'empty: one button, the one that opens the picker').toEqual([t.company_logo_pick])
    pickSource(dialog)
    await cropAndSave()
    expect(field.getAllByRole('button').map(b => b.textContent), 'chosen: Replace and Remove, no second picker trigger').toEqual([t.avatar_replace, t.avatar_remove])
  })

  it('while the request is in flight the logo controls are inert, so the preview cannot change under a sent body', async () => {
    mocks.fetch.mockReturnValue(new Promise(() => {}))
    const dialog = await openAdd()
    pickSource(dialog)
    await cropAndSave()
    fireEvent.change(within(dialog).getByLabelText(t.company_add_name), { target: { value: 'Nova Homes' } })
    fireEvent.change(within(dialog).getByLabelText(t.company_add_city), { target: { value: '1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.company_add_submit }))
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    const field = within(within(dialog).getByTestId('company-logo-field'))
    expect((field.getByRole('button', { name: t.avatar_replace }) as HTMLButtonElement).disabled).toBe(true)
    expect((field.getByRole('button', { name: t.avatar_remove }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('the avatar field is unchanged (Task 994 Revision 2, R2-1 guard; Revision 3 leaves it as `main` has it)', () => {
  it('create mode crops to JPEG and shows the avatar texts', async () => {
    const onBlobReady = vi.fn()
    renderWith(<AdminUserAvatarField userId={null} avatarUrl={null} mode="create" onAvatarChange={() => {}} onBlobReady={onBlobReady} />)
    expect(screen.getByRole('button', { name: t.avatar_upload })).toBeTruthy()
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    fireEvent.change(input, { target: { files: [SOURCE()] } })
    expect(await screen.findByText(t.avatar_crop_title)).toBeTruthy()
    const area = await screen.findByRole('application', { name: common.aria_avatar_crop })
    fireEvent.click(await within(area.closest<HTMLElement>('[role="dialog"]')!).findByRole('button', { name: common.save }))
    await waitFor(() => expect(onBlobReady).toHaveBeenCalledTimes(1))
    expect(mocks.toBlobCalls[0].type).toBe('image/jpeg')
    expect((onBlobReady.mock.calls[0][0] as Blob).type).toBe('image/jpeg')
  })
})
