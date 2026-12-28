import { api, errorMessage } from '@/sdk/solid'
import { cell } from '../../lib/cell.web.ts'
import { StateAction, SubscribeAction, TestAction, UnsubscribeAction } from './refs.ts'
import type { Subscription } from './refs.ts'

type Here = { registration?: ServiceWorkerRegistration; endpoint: string | null; isJustOn: boolean }
export const here = cell<Here>({ endpoint: null, isJustOn: false })
export const trouble = cell<string | undefined>(undefined)

export const hasPush = () =>
  'serviceWorker' in navigator &&
  'Notification' in window &&
  'ServiceWorkerRegistration' in window &&
  'pushManager' in ServiceWorkerRegistration.prototype &&
  'getNotifications' in ServiceWorkerRegistration.prototype

const isApplePhone = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  ('standalone' in navigator && navigator.standalone === true)

export function blocked() {
  if (navigator.userAgent.includes('BuildApp'))
    return 'The bld app cannot receive notifications yet. Open the cockpit in Safari, add it to your Home Screen and turn them on there.'
  if (isApplePhone() && !isInstalled())
    return 'Add the cockpit to your Home Screen from the Share menu, then turn this on there.'
  if (!hasPush()) return 'This browser cannot receive notifications.'
  if (Notification.permission === 'denied')
    return 'Notifications are refused for this app. Allow them in this device’s settings.'
  return undefined
}

let isLaunched = false
export async function launch() {
  if (isLaunched) return
  isLaunched = true
  try {
    const registration = await navigator.serviceWorker.register('/sw.js')
    const subscription = await registration.pushManager.getSubscription()
    here.set({ registration, endpoint: subscription?.endpoint ?? null, isJustOn: false })
  } catch (error) {
    trouble.set(errorMessage(error))
  }
}

const bytes = (key: string) =>
  Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

export async function turnOn(key: string) {
  const permission = await Notification.requestPermission()
  const { registration } = here.get()
  if (permission !== 'granted' || !registration) return
  const earlier = await registration.pushManager.getSubscription()
  const now = await api.action(StateAction, { endpoint: earlier?.endpoint ?? null })
  if (now.unread) throw new Error(now.unread)
  if (now.on && earlier) {
    here.set({ registration, endpoint: earlier.endpoint, isJustOn: true })
    return
  }
  await earlier?.unsubscribe()
  const made = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes(key),
  })
  try {
    const { endpoint, keys } = made.toJSON() as Subscription
    await api.action(SubscribeAction, {
      subscription: { endpoint, keys },
      replaces: earlier?.endpoint ?? null,
    })
  } catch (error) {
    await made.unsubscribe()
    here.set({ ...here.get(), endpoint: null })
    throw error
  }
  here.set({ registration, endpoint: made.endpoint, isJustOn: true })
}

export async function turnOff() {
  const { registration, endpoint } = here.get()
  const subscription = await registration?.pushManager.getSubscription()
  await subscription?.unsubscribe()
  here.set({ ...here.get(), endpoint: null })
  await showCount(0)
  if (endpoint) await api.action(UnsubscribeAction, { endpoint })
}

export async function sendTest() {
  const { endpoint } = here.get()
  const answer = await api.action(TestAction, { endpoint: endpoint ?? '' })
  return answer.sent ? undefined : answer.reason
}

export async function showCount(count: number) {
  if ('setAppBadge' in navigator) await navigator.setAppBadge(count)
  if (count) return
  const shown = await here.get().registration?.getNotifications({ tag: 'cockpit:waiting' })
  for (const notification of shown ?? []) notification.close()
}
