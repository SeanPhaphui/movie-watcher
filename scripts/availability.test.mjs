// node --test scripts/availability.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeState,
  composeMessage,
  deriveStatus,
  flagsFor,
  hasPendingWatcher,
  isOnMyServices,
  knownAtTrack,
  pickSubscription,
  sameStatus,
  shouldCheck,
} from './lib/availability.mjs'

const TODAY = '2026-08-06'
const provider = (id, name) => ({ provider_id: id, provider_name: name, logo_path: `/${id}.jpg` })
const movie = ({ us = {}, dates = [] } = {}) => ({
  title: 'Test Movie',
  release_dates: { results: [{ iso_3166_1: 'US', release_dates: dates }] },
  'watch/providers': { results: { US: us } },
})

test('in theaters only: no providers, no digital date → nothing fires', () => {
  const s = computeState(movie({ dates: [{ type: 3, release_date: '2026-07-01T00:00:00.000Z' }] }), TODAY)
  assert.equal(s.digitalReleased, false)
  assert.equal(s.rentBuy, false)
  assert.equal(s.freeWithSub, false)
})

test('future digital date does not count as released', () => {
  const s = computeState(movie({ dates: [{ type: 4, release_date: '2026-09-15T00:00:00.000Z' }] }), TODAY)
  assert.equal(s.digitalReleased, false)
})

test('a past digital date alone is not availability — nobody is listing it', () => {
  // Changed deliberately: an alert that cannot say where to watch it is noise.
  const s = computeState(movie({ dates: [{ type: 4, release_date: '2026-07-15T00:00:00.000Z' }] }), TODAY)
  assert.equal(s.digitalReleased, false)
  assert.equal(s.rentBuy, false)
})

test('rent/buy only → rentBuy and digital fire, free does not', () => {
  const s = computeState(movie({ us: { rent: [provider(2, 'Apple TV')], buy: [provider(2, 'Apple TV')] } }), TODAY)
  assert.equal(s.rentBuy, true)
  assert.equal(s.digitalReleased, true)
  assert.equal(s.freeWithSub, false)
  assert.equal(s.providers.rent.length, 1)
})

test('subscription streaming → free fires and names the service', () => {
  const s = computeState(movie({ us: { flatrate: [provider(1899, 'Max')] } }), TODAY)
  assert.equal(s.freeWithSub, true)
  assert.equal(s.digitalReleased, true)
  assert.match(composeMessage('free', 'Dune: Part Two', s).body, /Max/)
})

test('ad-supported tier counts as free', () => {
  const s = computeState(movie({ us: { ads: [provider(613, 'Freevee')] } }), TODAY)
  assert.equal(s.freeWithSub, true)
})

test('provider appearing in several buckets is deduped', () => {
  const s = computeState(
    movie({ us: { rent: [provider(2, 'Apple TV'), provider(2, 'Apple TV')], buy: [provider(2, 'Apple TV')] } }),
    TODAY,
  )
  assert.equal(s.providers.rent.length, 1)
})

test('non-US providers are ignored', () => {
  const m = movie({ us: {} })
  m['watch/providers'].results.GB = { flatrate: [provider(8, 'Netflix')] }
  const s = computeState(m, TODAY)
  assert.equal(s.freeWithSub, false)
})

test('missing TMDB sections do not throw', () => {
  const s = computeState({ title: 'Bare' }, TODAY)
  assert.equal(s.digitalReleased, false)
  assert.deepEqual(s.providers.flatrate, [])
})

test('rentBuy message names a rent provider', () => {
  const s = computeState(movie({ us: { buy: [provider(10, 'Amazon Video')] } }), TODAY)
  assert.match(composeMessage('rentBuy', 'Nosferatu', s).body, /Amazon Video/)
})

test('digital message falls back gracefully with no providers', () => {
  const s = computeState(movie({ dates: [{ type: 4, release_date: '2026-07-01T00:00:00.000Z' }] }), TODAY)
  const msg = composeMessage('digital', 'Wicked', s)
  assert.match(msg.title, /Wicked/)
  assert.match(msg.body, /digital release/)
})

// ── provider ranking: resold add-ons must not become the headline service ──

const prio = (id, name, display_priority) => ({
  provider_id: id,
  provider_name: name,
  logo_path: `/${id}.jpg`,
  display_priority,
})

test('direct service beats a resold channel despite worse display_priority', () => {
  // Real TMDB data for Dune: Part Two — the Amazon reseller is ranked 11,
  // actual HBO Max is 152.
  const s = computeState(
    movie({
      us: {
        flatrate: [
          prio(1825, 'HBO Max Amazon Channel', 11),
          prio(363, 'YouTube TV', 38),
          prio(1899, 'HBO Max', 152),
        ],
      },
    }),
    TODAY,
  )
  assert.equal(s.providers.flatrate[0].name, 'HBO Max')
  assert.equal(deriveStatus(s).service, 'HBO Max')
})

test('live-TV bundle ranks below a direct service but above a resold channel', () => {
  const s = computeState(
    movie({ us: { flatrate: [prio(1825, 'Starz Amazon Channel', 5), prio(363, 'YouTube TV', 38)] } }),
    TODAY,
  )
  assert.deepEqual(s.providers.flatrate.map((p) => p.name), ['YouTube TV', 'Starz Amazon Channel'])
})

test('a resold channel is still used when it is the only option', () => {
  const s = computeState(movie({ us: { flatrate: [prio(1825, 'Starz Apple TV Channel', 5)] } }), TODAY)
  assert.equal(deriveStatus(s).service, 'Starz Apple TV Channel')
})

test('within the same tier, display_priority breaks the tie', () => {
  const s = computeState(
    movie({ us: { flatrate: [prio(8, 'Netflix', 40), prio(337, 'Disney Plus', 12)] } }),
    TODAY,
  )
  assert.equal(s.providers.flatrate[0].name, 'Disney Plus')
})

// ── an alert must be able to say WHERE ──

test('a passed digital date with no provider anywhere does not count as available', () => {
  // Real case: The Invite. Its digital date had passed but no service listed
  // it, so the alert said "it's out" and the app showed nowhere to watch it.
  const s = computeState(movie({ dates: [{ type: 4, release_date: '2026-07-01T00:00:00.000Z' }] }), TODAY)
  assert.equal(s.digitalReleased, false)
  assert.equal(deriveStatus(s), null)
})

test('it becomes available the moment a service actually lists it', () => {
  const s = computeState(
    movie({ us: { rent: [provider(10, 'Amazon Video')] }, dates: [{ type: 4, release_date: '2026-07-01T00:00:00.000Z' }] }),
    TODAY,
  )
  assert.equal(s.digitalReleased, true)
})

test('the digital alert says "rent or buy" when there is no subscription', () => {
  // Real case: Backrooms — rent/buy only. Saying "streaming" sent people
  // looking for a service that did not carry it.
  const s = computeState(movie({ us: { rent: [provider(10, 'Amazon Video')], buy: [provider(10, 'Amazon Video')] } }), TODAY)
  const msg = composeMessage('digital', 'Backrooms', s, [])
  assert.doesNotMatch(msg.title, /streaming/i)
  assert.match(msg.body, /Rent or buy it on Amazon Video/)
  assert.match(msg.body, /no subscription service has it yet/i)
})

test('the digital alert does say streaming when a subscription carries it', () => {
  const s = computeState(movie({ us: { flatrate: [provider(1899, 'HBO Max')] } }), TODAY)
  const msg = composeMessage('digital', 'Dune', s, [])
  assert.match(msg.title, /streaming now/)
  assert.match(msg.body, /HBO Max/)
})

// ── pre-orders must not read as availability ──

test('buy-only with no digital date is a pre-order, not availability', () => {
  // Real data: Spider-Man: Brand New Day, nine days after theatrical release,
  // listed to buy on Fandango with no type-4 digital date anywhere.
  const s = computeState(
    movie({ us: { buy: [provider(7, 'Fandango At Home')] }, dates: [{ type: 3, release_date: '2026-07-29T00:00:00.000Z' }] }),
    TODAY,
  )
  assert.equal(s.rentBuy, false)
  assert.equal(s.digitalReleased, false)
  assert.equal(s.freeWithSub, false)
  assert.equal(deriveStatus(s), null)
})

test('a rental listing is trusted on its own — you cannot rent an unreleased film', () => {
  const s = computeState(movie({ us: { rent: [provider(2, 'Apple TV')] } }), TODAY)
  assert.equal(s.rentBuy, true)
  assert.equal(s.digitalReleased, true)
})

test('buy-only becomes real once the digital date has passed', () => {
  const s = computeState(
    movie({ us: { buy: [provider(7, 'Fandango At Home')] }, dates: [{ type: 4, release_date: '2026-07-15T00:00:00.000Z' }] }),
    TODAY,
  )
  assert.equal(s.rentBuy, true)
  assert.equal(s.digitalReleased, true)
})

test('a pre-order alongside a real subscription still counts as available', () => {
  const s = computeState(
    movie({ us: { buy: [provider(7, 'Fandango At Home')], flatrate: [provider(1899, 'HBO Max')] } }),
    TODAY,
  )
  assert.equal(s.freeWithSub, true)
  assert.equal(s.digitalReleased, true)
  assert.equal(s.rentBuy, false, 'the purchase listing itself is still unproven')
})

// ── free tiers cost nothing, so they count for everyone ──

test('a free/ad-supported tier alerts even when you picked other services', () => {
  const s = computeState(movie({ us: { ads: [provider(73, 'Tubi TV')] } }), TODAY)
  assert.equal(isOnMyServices(s, [8, 1899]), true, 'Tubi is free — no subscription needed')
})

test('a paid subscription you do not have still does not alert', () => {
  const s = computeState(movie({ us: { flatrate: [provider(1899, 'HBO Max')] } }), TODAY)
  assert.equal(isOnMyServices(s, [8]), false)
})

// ── per-user services: the "free" alert must respect what you subscribe to ──

const NETFLIX = 8
const MAX = 1899
const DISNEY = 337

test('no services chosen = alert on any service (the default)', () => {
  const s = computeState(movie({ us: { flatrate: [provider(MAX, 'HBO Max')] } }), TODAY)
  assert.equal(isOnMyServices(s, []), true)
  assert.equal(isOnMyServices(s, undefined), true)
})

test('title on a service you have fires the alert', () => {
  const s = computeState(movie({ us: { flatrate: [provider(MAX, 'HBO Max')] } }), TODAY)
  assert.equal(isOnMyServices(s, [MAX, NETFLIX]), true)
})

test('title on a service you do NOT have does not fire', () => {
  const s = computeState(movie({ us: { flatrate: [provider(MAX, 'HBO Max')] } }), TODAY)
  assert.equal(isOnMyServices(s, [NETFLIX, DISNEY]), false)
})

test('an ad-supported tier alerts whether or not you selected it', () => {
  // Changed deliberately: Freevee costs nothing, so withholding the alert from
  // someone who only ticked Netflix would hide a film they can watch now.
  const s = computeState(movie({ us: { ads: [provider(613, 'Freevee')] } }), TODAY)
  assert.equal(isOnMyServices(s, [613]), true)
  assert.equal(isOnMyServices(s, [NETFLIX]), true)
})

test('rent/buy availability never counts as being on your services', () => {
  const s = computeState(movie({ us: { rent: [provider(2, 'Apple TV')] } }), TODAY)
  assert.equal(isOnMyServices(s, [2]), false)
})

test('the named service is the one you actually have, not the top-ranked one', () => {
  const s = computeState(
    movie({ us: { flatrate: [provider(MAX, 'HBO Max'), provider(NETFLIX, 'Netflix')] } }),
    TODAY,
  )
  const pick = pickSubscription(s, [NETFLIX])
  assert.equal(pick.provider.name, 'Netflix')
  assert.equal(pick.mine, true)
})

test('badge says "yours" only when it is on a service you have', () => {
  const s = computeState(movie({ us: { flatrate: [provider(MAX, 'HBO Max')] } }), TODAY)
  assert.deepEqual(deriveStatus(s, [MAX]), { kind: 'streaming', service: 'HBO Max', mine: true })
  assert.deepEqual(deriveStatus(s, [NETFLIX]), { kind: 'streaming', service: 'HBO Max', mine: false })
})

test('notification copy changes when it is on your own service', () => {
  const s = computeState(movie({ us: { flatrate: [provider(MAX, 'HBO Max')] } }), TODAY)
  assert.match(composeMessage('free', 'Dune', s, [MAX]).body, /your HBO Max/)
  assert.match(composeMessage('free', 'Dune', s, [NETFLIX]).body, /included with a subscription/)
})

test('sameStatus notices a change in ownership alone', () => {
  const a = { kind: 'streaming', service: 'HBO Max', mine: false }
  const b = { kind: 'streaming', service: 'HBO Max', mine: true }
  assert.equal(sameStatus(a, b), false)
  assert.equal(sameStatus(a, { ...a }), true)
})

// ── denormalized badge status ──

test('subscription streaming outranks rent/buy in the badge', () => {
  const s = computeState(
    movie({ us: { flatrate: [provider(8, 'Netflix')], rent: [provider(2, 'Apple TV')] } }),
    TODAY,
  )
  assert.deepEqual(deriveStatus(s), { kind: 'streaming', service: 'Netflix', mine: false })
})

test('rent/buy only yields a rentBuy badge naming the store', () => {
  const s = computeState(movie({ us: { rent: [provider(2, 'Apple TV')] } }), TODAY)
  assert.deepEqual(deriveStatus(s), { kind: 'rentBuy', service: 'Apple TV', mine: false })
})

test('a date with no listing yields no badge, so the row still reads "in theaters"', () => {
  const s = computeState(movie({ dates: [{ type: 4, release_date: '2026-07-01T00:00:00.000Z' }] }), TODAY)
  assert.equal(deriveStatus(s), null)
})

test('nothing available yields null so the client falls back to release date', () => {
  assert.equal(deriveStatus(computeState(movie(), TODAY)), null)
})

test('sameStatus treats null and unset alike, and detects a service change', () => {
  assert.equal(sameStatus(null, undefined), true)
  assert.equal(sameStatus({ kind: 'streaming', service: 'Max' }, { kind: 'streaming', service: 'Max' }), true)
  assert.equal(sameStatus({ kind: 'streaming', service: 'Max' }, { kind: 'streaming', service: 'Hulu' }), false)
  assert.equal(sameStatus(null, { kind: 'digital', service: null }), false)
})

// ── skip logic: a false negative here silently drops a notification ──

const NOW = Date.parse('2026-08-06T00:00:00Z')
const days = (n) => NOW - n * 86_400_000
const watcher = (notify, notified = {}) => ({ notify, notified })

test('watcher subscribed but not yet notified is pending', () => {
  assert.equal(hasPendingWatcher([watcher({ digital: true, rentBuy: false, free: false })]), true)
})

test('watcher already notified for their only subscription is not pending', () => {
  assert.equal(
    hasPendingWatcher([watcher({ digital: true, rentBuy: false, free: false }, { digital: 1 })]),
    false,
  )
})

test('watcher with all toggles off is not pending', () => {
  assert.equal(hasPendingWatcher([watcher({ digital: false, rentBuy: false, free: false })]), false)
})

test('a film marked watched is never pending, whatever the toggles say', () => {
  const w = { ...watcher({ digital: true, rentBuy: true, free: true }), watchedAt: '2026-08-01' }
  assert.equal(hasPendingWatcher([w]), false)
  assert.equal(shouldCheck([w], days(1), NOW), false)
})

test('one unwatched watcher still keeps a movie live for everyone else', () => {
  const seen = { ...watcher({ digital: true }), watchedAt: '2026-08-01' }
  const unseen = watcher({ digital: true })
  assert.equal(hasPendingWatcher([seen, unseen]), true)
})

test('one pending watcher among many settled ones keeps the movie live', () => {
  const watchers = [
    watcher({ digital: true, free: true }, { digital: 1, free: 1 }),
    watcher({ digital: true, free: true }, { digital: 1, free: 1 }),
    watcher({ digital: true, free: true }, { digital: 1 }), // free still pending
  ]
  assert.equal(hasPendingWatcher(watchers), true)
})

test('re-enabling a toggle brings a settled movie back into scope', () => {
  const settled = [watcher({ digital: true, free: false }, { digital: 1 })]
  assert.equal(shouldCheck(settled, days(1), NOW), false)
  const reEnabled = [watcher({ digital: true, free: true }, { digital: 1 })]
  assert.equal(shouldCheck(reEnabled, days(1), NOW), true)
})

test('pending movie is checked even if just checked a moment ago', () => {
  assert.equal(shouldCheck([watcher({ digital: true })], days(0), NOW), true)
})

test('settled movie is skipped while fresh, rechecked once stale', () => {
  const settled = [watcher({ digital: true }, { digital: 1 })]
  assert.equal(shouldCheck(settled, days(3), NOW, 14), false)
  assert.equal(shouldCheck(settled, days(20), NOW, 14), true)
})

test('never-checked movie is always checked', () => {
  assert.equal(shouldCheck([watcher({ digital: true }, { digital: 1 })], undefined, NOW), true)
})

test('movie with no watchers left is not pending but still refreshed when stale', () => {
  assert.equal(shouldCheck([], days(1), NOW, 14), false)
  assert.equal(shouldCheck([], days(30), NOW, 14), true)
})

test('earliest of multiple digital dates wins when validating a purchase listing', () => {
  const s = computeState(
    movie({
      us: { buy: [provider(7, 'Fandango At Home')] },
      dates: [
        { type: 4, release_date: '2026-12-01T00:00:00.000Z' },
        { type: 4, release_date: '2026-06-01T00:00:00.000Z' },
      ],
    }),
    TODAY,
  )
  assert.equal(s.digitalReleased, true)
})

test('a deleted (404) movie is not re-fetched every run, only when stale', () => {
  const pending = [watcher({ digital: true })]
  assert.equal(shouldCheck(pending, days(1), NOW, 14, true), false)
  assert.equal(shouldCheck(pending, days(20), NOW, 14, true), true)
})

// ── tracking a film that is already available must not push about it ──

const ON = { digital: true, rentBuy: true, free: true }
const OFF = { digital: false, rentBuy: false, free: false }

test('entry that predates the last check suppresses nothing', () => {
  assert.deepEqual(knownAtTrack(days(5), days(1), ON, ON), {})
})

test('entry added since the last check is compared to that check', () => {
  // Film was already streaming when tracked → nothing to tell them.
  assert.deepEqual(knownAtTrack(days(1), days(2), ON, ON), ON)
  // Film was in theaters when tracked and has since landed → alert as normal.
  assert.deepEqual(knownAtTrack(days(1), days(2), OFF, ON), OFF)
})

test('never-checked movie uses the current flags as the tracked-time state', () => {
  assert.deepEqual(knownAtTrack(days(0), undefined, undefined, ON), ON)
})

test('missing addedAt never suppresses', () => {
  assert.deepEqual(knownAtTrack(undefined, days(2), ON, ON), {})
})

test('flagsFor resolves "free" against the user\'s own services', () => {
  const s = computeState(movie({ us: { flatrate: [provider(8, 'Netflix')] } }), TODAY)
  assert.deepEqual(flagsFor(s, [8]), { digital: true, rentBuy: false, free: true })
  assert.deepEqual(flagsFor(s, [1899]), { digital: true, rentBuy: false, free: false })
})
