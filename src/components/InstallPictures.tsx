import type { ReactNode } from 'react'
import { imageUrl } from '../lib/tmdb'
import { AddSquareIcon, BellIcon, BookmarkIcon, DotsIcon, ShareIcon } from './Icons'

/**
 * Pictures for the install guide. The `ios27-*` ones are real screenshots from
 * an iOS 27.2 simulator (crops in public/guide). Older Safari and other browsers
 * get drawings, and so does the last step, so it can show the film the user just
 * bookmarked. Decorative — each step's text says the same thing.
 */
export type Picture =
  | 'safari-share'
  | 'safari-more' // iOS 26+: Share is tucked behind the ••• button
  | 'top-share' // iPad Safari, and Chrome/Edge on iPhone
  | 'in-app'
  | 'share-sheet'
  | 'add-and-open'
  | 'bookmark-again'
  | 'ios27-share'
  | 'ios27-add'
  | 'ios27-open'

export interface PictureFilm {
  title: string
  posterPath: string | null
}

/** Part of a phone: `top` and `bottom` say which end of the screen is shown. */
function Phone({ crop, children }: { crop: 'top' | 'bottom'; children: ReactNode }) {
  return (
    <div className={`ph ph-${crop}`}>
      <div className="ph-screen">{children}</div>
    </div>
  )
}

/** Rings the thing to tap. */
const Tap = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`ph-tap ${className}`}>{children}</span>
)

const Page = () => (
  <div className="ph-page">
    <b>
      Marquee<i>.</i>
    </b>
    <div className="ph-posters">
      <span />
      <span />
      <span />
    </div>
  </div>
)

const AppIcon = () => <img className="ph-appicon" src="/icons/apple-touch-icon.png" alt="" />

/** A crop of a real screenshot. `ring` is the tap target, in % of the crop. */
function Shot({ name, size, ring, width, round }: {
  name: string
  size: [w: number, h: number]
  ring: [x: number, y: number, w: number, h: number]
  width: number
  round?: boolean
}) {
  const [left, top, w, h] = ring.map((n) => `${n}%`)
  return (
    <span className="shot" style={{ width, aspectRatio: size.join(' / ') }}>
      <img src={`/guide/${name}.webp`} alt="" />
      <span className={`ph-tap shot-ring${round ? ' round' : ''}`} style={{ left, top, width: w, height: h }} />
    </span>
  )
}

function Scene({ picture, film }: { picture: Picture; film?: PictureFilm }) {
  switch (picture) {
    case 'ios27-share':
      return (
        <div className="shots">
          <Shot name="toolbar" size={[354, 68]} ring={[18.6, 14.7, 13.6, 70.6]} width={280} round />
          <Shot name="page-menu" size={[262, 100]} ring={[3, 17, 91, 41]} width={206} />
        </div>
      )
    case 'ios27-add':
      return (
        <div className="shots">
          <Shot name="view-more" size={[370, 118]} ring={[75.7, 1.7, 20, 80.5]} width={284} />
          <Shot name="add-row" size={[370, 112]} ring={[0.8, 51, 98.4, 43]} width={284} />
        </div>
      )
    case 'ios27-open':
      return (
        <div className="shots shots-row">
          <Shot name="add-dialog" size={[318, 130]} ring={[74.5, 9.2, 20.7, 33.8]} width={194} />
          <span className="ph-arrow">→</span>
          <Shot name="home-icon" size={[186, 195]} ring={[9.1, 54.4, 34.4, 32.3]} width={104} />
        </div>
      )
    case 'safari-share':
      return (
        <Phone crop="bottom">
          <Page />
          <div className="ph-bar">
            <div className="ph-address">marquee</div>
            <div className="ph-tools">
              <span>‹</span>
              <span>›</span>
              <Tap>
                <ShareIcon size={19} />
              </Tap>
              <span className="ph-glyph-book" />
              <span className="ph-glyph-tabs" />
            </div>
          </div>
        </Phone>
      )
    case 'safari-more':
      return (
        <Phone crop="bottom">
          <Page />
          <div className="ph-menu ph-menu-low">
            <Tap className="ph-row">
              <ShareIcon size={15} /> Share
            </Tap>
            <span className="ph-row">Add to Bookmarks</span>
          </div>
          <div className="ph-float">
            <span className="ph-round">‹</span>
            <span className="ph-address">marquee</span>
            <Tap className="ph-round">
              <DotsIcon size={17} />
            </Tap>
          </div>
        </Phone>
      )
    case 'top-share':
      return (
        <Phone crop="top">
          <div className="ph-bar ph-bar-top">
            <div className="ph-address">marquee</div>
            <Tap>
              <ShareIcon size={19} />
            </Tap>
          </div>
          <Page />
        </Phone>
      )
    case 'in-app':
      return (
        <Phone crop="top">
          <div className="ph-bar ph-bar-top">
            <span>×</span>
            <div className="ph-address">marquee</div>
            <Tap>
              <DotsIcon size={19} />
            </Tap>
          </div>
          <Page />
          <div className="ph-menu ph-menu-high">
            <span className="ph-row">Copy link</span>
            <Tap className="ph-row">Open in Safari</Tap>
          </div>
        </Phone>
      )
    case 'share-sheet':
      return (
        <Phone crop="bottom">
          <div className="ph-sheet">
            <span className="ph-row">Copy</span>
            <span className="ph-row">Add Bookmark</span>
            <span className="ph-row">Add to Favorites</span>
            <Tap className="ph-row">
              Add to Home Screen <AddSquareIcon size={16} />
            </Tap>
          </div>
        </Phone>
      )
    case 'add-and-open':
      return (
        <>
          <Phone crop="top">
            <div className="ph-dialog-bar">
              <span>Cancel</span>
              <Tap>Add</Tap>
            </div>
            <div className="ph-dialog-app">
              <AppIcon />
              <b>Marquee</b>
            </div>
          </Phone>
          <span className="ph-arrow">→</span>
          <Phone crop="top">
            <div className="ph-home">
              <span />
              <span />
              <span />
              <span />
              <Tap className="ph-home-app">
                <AppIcon />
              </Tap>
              <span />
              <small>Marquee</small>
            </div>
          </Phone>
        </>
      )
    case 'bookmark-again': {
      const poster = film && imageUrl(film.posterPath, 'w154')
      return (
        <Phone crop="top">
          <div className="ph-app">
            <div className="ph-film">
              <span className="ph-poster">{poster && <img src={poster} alt="" />}</span>
              <b>{film?.title ?? 'Your film'}</b>
              <Tap className="ph-bookmark">
                <BookmarkIcon size={17} filled />
              </Tap>
            </div>
            <div className="ph-alerts">
              <BellIcon size={16} />
              <span>Want to know the moment it lands?</span>
              <Tap className="ph-gold">Turn on alerts</Tap>
            </div>
          </div>
        </Phone>
      )
    }
  }
}

export const InstallPicture = (props: { picture: Picture; film?: PictureFilm }) => (
  <div className="install-picture" aria-hidden="true">
    <Scene {...props} />
  </div>
)
