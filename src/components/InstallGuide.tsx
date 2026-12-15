import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getPushStatus } from '../lib/messaging'
import {
  canPromptInstall,
  getInstallPlatform,
  onIpad,
  onInstallPromptChange,
  promptInstall,
  safariVersion,
  type InstallPlatform,
} from '../lib/install'
import { AddSquareIcon, BellIcon, DotsIcon, KebabIcon, PageMenuIcon, ShareIcon } from './Icons'
import { InstallPicture, type Picture, type PictureFilm } from './InstallPictures'

const SHOW_EVENT = 'marquee:show-install-guide'
const OPT_OUT_KEY = 'marquee.installGuide.optOut'
const SHOWN_THIS_SESSION_KEY = 'marquee.installGuide.shown'

interface ShowDetail {
  reason: 'track' | 'manual'
  /** The film just bookmarked, so the steps can name and show it. */
  film?: PictureFilm
}

/** Open the guide from anywhere (Settings, the notify prompt, the intro). */
export const showInstallGuide = () =>
  window.dispatchEvent(new CustomEvent<ShowDetail>(SHOW_EVENT, { detail: { reason: 'manual' } }))

/**
 * Called whenever a film is bookmarked. On iPhone, tracking without installing
 * is a silent failure: the film is saved, but the alert it exists for can never
 * arrive. Nor does the film follow them: iOS gives the home-screen app its own
 * storage, so it starts as a new account with an empty list. So this is the moment to explain — once per visit, and never again
 * once the user says so.
 */
export function maybeShowInstallGuideOnTrack(film: PictureFilm) {
  if (getPushStatus() !== 'needs-install') return
  try {
    if (localStorage.getItem(OPT_OUT_KEY)) return
    if (sessionStorage.getItem(SHOWN_THIS_SESSION_KEY)) return
    sessionStorage.setItem(SHOWN_THIS_SESSION_KEY, '1')
  } catch {
    /* storage blocked — showing it is the safer failure */
  }
  window.dispatchEvent(new CustomEvent<ShowDetail>(SHOW_EVENT, { detail: { reason: 'track', film } }))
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
  picture?: Picture
}

function stepsFor(platform: InstallPlatform, filmTitle?: string): Step[] {
  const safariShare: Picture = onIpad()
    ? 'top-share'
    : safariVersion() >= 26
      ? 'safari-more'
      : 'safari-share'
  // Safari 27 moved Share again. We have real screenshots of that one; iPads lay
  // Safari out differently, so they keep the general steps.
  const ios27 = platform === 'ios-safari' && safariVersion() >= 27 && !onIpad()
  const addAndOpen: Step[] = [
    {
      picture: 'share-sheet',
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
      picture: ios27 ? 'ios27-open' : 'add-and-open',
      title: (
        <>
          Tap <Key>Add</Key>, then open Marquee from your home screen
        </>
      ),
      hint: ios27 ? (
        <>
          Leave <strong>Open as Web App</strong> switched on — alerts need it.
        </>
      ) : (
        'Look for the gold marquee icon — that’s the version that can send alerts.'
      ),
    },
    {
      picture: 'bookmark-again',
      title: (
        <>
          Bookmark {filmTitle ? <em>{filmTitle}</em> : 'your films'} again there, then tap{' '}
          <Key icon={<BellIcon size={15} />}>Turn on alerts</Key>
        </>
      ),
      hint: 'You’ll find the button on My Movies, or under Settings → Notifications.',
    },
  ]

  if (ios27) {
    return [
      {
        picture: 'ios27-share',
        title: (
          <>
            Tap <Key icon={<PageMenuIcon size={15} />} label="Page menu" /> beside the web address,
            then <Key icon={<ShareIcon size={15} />}>Share</Key>
          </>
        ),
        hint: 'The address is at the bottom of your screen.',
      },
      {
        picture: 'ios27-add',
        title: (
          <>
            Tap <Key>View More</Key>, then <Key icon={<AddSquareIcon size={15} />}>Add to Home Screen</Key>
          </>
        ),
      },
      ...addAndOpen.slice(1),
    ]
  }

  switch (platform) {
    case 'ios-safari':
      return [
        {
          picture: safariShare,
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
          // Firefox keeps Share in its menu, so this picture would mislead there.
          picture: /FxiOS/.test(navigator.userAgent) ? undefined : 'top-share',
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
          picture: 'in-app',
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
          // No picture: an in-app browser doesn't say which Safari they'll land in.
          title: (
            <>
              Tap <Key icon={<ShareIcon size={15} />}>Share</Key> in Safari
            </>
          ),
          hint: (
            <>
              Can&rsquo;t see it? Tap the <Key icon={<PageMenuIcon size={15} />} label="Page menu" /> or{' '}
              <Key icon={<DotsIcon size={15} />} label="More (three dots)" /> button by the address first.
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

/**
 * iPhone steps, one open at a time with its picture. Every title stays visible:
 * once the share menu is up this sheet is covered, so people need to have seen
 * the whole route before they set off.
 */
function PictureSteps({ steps, film, onDone }: { steps: Step[]; film?: PictureFilm; onDone: () => void }) {
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLOListElement>(null)
  const last = active === steps.length - 1

  // Not on first open, which would scroll past the note about the empty list.
  function go(i: number) {
    setActive(i)
    requestAnimationFrame(() => listRef.current?.children[i]?.scrollIntoView({ block: 'nearest' }))
  }

  return (
    <>
      <ol className="install-steps install-steps-pictured" ref={listRef}>
        {steps.map((s, i) => (
          <li key={i} className={i === active ? 'on' : ''} aria-current={i === active ? 'step' : undefined}>
            <button className="install-step-head" aria-expanded={i === active} onClick={() => go(i)}>
              <span className="install-step-n">{i + 1}</span>
              <span className="install-step-title">{s.title}</span>
            </button>
            {i === active && (
              <div className="install-step-body">
                {s.picture && <InstallPicture picture={s.picture} film={film} />}
                {s.hint && <p>{s.hint}</p>}
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="install-next">
        <button className="btn btn-gold" onClick={() => (last ? onDone() : go(active + 1))}>
          {last ? 'Got it' : 'Next'}
        </button>
      </div>
    </>
  )
}

export function InstallGuide() {
  const [shown, setShown] = useState<ShowDetail | null>(null)
  const [canInstall, setCanInstall] = useState(canPromptInstall)
  const panelRef = useRef<HTMLDivElement>(null)
  const platform = getInstallPlatform()
  const isIos = platform.startsWith('ios')

  useEffect(() => {
    const onShow = (e: Event) => setShown((e as CustomEvent<ShowDetail>).detail)
    window.addEventListener(SHOW_EVENT, onShow)
    const off = onInstallPromptChange(() => setCanInstall(canPromptInstall()))
    return () => {
      window.removeEventListener(SHOW_EVENT, onShow)
      off()
    }
  }, [])

  useEffect(() => {
    if (!shown) return
    panelRef.current?.focus()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShown(null)
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      document.removeEventListener('keydown', onKey)
    }
  }, [shown])

  if (!shown) return null

  const close = () => setShown(null)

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

  const fromTrack = shown.reason === 'track'
  const steps = stepsFor(platform, shown.film?.title)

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

        <p className="intro-kicker">{fromTrack ? 'Before you track films' : 'Add to Home Screen'}</p>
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
            iPhone and iPad only deliver notifications to web apps on the home screen.{' '}
            <strong>The home-screen app starts with an empty list</strong>, so films you bookmark
            here won&rsquo;t show up there.
          </p>
        )}

        {isIos ? (
          <PictureSteps steps={steps} film={shown.film} onDone={close} />
        ) : canInstall ? (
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

        {!isIos && !canInstall && (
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
