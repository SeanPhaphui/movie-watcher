import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getPushStatus } from '../lib/messaging'
import {
  canPromptInstall,
  getInstallPlatform,
  onInstallPromptChange,
  promptInstall,
  type InstallPlatform,
} from '../lib/install'
import { AddSquareIcon, BellIcon, DotsIcon, KebabIcon, ShareIcon } from './Icons'

const SHOW_EVENT = 'marquee:show-install-guide'
const OPT_OUT_KEY = 'marquee.installGuide.optOut'
const SHOWN_THIS_SESSION_KEY = 'marquee.installGuide.shown'

type Reason = 'track' | 'manual'

/** Open the guide from anywhere (Settings, the notify prompt, the intro). */
export const showInstallGuide = () =>
  window.dispatchEvent(new CustomEvent<Reason>(SHOW_EVENT, { detail: 'manual' }))

/**
 * Called whenever a film is bookmarked. On iPhone, tracking without installing
 * is a silent failure: the film is saved, but the alert it exists for can never
 * arrive. So this is the moment to explain — once per visit, and never again
 * once the user says so.
 */
export function maybeShowInstallGuideOnTrack() {
  if (getPushStatus() !== 'needs-install') return
  try {
    if (localStorage.getItem(OPT_OUT_KEY)) return
    if (sessionStorage.getItem(SHOWN_THIS_SESSION_KEY)) return
    sessionStorage.setItem(SHOWN_THIS_SESSION_KEY, '1')
  } catch {
    /* storage blocked — showing it is the safer failure */
  }
  window.dispatchEvent(new CustomEvent<Reason>(SHOW_EVENT, { detail: 'track' }))
}

/** A mock of the on-screen button the step refers to, so it can be spotted. */
function Key({ icon, label, children }: { icon?: ReactNode; label?: string; children?: ReactNode }) {
  return (
    <span className="install-key" {...(label ? { role: 'img', 'aria-label': label } : {})}>
      {icon}
      {children}
    </span>
  )
}

interface Step {
  title: ReactNode
  hint?: ReactNode
}

function stepsFor(platform: InstallPlatform): Step[] {
  const addAndOpen: Step[] = [
    {
      title: (
        <>
          Tap <Key icon={<AddSquareIcon size={15} />}>Add to Home Screen</Key>
        </>
      ),
      hint: (
        <>
          Scroll down the list to find it. Not there? Tap <strong>View More</strong> or{' '}
          <strong>Edit Actions</strong> at the bottom.
        </>
      ),
    },
    {
      title: (
        <>
          Tap <Key>Add</Key>, then open Marquee from your home screen
        </>
      ),
      hint: 'Look for the gold marquee icon — that’s the version that can send alerts.',
    },
    {
      title: (
        <>
          Tap <Key icon={<BellIcon size={15} />}>Turn on alerts</Key>
        </>
      ),
      hint: 'You’ll see it on My Movies, or under Settings → Notifications.',
    },
  ]

  switch (platform) {
    case 'ios-safari':
      return [
        {
          title: (
            <>
              Tap <Key icon={<ShareIcon size={15} />}>Share</Key> in Safari&rsquo;s toolbar
            </>
          ),
          hint: (
            <>
              It&rsquo;s at the bottom of the screen (top right on iPad). On newer iOS, tap{' '}
              <Key icon={<DotsIcon size={15} />} label="More (three dots)" /> first to reveal it.
            </>
          ),
        },
        ...addAndOpen,
      ]
    case 'ios-other':
      return [
        {
          title: (
            <>
              Tap <Key icon={<ShareIcon size={15} />}>Share</Key>
            </>
          ),
          hint: (
            <>
              In Chrome and Edge it&rsquo;s in the address bar; in Firefox it&rsquo;s under the
              menu. Requires iOS 16.4 or later — or open this page in Safari.
            </>
          ),
        },
        ...addAndOpen,
      ]
    case 'ios-inapp':
      return [
        {
          title: <>Open this page in Safari</>,
          hint: (
            <>
              You&rsquo;re in another app&rsquo;s built-in browser, which can&rsquo;t add to the
              home screen. Tap <Key icon={<DotsIcon size={15} />} label="More (three dots)" /> or the compass icon and
              choose <strong>Open in Safari</strong> (or copy the link and paste it into Safari).
            </>
          ),
        },
        {
          title: (
            <>
              Tap <Key icon={<ShareIcon size={15} />}>Share</Key> in Safari&rsquo;s toolbar
            </>
          ),
        },
        ...addAndOpen,
      ]
    case 'android':
      return [
        {
          title: (
            <>
              Tap the <Key icon={<KebabIcon size={15} />}>menu</Key> in your browser
            </>
          ),
          hint: 'Top right in Chrome; bottom right in Samsung Internet.',
        },
        {
          title: (
            <>
              Tap <Key>Add to Home screen</Key> or <Key>Install app</Key>
            </>
          ),
        },
        {
          title: <>Confirm, then open Marquee from your home screen</>,
          hint: 'Alerts already work in your browser on Android — installing just gives Marquee its own icon and window.',
        },
      ]
    default:
      return [
        {
          title: <>Look for the install icon at the right end of the address bar</>,
          hint: 'In Chrome or Edge it looks like a monitor with a down arrow. In Safari on a Mac, choose File → Add to Dock.',
        },
        { title: <>Click Install, then open Marquee from your apps</> },
      ]
  }
}

export function InstallGuide() {
  const [reason, setReason] = useState<Reason | null>(null)
  const [canInstall, setCanInstall] = useState(canPromptInstall)
  const panelRef = useRef<HTMLDivElement>(null)
  const platform = getInstallPlatform()
  const isIos = platform.startsWith('ios')

  useEffect(() => {
    const onShow = (e: Event) => setReason((e as CustomEvent<Reason>).detail ?? 'manual')
    window.addEventListener(SHOW_EVENT, onShow)
    const off = onInstallPromptChange(() => setCanInstall(canPromptInstall()))
    return () => {
      window.removeEventListener(SHOW_EVENT, onShow)
      off()
    }
  }, [])

  useEffect(() => {
    if (!reason) return
    panelRef.current?.focus()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setReason(null)
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      document.removeEventListener('keydown', onKey)
    }
  }, [reason])

  if (!reason) return null

  const close = () => setReason(null)

  function optOut() {
    try {
      localStorage.setItem(OPT_OUT_KEY, new Date().toISOString())
    } catch {
      /* storage blocked — it may show once more next visit */
    }
    close()
  }

  async function install() {
    if (await promptInstall()) close()
  }

  const fromTrack = reason === 'track'
  const steps = stepsFor(platform)

  return (
    <div className="intro-backdrop" onClick={close}>
      <div
        className="intro-sheet install-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        tabIndex={-1}
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
      >
        <button className="notify-prompt-x install-x" onClick={close} aria-label="Close">
          ×
        </button>

        <p className="intro-kicker">{fromTrack ? 'Saved — one more step' : 'Add to Home Screen'}</p>
        <h2 className="intro-title" id="install-title">
          {isIos ? (
            <>
              Alerts only work from your <em>home screen</em>
            </>
          ) : (
            <>
              Put Marquee on your <em>home screen</em>
            </>
          )}
        </h2>

        {isIos && (
          <p className="install-lede">
            {fromTrack
              ? 'We’ll keep watching this film — but your iPhone only delivers notifications to web apps on the home screen. It takes about ten seconds:'
              : 'iPhone and iPad only deliver notifications to web apps on the home screen. It takes about ten seconds:'}
          </p>
        )}

        {canInstall && !isIos ? (
          <button className="btn btn-gold" onClick={install}>
            Install Marquee
          </button>
        ) : (
          <ol className="install-steps">
            {steps.map((s, i) => (
              <li key={i} style={{ animationDelay: `${0.08 + i * 0.08}s` }}>
                <span className="install-step-n">{i + 1}</span>
                <div>
                  <h3>{s.title}</h3>
                  {s.hint && <p>{s.hint}</p>}
                </div>
              </li>
            ))}
          </ol>
        )}

        {isIos && (
          <p className="install-note">
            Your iPhone keeps the home-screen app separate from {platform === 'ios-safari' ? 'Safari' : 'the browser'},
            so films tracked here won&rsquo;t carry over — bookmark them again once you open it.
          </p>
        )}

        {!(canInstall && !isIos) && (
          <button className="btn btn-gold" onClick={close}>
            Got it
          </button>
        )}
        {fromTrack && (
          <button className="install-optout" onClick={optOut}>
            I don&rsquo;t need alerts — stop reminding me
          </button>
        )}
      </div>
    </div>
  )
}
