import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { newKey, publicKey } from '../../../../lib/web-push.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { openPage, startCockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'
import type { Cockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'

const newPage = browserPages(chromium)
const phone = { width: 390, height: 844 }
const desktop = { width: 1440, height: 900 }
const endpoint = 'https://web.push.apple.com/stand-in'
const pushed: string[] = []
let home: string
let cockpit: Cockpit

beforeAll(async () => {
  home = await temp('ultimate-notify-')
  vi.stubEnv('HOME', home)
  const real = globalThis.fetch
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) return await real(input, init)
    pushed.push(url.href)
    return new Response(null, { status: 201 })
  })
  cockpit = await startCockpit(home)
})
afterAll(async () => {
  await cockpit?.close()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await removeTemp(home)
})

async function device(viewport: typeof phone) {
  const { page } = await openPage(cockpit, newPage, viewport)
  await page.context().grantPermissions(['notifications'], { origin: cockpit.url })
  const keys = {
    p256dh: publicKey(newKey()).toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  }
  await page.addInitScript(
    (given) => {
      const subscription = {
        endpoint: given.endpoint,
        toJSON: () => given,
        unsubscribe: async () => {
          localStorage.removeItem('stand-in')
          return true
        },
      }
      const manager = {
        getSubscription: async () => (localStorage.getItem('stand-in') ? subscription : null),
        subscribe: async () => {
          localStorage.setItem('stand-in', 'on')
          return subscription
        },
      }
      Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', {
        get: () => manager,
      })
    },
    { endpoint, keys },
  )
  await page.goto(`${cockpit.url}/#/my-app/agent`)
  return page
}

async function openNotifications(page: Page) {
  if (page.viewportSize()!.width < 720) await page.goto(`${cockpit.url}/#/my-app/lanes`)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Notifications' }).click()
}

const toggle = (page: Page) => page.getByRole('switch', { name: 'Notify this device' })

it('turns on, sends a test, and turns off again', async () => {
  const page = await device(phone)
  await openNotifications(page)
  await toggle(page).click()
  await page.getByRole('button', { name: 'Send a test' }).click()
  await page.getByText('Sent', { exact: true }).waitFor()
  expect(pushed).toEqual([endpoint])

  await toggle(page).click()
  await page.getByRole('button', { name: 'Send a test' }).waitFor({ state: 'detached' })
  expect(await page.evaluate(() => localStorage.getItem('stand-in'))).toBeNull()
})

it('offers what waits when a tap lost its target, and opens what a tap names', async () => {
  const page = await device(desktop)
  await openNotifications(page)
  await toggle(page).click()
  await page.getByRole('button', { name: 'Send a test' }).waitFor()
  await page.goto(`${cockpit.url}/#/my-app/agent`)
  await page.reload()
  await page.getByText('my-app asks').waitFor()
  await page.getByRole('button', { name: 'Look', exact: true }).click()
  await page.waitForURL(/#\/my-app\/inbox\/studio/)

  await page.goto(`${cockpit.url}/?waits=all#/my-app/agent`)
  await page.waitForURL(/#\/my-app\/inbox\/studio/)
  expect(page.url()).not.toContain('waits')
})

it('says why an iPhone that has not installed it cannot turn it on', async () => {
  const page = await newPage({
    viewport: phone,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1',
  })
  await page.goto(cockpit.url)
  await openNotifications(page)
  await page.getByText('Add the cockpit to your Home Screen').waitFor()
  expect(await toggle(page).isDisabled()).toBe(true)
})
