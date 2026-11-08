// Availability checker — run by GitHub Actions on a schedule (or locally).
// For every movie anyone tracks: fetch TMDB availability, then push FCM
// notifications for any newly-true event the user hasn't been told about.
//
// Env: TMDB_TOKEN (v4 read token), FIREBASE_SERVICE_ACCOUNT (service-account
// JSON, either raw JSON or a path to a .json file).
import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import {
  computeState,
  composeMessage,
  deriveStatus,
  flagsFor,
  knownAtTrack,
  sameStatus,
  shouldCheck,
  NOTIFY_TYPES,
} from './lib/availability.mjs'
import { isQuietNow } from './lib/quiet-hours.mjs'
import { loadServiceAccount, loadTmdbToken } from './lib/credentials.mjs'

// A movie with nothing left to notify still gets re-checked this often, so
// badges stay honest and no TMDB content is cached beyond its 6-month limit.
const STALE_DAYS = 14
const FETCH_CONCURRENCY = 8 // in-flight cap; the throttle below bounds the rate
const GET_ALL_CHUNK = 300
// Far beyond any real watchlist. Rules can't count documents, so this is what
// stops one scripted account from making every run fetch thousands of films.
const MAX_PER_USER = 500

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Concurrency alone does not bound request rate — it bounds in-flight requests.
// When TMDB is responding in ~130ms, 8 in flight is ~60 req/s, past their
// ~40/s ceiling. Spacing the *starts* caps throughput no matter how fast
// responses come back.
const MIN_REQUEST_INTERVAL_MS = 50 // ~20 req/s
const MAX_RETRIES = 3

let nextSlot = 0
async function throttle() {
  const now = Date.now()
  const slot = Math.max(now, nextSlot)
  nextSlot = slot + MIN_REQUEST_INTERVAL_MS
  if (slot > now) await sleep(slot - now)
}

async function fetchMovie(id, token, attempt = 0) {
  await throttle()
  const res = await fetch(
    `https://api.themoviedb.org/3/movie/${id}?append_to_response=release_dates,watch/providers`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  if (res.status === 404) return null

  // Being rate limited used to drop the movie for the whole run, delaying a
  // release alert by up to six hours. Back off and retry instead.
  if (res.status === 429 && attempt < MAX_RETRIES) {
    const wait = Number(res.headers.get('retry-after')) || 2 ** attempt
    console.warn(`  rate limited on ${id}, retrying in ${wait}s`)
    await sleep(wait * 1000)
    return fetchMovie(id, token, attempt + 1)
  }

  if (!res.ok) throw new Error(`TMDB ${res.status} for movie ${id}`)
  return res.json()
}

/** Run `fn` over `items` with bounded concurrency, preserving input order. */
async function mapPool(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        results[i] = await fn(items[i], i)
      }
    }),
  )
  return results
}

const chunk = (arr, size) =>
  Array.from({ length: Math.ceil(arr.length / size) }, (_, i) =>
    arr.slice(i * size, i * size + size),
  )

async function main() {
  const tmdbToken = loadTmdbToken()

  initializeApp({ credential: cert(loadServiceAccount()) })
  const db = getFirestore()
  const messaging = getMessaging()

  // Every tracked movie across every user, grouped so each is fetched once.
  const watchSnap = await db.collectionGroup('watchlist').get()
  const byMovie = new Map()
  const perUser = new Map()
  for (const doc of watchSnap.docs) {
    const data = doc.data()
    const id = data.movieId ?? Number(doc.id)
    if (!Number.isFinite(id)) continue
    const uid = doc.ref.parent.parent.id
    const count = (perUser.get(uid) ?? 0) + 1
    perUser.set(uid, count)
    if (count > MAX_PER_USER) {
      if (count === MAX_PER_USER + 1) console.warn(`uid=${uid} is over ${MAX_PER_USER} entries; ignoring the rest`)
      continue
    }
    if (!byMovie.has(id)) byMovie.set(id, [])
    byMovie.get(id).push({ uid, ref: doc.ref, ...data })
  }

  const allIds = [...byMovie.keys()]
  console.log(`${allIds.length} unique movies across ${watchSnap.size} watchlist entries`)
  if (!allIds.length) return

  // Existing snapshots tell us which movies are settled and how stale they are.
  const snapshots = new Map()
  for (const ids of chunk(allIds, GET_ALL_CHUNK)) {
    const docs = await db.getAll(...ids.map((id) => db.collection('movies').doc(String(id))))
    docs.forEach((d, i) => d.exists && snapshots.set(ids[i], d.data()))
  }

  // Skip movies where nobody can be notified and the snapshot is still fresh.
  // In steady state most of a mature watchlist is already-streaming titles that
  // everyone has been told about, so this is the difference between checking
  // every movie forever and checking only the ones that can still change.
  const now = Date.now()
  const toCheck = allIds.filter((id) =>
    shouldCheck(
      byMovie.get(id),
      snapshots.get(id)?.lastCheckedAt?.toMillis(),
      now,
      STALE_DAYS,
      snapshots.get(id)?.gone === true,
    ),
  )
  console.log(`${toCheck.length} need checking, ${allIds.length - toCheck.length} settled/skipped`)

  const fetched = await mapPool(toCheck, FETCH_CONCURRENCY, async (id) => {
    try {
      const movie = await fetchMovie(id, tmdbToken)
      return { id, movie, gone: movie === null }
    } catch (err) {
      console.warn(`skip ${id} this run (${err.message}) — still pending, retried next run`)
      return { id, movie: null, gone: false }
    }
  })

  // Per-user prefs: subscribed services (empty means "any"), plus timezone and
  // quiet hours. One read per user per run, cached.
  const prefsCache = new Map()
  async function prefsFor(uid) {
    if (!prefsCache.has(uid)) {
      const doc = await db.collection('users').doc(uid).get()
      const d = doc.exists ? doc.data() : {}
      prefsCache.set(uid, {
        services: Array.isArray(d.services) ? d.services : [],
        timezone: d.timezone ?? 'UTC',
        quietHours: d.quietHours,
      })
    }
    return prefsCache.get(uid)
  }

  const tokenCache = new Map()
  async function tokensFor(uid) {
    if (!tokenCache.has(uid)) {
      const snap = await db.collection('users').doc(uid).collection('fcmTokens').get()
      tokenCache.set(
        uid,
        snap.docs.map((d) => ({ ref: d.ref, token: d.data().token })).filter((t) => t.token),
      )
    }
    return tokenCache.get(uid)
  }

  const runAt = new Date()
  let checked = 0
  let sent = 0
  let deferred = 0

  let failed = 0

  for (const { id: movieId, movie, gone } of fetched) {
    if (gone) {
      // Deleted from TMDB. Recorded so shouldCheck stops fetching it every run.
      console.warn(`movie ${movieId} is gone from TMDB (404)`)
      await db
        .collection('movies')
        .doc(String(movieId))
        .set({ gone: true, lastCheckedAt: FieldValue.serverTimestamp() }, { merge: true })
        .catch((err) => console.error(`  couldn't record ${movieId} as gone: ${err.message}`))
      continue
    }
    if (!movie) continue
    checked++

    const state = computeState(movie)
    const posterPath = movie.poster_path ?? null
    const prev = snapshots.get(movieId)
    const prevCheckedMs = prev?.lastCheckedAt?.toMillis()

    async function processWatcher(watcher) {
      // Already seen it — never alert, but keep the badge fresh below.
      const done = Boolean(watcher.watchedAt)

      // "Free with subscription" is the one event that depends on who's asking:
      // landing on Max means nothing to someone who doesn't have Max.
      const { services, timezone, quietHours } = await prefsFor(watcher.uid)
      const quiet = isQuietNow(quietHours, timezone, runAt)
      const flags = flagsFor(state, services)
      const status = deriveStatus(state, services)

      // `notified` is the send-guard: an event fires at most once per user per
      // movie, so a provider flapping or a missed run never double-notifies.
      const firing = done
        ? []
        : NOTIFY_TYPES.filter(
            (t) => flags[t] && watcher.notify?.[t] && !watcher.notified?.[t],
          )

      // Anything already true when they tracked it, they saw on screen as they
      // tapped Track. Mark it told without a push.
      const known = knownAtTrack(
        watcher.addedAt?.toMillis?.(),
        prevCheckedMs,
        prev?.state ? flagsFor(prev.state, services) : undefined,
        flags,
      )
      const news = firing.filter((t) => !known[t])

      // Inside quiet hours we hold everything back — crucially without marking
      // anything notified, so a later run delivers it rather than the alert
      // being silently swallowed.
      if (news.length && quiet) deferred += news.length

      if (news.length && !quiet) {
        // A film reaching streaming makes several flags true in the same run —
        // it is simultaneously "out digitally", "rentable" and "free on a
        // service". Sending one push per flag means three near-identical
        // notifications for a single real-world event, so send only the most
        // specific one and mark the rest as told.
        const type = ['free', 'rentBuy', 'digital'].find((t) => news.includes(t))
        const msg = composeMessage(type, movie.title, state, services)

        const tokens = await tokensFor(watcher.uid)
        if (tokens.length) {
          const res = await messaging.sendEachForMulticast({
            tokens: tokens.map((t) => t.token),
            data: { title: msg.title, body: msg.body, movieId: String(movieId), type },
          })
          res.responses.forEach((r, i) => {
            const code = r.error?.code
            if (
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-argument'
            ) {
              tokens[i].ref.delete().catch(() => {})
            }
          })
          sent += res.successCount
          console.log(
            `notify uid=${watcher.uid} "${movie.title}" type=${type} ok=${res.successCount}/${tokens.length}`,
          )
        }
        // Durable record of the alert, whether or not a push went out — a
        // notification missed on a lock screen is still findable in the app.
        await db
          .collection('users')
          .doc(watcher.uid)
          .collection('events')
          .add({
            movieId,
            title: movie.title,
            posterPath,
            type,
            headline: msg.title,
            body: msg.body,
            createdAt: FieldValue.serverTimestamp(),
            readAt: null,
          })
      }

      // Every firing type is marked, not just the one we sent — the user has
      // been told the film is available, so the others would be redundant
      // later. Marked even with zero tokens, so nobody is ambushed by a stale
      // alert the day they finally enable notifications. Types they knew about
      // at track time are marked even in quiet hours, since nothing is owed.
      const toMark = quiet ? firing.filter((t) => known[t]) : firing
      if (toMark.length) {
        if (toMark.length > news.length || quiet)
          console.log(`  uid=${watcher.uid} "${movie.title}" already available when tracked; no push`)
        const marks = {}
        for (const t of toMark) marks[`notified.${t}`] = FieldValue.serverTimestamp()
        await watcher.ref.update(marks)
      }

      // Refresh the TMDB content and badge status held on the watchlist doc.
      // None of these change often, so this is normally zero writes — but it
      // saves the client a read per tracked movie on every single page view.
      if (
        watcher.title !== movie.title ||
        watcher.posterPath !== posterPath ||
        !sameStatus(watcher.status, status)
      ) {
        await watcher.ref.update({ title: movie.title, posterPath, status })
      }
    }


    for (const watcher of byMovie.get(movieId)) {
      // One bad record or a transient FCM/Firestore error must cost only this
      // watcher's alert, which is retried next run — not everyone after them.
      try {
        await processWatcher(watcher)
      } catch (err) {
        failed++
        console.error(`  failed uid=${watcher.uid} movie=${movieId}: ${err.message}`)
      }
    }

    await db
      .collection('movies')
      .doc(String(movieId))
      .set(
        {
          title: movie.title,
          posterPath,
          state,
          gone: FieldValue.delete(),
          lastCheckedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      .catch((err) => console.error(`  couldn't save snapshot for ${movieId}: ${err.message}`))
  }

  console.log(
    `Done. Checked ${checked} movies, sent ${sent} notifications` +
      (deferred ? `, deferred ${deferred} for quiet hours` : '') +
      (failed ? `, ${failed} watcher(s) failed and will retry next run.` : '.'),
  )
  // Surface partial failures as an annotation on the run. Not a failed run: a
  // single persistently broken record would otherwise email a failure 4x a day.
  if (failed) console.log(`::warning::${failed} watcher(s) failed this run — see log`)
}

await main()
