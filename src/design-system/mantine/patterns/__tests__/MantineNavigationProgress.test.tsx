/**
 * Task 1213: the thin line at the top of the window while the next page is on its way. The router calls `onRouterTransitionStart` inside its own `startTransition`
 * (`node_modules/next/dist/client/components/sequential-router-queue.js:77-90`); the test stands in for that router with a `startTransition` that sends the event and waits
 * for an answer it controls. Fake timers; `MantineProvider` without `env="test"`, because that value drops the delay and the fade.
 */
import React, { startTransition } from 'react'
import { MantineProvider } from '@mantine/core'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { MantineRootProvider } from '@/design-system/mantine/MantineRootProvider'
import { NAVIGATION_START_EVENT } from '@/lib/navigation/navigationStart'
import { MantineNavigationProgress, MantineNavigationProgressBar } from '../MantineNavigationProgress'

const LINE = '[data-testid="navigation-progress"]'
const line = () => document.body.querySelector<HTMLElement>(LINE)
const lines = () => document.body.querySelectorAll<HTMLElement>(LINE)

function stubMatchMedia(reduce: boolean) {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)', media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
}

/** An answer of the server that the test ends when it chooses */
function answer() {
  let end!: () => void
  const promise = new Promise<void>((resolve) => { end = resolve })
  return { promise, end }
}

/** What the router does: a transition that hears of the navigation first and then waits for the server */
function navigate(reply: Promise<void>) {
  startTransition(async () => {
    window.dispatchEvent(new Event(NAVIGATION_START_EVENT))
    await reply
  })
}

async function pass(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

async function start(reply: Promise<void>) {
  await act(async () => { navigate(reply) })
}

async function finish(reply: { end: () => void }) {
  await act(async () => { reply.end() })
}

function mount(node: React.ReactElement) {
  return render(<MantineProvider theme={theme}>{node}</MantineProvider>)
}

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  stubMatchMedia(false)
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  errors.mockRestore()
})

describe('MantineNavigationProgress', () => {
  it('[AC1] at rest there is no element, so nothing lies over the page', () => {
    mount(<MantineNavigationProgress />)
    expect(lines()).toHaveLength(0)
  })

  it('[AC1] a navigation that takes long shows the line after the delay, hidden from assistive technology, and the line goes away when the transition ends', async () => {
    mount(<MantineNavigationProgress />)
    const reply = answer()
    await start(reply.promise)
    await pass(90)
    expect(line()).toBeNull()

    await pass(300)
    expect(line()).not.toBeNull()
    expect(line()?.getAttribute('aria-hidden')).toBe('true')
    expect(line()?.style.opacity).toBe('1')

    await finish(reply)
    await pass(300)
    expect(line()).toBeNull()
    expect(errors).not.toHaveBeenCalled()
  })

  it('[AC2] a fast navigation shows nothing: at no step is the line visible, and the event was sent', async () => {
    const heard = vi.fn()
    window.addEventListener(NAVIGATION_START_EVENT, heard)
    mount(<MantineNavigationProgress />)
    const reply = answer()
    await start(reply.promise)
    expect(heard).toHaveBeenCalledTimes(1)
    window.removeEventListener(NAVIGATION_START_EVENT, heard)

    await pass(60)
    await finish(reply)
    for (let step = 0; step < 30; step += 1) {
      await pass(20)
      const now = line()
      expect(now === null || now.style.opacity === '0').toBe(true)
    }
    expect(line()).toBeNull()
    expect(errors).not.toHaveBeenCalled()
  })

  it('[AC3] two navigations end with the last one: the line stays when the first ends and goes when the second ends', async () => {
    mount(<MantineNavigationProgress />)
    const first = answer()
    const second = answer()
    await start(first.promise)
    await start(second.promise)
    await pass(400)
    expect(line()?.style.opacity).toBe('1')

    await finish(first)
    await pass(300)
    expect(line()?.style.opacity).toBe('1')

    await finish(second)
    await pass(300)
    expect(line()).toBeNull()
    expect(errors).not.toHaveBeenCalled()
  })

  it('[AC4] with reduced motion the stripes stand still; without it they move', async () => {
    stubMatchMedia(true)
    const still = render(<MantineProvider theme={theme}><MantineNavigationProgressBar visible /></MantineProvider>)
    await pass(400)
    const stripes = document.body.querySelector(`${LINE} [role="progressbar"]`)
    expect(stripes?.hasAttribute('data-striped')).toBe(true)
    expect(stripes?.hasAttribute('data-animated')).toBe(false)
    still.unmount()

    stubMatchMedia(false)
    render(<MantineProvider theme={theme}><MantineNavigationProgressBar visible /></MantineProvider>)
    await pass(400)
    expect(document.body.querySelector(`${LINE} [role="progressbar"]`)?.hasAttribute('data-animated')).toBe(true)
  })

  it('[AC6] the root provider holds exactly one line over the page, and the page stays', async () => {
    render(<MantineRootProvider closeLabel="Close"><main data-testid="page">the page</main></MantineRootProvider>)
    const reply = answer()
    await start(reply.promise)
    await pass(400)
    expect(lines()).toHaveLength(1)
    expect(document.body.querySelector('[data-testid="page"]')).not.toBeNull()
    await finish(reply)
    await pass(300)
    expect(lines()).toHaveLength(0)
  })
})
