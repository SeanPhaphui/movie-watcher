/**
 * Where the user is running Marquee, as far as installing it goes. iOS is the
 * case that matters: Safari only hands web push to apps on the home screen, so
 * an uninstalled iPhone user can track films but will never hear about them.
 */
export type InstallPlatform =
  | 'installed'
  | 'ios-safari'
  | 'ios-other' // Chrome / Edge / Firefox on iOS — can add to home screen from iOS 16.4
  | 'ios-inapp' // Instagram, TikTok, etc. webviews — can't install at all
  | 'android'
  | 'desktop'

export const onIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true

/**
 * Safari's major version, or 0 if it isn't Safari. Use this rather than the OS
 * version, which Apple froze at 18 in the user agent. It matters because Share
 * keeps moving: on the toolbar to 18, behind ••• in 26, and from 27 in the page
 * menu beside the address.
 */
export const safariVersion = () =>
  Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)

/** iPads put Safari's toolbar at the top (and usually claim to be a Mac). */
export const onIpad = () => onIos() && !/iphone|ipod/i.test(navigator.userAgent)

const IN_APP_UA = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|TikTok|musical_ly|Bytedance|Snapchat|Pinterest|LinkedInApp|GSA\//i
const IOS_OTHER_BROWSER = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i

export function getInstallPlatform(): InstallPlatform {
  if (isStandalone()) return 'installed'
  const ua = navigator.userAgent
  if (onIos()) {
    if (IN_APP_UA.test(ua)) return 'ios-inapp'
    if (IOS_OTHER_BROWSER.test(ua)) return 'ios-other'
    return 'ios-safari'
  }
  if (/android/i.test(ua)) return 'android'
  return 'desktop'
}

// ── Chromium's install prompt ──────────────────────────────────────────────
// It fires once, early, and is gone if nobody is listening — so we capture it
// at import time and let the guide offer a one-tap "Install" button.

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const CHANGE_EVENT = 'marquee:install-prompt-change'

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // keep Chrome's mini-infobar from racing our own UI
    deferred = e as BeforeInstallPromptEvent
    window.dispatchEvent(new Event(CHANGE_EVENT))
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    window.dispatchEvent(new Event(CHANGE_EVENT))
  })
}

export const canPromptInstall = () => deferred !== null

export function onInstallPromptChange(cb: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, cb)
  return () => window.removeEventListener(CHANGE_EVENT, cb)
}

/** Must be called from a user gesture. Resolves true if the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred
  if (!e) return false
  deferred = null // each event can only be prompted once
  window.dispatchEvent(new Event(CHANGE_EVENT))
  await e.prompt()
  return (await e.userChoice).outcome === 'accepted'
}
