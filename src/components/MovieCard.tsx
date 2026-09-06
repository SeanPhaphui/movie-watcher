import { Link } from 'react-router-dom'
import { imageUrl, type MovieSummary } from '../lib/tmdb'
import { useApp } from '../context/AppContext'
import { BookmarkIcon } from './Icons'

/**
 * A film on screens now whose original release was years ago is an anniversary
 * or tie-in re-release — TMDB matches it into In Theaters on its new US release
 * date, but the card shows the primary one, so "Practical Magic 1998" looks
 * like a bug without the label. Two years clears the festival-to-theatres lag
 * that legitimately dates some new films to last year.
 */
const RE_RELEASE_AFTER_YEARS = 2

function isReRelease(releaseDate: string | undefined) {
  if (!releaseDate) return false
  const cutoff = new Date()
  cutoff.setFullYear(cutoff.getFullYear() - RE_RELEASE_AFTER_YEARS)
  return new Date(releaseDate) < cutoff
}

export function MovieCard({
  movie,
  flagReReleases = false,
}: {
  movie: MovieSummary
  flagReReleases?: boolean
}) {
  const { isTracked, track, untrack } = useApp()
  const tracked = isTracked(movie.id)
  const poster = imageUrl(movie.poster_path)
  const year = movie.release_date?.slice(0, 4)
  const reRelease = flagReReleases && isReRelease(movie.release_date)

  return (
    <div className="movie-card">
      <Link to={`/movie/${movie.id}`}>
        <div className="poster-frame">
          {poster ? (
            <img src={poster} alt={movie.title} loading="lazy" />
          ) : (
            <div className="poster-fallback">{movie.title}</div>
          )}
          {reRelease && <div className="re-release-badge">Re-release</div>}
        </div>
        <div className="movie-card-title">{movie.title}</div>
        {year && <div className="movie-card-year">{year}</div>}
      </Link>
      <button
        className={`track-btn${tracked ? ' on' : ''}`}
        aria-label={tracked ? 'Untrack movie' : 'Track movie'}
        onClick={() => (tracked ? untrack(movie.id) : track(movie))}
      >
        <BookmarkIcon size={17} filled={tracked} />
      </button>
    </div>
  )
}

export function MovieGrid({
  movies,
  flagReReleases = false,
}: {
  movies: MovieSummary[]
  flagReReleases?: boolean
}) {
  return (
    <div className="movie-grid">
      {movies.map((m) => (
        <MovieCard key={m.id} movie={m} flagReReleases={flagReReleases} />
      ))}
    </div>
  )
}
