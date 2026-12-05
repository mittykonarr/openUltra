import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { formatDuration, formatPace, mergeActivitySummaries, paceSecondsPerKm, summarizeActivities } from '../lib/endurance.js'
import { analyzeRun } from '../lib/endurance-analysis.js'
import { parseGpx, routePolylines } from '../lib/gpx.js'
import { parseTcx } from '../lib/tcx.js'
import { parseFit } from '../lib/fit-import.js'
import { sessionLoad } from '../lib/endurance-load.js'
import { t } from '../lib/i18n.js'
import { uid } from '../lib/format.js'
import { useStore } from '../store/useStore.js'
import { Button, TextField } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { activitiesOf, SPORT_LABEL, withActivity } from '../lib/activities.js'
import { distText } from '../components/ActivitySheet.jsx'

const SPORTS = ['run', 'ride', 'swim', 'walk', 'hike', 'row']
const LABELS = { run: 'Run', ride: 'Ride', swim: 'Swim', walk: 'Walk', hike: 'Hike', row: 'Rowing' }
const dateToday = () => {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
const freshForm = () => ({ sport: 'run', date: dateToday(), duration: '', distance: '', name: '' })
const localRecord = activity => {
  const start = activity.at || new Date(`${activity.d}T12:00:00`).getTime()
  return {
    id: activity.id,
    source: activity.src,
    sourceId: null,
    sport: activity.sport,
    name: activity.title || '',
    startedAt: new Date(start).toISOString(),
    durationSeconds: activity.min * 60,
    distanceMeters: activity.km ? activity.km * 1000 : null,
    perceivedExertion: activity.perceivedExertion,
    avgHeartRate: null,
    notes: activity.note || '',
    track: [],
    analysis: { splits: [], bestEfforts: [] }
  }
}
const stateSourceForApi = {
  manual: 'manual',
  health_connect: 'hc',
  apple_health: 'ah',
  garmin_connect: 'garmin',
  strava: 'import',
  strava_archive: 'import',
  fit_file: 'import',
  gpx_file: 'import',
  tcx_file: 'import'
}

function ActivityRow({ activity, S, onRate }) {
  const pace = formatPace(paceSecondsPerKm(activity))
  const distance = activity.distanceMeters == null ? '–' : distText(S, activity.distanceMeters / 1000)
  const routes = routePolylines(activity.track)
  const analysis = activity.analysis || { splits: [], bestEfforts: [] }
  const laps = Array.isArray(analysis.laps) ? analysis.laps : []
  const load = sessionLoad(activity)
  return <article className="card" data-endurance-activity={activity.id}>
    <div className="row between" style={{ alignItems: 'flex-start' }}>
      <div>
        <h3 style={{ margin: 0 }}>{activity.name || t(SPORT_LABEL[activity.sport] || 'Activity')}</h3>
        <div className="small muted">{new Date(activity.startedAt).toLocaleDateString()} · {t(SPORT_LABEL[activity.sport] || 'Activity')}</div>
      </div>
      <Icon name="mapPin" />
    </div>
    <div className="row" style={{ gap: 16, marginTop: 12, flexWrap: 'wrap' }}>
      <span>{distance}</span>
      <span>{formatDuration(activity.durationSeconds)}</span>
      {pace && <span>{pace}</span>}
      {activity.avgHeartRate != null && <span>{Math.round(activity.avgHeartRate)} bpm avg</span>}
      {load != null && <span>{t('Session load')}: {load} AU</span>}
    </div>
    <label className="small" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
      {t('Rate effort (RPE)')}
      <select className="field" value={activity.perceivedExertion ?? ''} onChange={event => onRate(activity, event.target.value)}>
        <option value="">{t('Not rated')}</option>
        {Array.from({ length: 10 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>
    {routes.length > 0 && <svg viewBox="0 0 300 72" role="img" aria-label={t('Route preview')} style={{ display: 'block', width: '100%', maxHeight: 72, marginTop: 10, color: 'var(--accent)' }}>
      {routes.map((points, index) => <polyline key={index} points={points} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>}
    {analysis.splits.length > 0 && <div className="small muted" style={{ marginTop: 8 }}>
      {t('Kilometre splits')}: {analysis.splits.slice(0, 5).map(split => `${split.km}: ${formatPace(split.paceSecondsPerKm)}`).join(' · ')}
    </div>}
    {analysis.bestEfforts.length > 0 && <div className="small muted" style={{ marginTop: 4 }}>
      {t('Best efforts')}: {analysis.bestEfforts.slice(0, 3).map(effort => `${effort.label} ${formatDuration(effort.durationSeconds)}`).join(' · ')}
    </div>}
    {laps.length > 0 && <details className="small" style={{ marginTop: 8 }}>
      <summary>{t('Laps and intervals')} ({laps.length})</summary>
      <div style={{ marginTop: 6 }}>
        {laps.map(lap => <div className="row between muted" key={lap.number} style={{ gap: 8, padding: '3px 0' }}>
          <span>
            {t('Lap {0}', lap.number)}
            {lap.distanceMeters != null && ` · ${distText(S, lap.distanceMeters / 1000)}`}
            {lap.avgHeartRate != null && ` · ${Math.round(lap.avgHeartRate)} bpm`}
          </span>
          <span>{lap.durationSeconds != null && formatDuration(lap.durationSeconds)}{lap.paceSecondsPerKm != null && ` · ${formatPace(lap.paceSecondsPerKm)}`}</span>
        </div>)}
      </div>
    </details>}
  </article>
}

export default function Activities() {
  const navigate = useNavigate()
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const [remoteActivities, setRemoteActivities] = useState([])
  const [serverSummary, setServerSummary] = useState(null)
  const [form, setForm] = useState(freshForm)
  const [importedTrack, setImportedTrack] = useState(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [stravaImporting, setStravaImporting] = useState(false)
  const [stravaBefore, setStravaBefore] = useState(null)
  const [stravaMessage, setStravaMessage] = useState('')
  const [error, setError] = useState('')
  const activityInput = useRef(null)
  const localActivities = useMemo(() => activitiesOf(S).map(localRecord), [S.activities])
  const activities = useMemo(() => {
    const ratings = new Map(localActivities.map(activity => [activity.id, activity.perceivedExertion]))
    const mirrored = new Set(remoteActivities.map(activity => `ultra:${activity.id}`))
    const remote = remoteActivities.map(activity => ({
      ...activity,
      stateKey: `ultra:${activity.id}`,
      perceivedExertion: ratings.get(`ultra:${activity.id}`)
    }))
    return [...remote, ...localActivities.filter(activity => !mirrored.has(activity.id))]
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
  }, [remoteActivities, localActivities])
  const localSummary = useMemo(() => summarizeActivities(localActivities.filter(activity => !activity.id.startsWith('ultra:'))), [localActivities])
  const summary = useMemo(() => mergeActivitySummaries(serverSummary || summarizeActivities([]), localSummary), [serverSummary, localSummary])

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    setError('')
    try {
      const [list, totals] = await Promise.all([
        api('/api/endurance/activities?limit=100'),
        api('/api/endurance/summary?days=90')
      ])
      setRemoteActivities(list.activities)
      setServerSummary(totals)
    } catch (e) {
      setError(e.message || t('Could not load activities'))
    } finally {
      setLoading(false)
    }
  }, [user?.id])

  useEffect(() => { load() }, [load])

  const importStrava = async () => {
    setStravaImporting(true)
    setError('')
    setStravaMessage('')
    try {
      const result = await api('/api/endurance/strava/import', {
        method: 'POST',
        body: JSON.stringify({ days: 90, ...(stravaBefore ? { before: stravaBefore } : {}) })
      })
      setStravaBefore(result.hasMore ? result.nextBefore : null)
      setStravaMessage(t(result.hasMore
        ? 'Imported {0} Strava activities. Import again for older activities.'
        : 'Imported {0} Strava activities.', result.imported))
      await load()
    } catch (e) {
      const message = e.code === 'connect' ? t('Connect Strava first in Settings → Integrations.')
        : e.code === 'scope' ? t('Reconnect Strava and allow access to read your activities.')
          : e.message || t('Could not import Strava activities')
      setError(message)
    } finally {
      setStravaImporting(false)
    }
  }

  const save = async event => {
    event.preventDefault()
    const durationMinutes = Number(form.duration)
    const distanceKm = form.distance === '' ? null : Number(form.distance)
    if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || (distanceKm != null && (!Number.isFinite(distanceKm) || distanceKm <= 0))) {
      setError(t('Enter a positive duration and, if known, a positive distance.'))
      return
    }
    if (!form.date || form.date > dateToday()) {
      setError(t('Choose a valid date that is not in the future.'))
      return
    }
    setSaving(true)
    setError('')
    try {
      const startedAt = importedTrack?.startedAt || new Date(`${form.date}T12:00:00`).toISOString()
      const durationSeconds = importedTrack?.durationSeconds ?? Math.round(durationMinutes * 60)
      const distanceMeters = importedTrack?.distanceMeters ?? (distanceKm == null ? null : distanceKm * 1000)
      const legacy = {
        d: form.date,
        sport: form.sport,
        min: Math.max(1, Math.round(durationSeconds / 60)),
        ...(distanceMeters == null ? {} : { km: distanceMeters / 1000 }),
        at: Date.parse(startedAt),
        title: form.name.trim(),
        src: importedTrack ? 'import' : 'manual'
      }
      if (user) {
        const source = importedTrack ? importedTrack.source : 'manual'
        const result = await api('/api/endurance/activities', {
          method: 'POST',
          body: JSON.stringify({
            activity: {
              source,
              sourceId: importedTrack?.sourceId || uid(),
              sport: form.sport,
              name: form.name.trim(),
              startedAt,
              durationSeconds,
              distanceMeters,
              ...(importedTrack?.avgHeartRate == null ? {} : { avgHeartRate: importedTrack.avgHeartRate }),
              ...(importedTrack?.maxHeartRate == null ? {} : { maxHeartRate: importedTrack.maxHeartRate }),
              ...(importedTrack ? {
                elevationGainMeters: importedTrack.elevationGainMeters,
                track: importedTrack.track,
                analysis: form.sport === 'run'
                  ? (importedTrack.sport && importedTrack.sport !== 'run' ? analyzeRun(importedTrack.track) : importedTrack.analysis)
                  : { splits: [], bestEfforts: [] }
              } : {})
            }
          })
        })
        legacy.src = stateSourceForApi[result.activity.source] || 'manual'
        update(state => { state.activities = withActivity(state.activities, `ultra:${result.activity.id}`, legacy) })
      } else {
        update(state => { state.activities = withActivity(state.activities, 'm' + uid(), legacy) })
      }
      setForm(freshForm())
      setImportedTrack(null)
      if (user) await load()
    } catch (e) {
      setError(e.message || t('Could not save activity'))
    } finally {
      setSaving(false)
    }
  }

  const rateActivity = (activity, value) => {
    const perceivedExertion = value === '' ? null : Number(value)
    const startedAt = Date.parse(activity.startedAt)
    const durationSeconds = Number(activity.durationSeconds)
    const distanceMeters = Number(activity.distanceMeters)
    const legacy = {
      d: Number.isFinite(startedAt) ? new Date(startedAt).toISOString().slice(0, 10) : activity.d,
      sport: activity.sport,
      min: Math.max(1, Math.round(durationSeconds / 60)),
      ...(Number.isFinite(distanceMeters) && distanceMeters > 0 ? { km: distanceMeters / 1000 } : {}),
      ...(Number.isFinite(startedAt) && startedAt > 0 ? { at: startedAt } : {}),
      title: activity.name || '',
      src: stateSourceForApi[activity.source] || activity.source || 'manual',
      ...(perceivedExertion == null ? {} : { perceivedExertion })
    }
    update(state => {
      state.activities = withActivity(state.activities, activity.stateKey || activity.id, legacy)
    })
  }

  const importActivityFile = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    try {
      const isTcx = /\.tcx$/i.test(file.name) || file.type === 'application/vnd.garmin.tcx+xml'
      const isFit = /\.fit$/i.test(file.name) || file.type === 'application/vnd.ant.fit' || file.type === 'application/vnd.garmin.fit'
      if (file.size > 10 * 1024 * 1024) {
        throw new Error(isFit
          ? 'Choose a non-empty FIT file smaller than 10 MB.'
          : t(isTcx ? 'Choose a non-empty TCX file smaller than 10 MB.' : 'Choose a non-empty GPX file smaller than 10 MB.'))
      }
      const bytes = isFit ? await file.arrayBuffer() : null
      const text = isFit ? null : await file.text()
      const parsed = isFit ? await parseFit(bytes, file.name) : isTcx ? parseTcx(text) : parseGpx(text)
      parsed.analysis ||= (parsed.sport || 'run') === 'run' ? analyzeRun(parsed.track) : { splits: [], bestEfforts: [] }
      if (!globalThis.crypto?.subtle) throw new Error(t('Secure file fingerprinting is unavailable in this browser.'))
      const digest = await globalThis.crypto.subtle.digest('SHA-256', isFit ? bytes : new TextEncoder().encode(text))
      const sourceId = 'sha256:' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
      setImportedTrack({ ...parsed, source: isFit ? 'fit_file' : isTcx ? 'tcx_file' : 'gpx_file', sourceId })
      setForm({
        sport: parsed.sport || 'run',
        date: parsed.startedAt.slice(0, 10),
        duration: (parsed.durationSeconds / 60).toFixed(1),
        distance: (parsed.distanceMeters / 1000).toFixed(2),
        name: parsed.name
      })
    } catch (e) {
      setError((typeof e === 'string' ? e : e.message) || t('Could not read GPX file'))
    }
  }

  return <>
    <div className="hdr">
      <div style={{ flex: 1 }}>
        <h1>{t('Activities')}</h1>
        <div className="sub">{t('Sport outside the gym. It shows in your history and calendar and tires the muscles it used, but adds no sets.')}</div>
      </div>
      <Icon name="mapPin" />
    </div>
    <Button type="button" variant="ghost" icon="figureRun" onClick={() => navigate('/endurance-plan')}>{t('Training plan')}</Button>
    {user && config?.integrations?.providers?.includes('strava') && <section className="card">
      <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>{t('Strava')}</strong>
          <div className="small muted">{t('Import up to 100 activities from the last 90 days at a time.')}</div>
          {stravaMessage && <div className="small" role="status">{stravaMessage}</div>}
        </div>
        <Button type="button" variant="ghost" icon="download" disabled={stravaImporting} onClick={importStrava}>
          {stravaImporting ? t('Importing…') : stravaBefore ? t('Import older activities') : t('Import from Strava')}
        </Button>
      </div>
    </section>}
    {error && <div className="card" role="alert" style={{ borderColor: 'var(--red)' }}>{error}</div>}
    {summary.totals.activities > 0 && <div className="row" style={{ gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
      <div className="card" style={{ flex: '1 1 130px' }}>
        <div className="small muted">{t('Last 90 days')}</div>
        <strong>{summary.totals.activities} {t('Activities')}</strong>
      </div>
      <div className="card" style={{ flex: '1 1 130px' }}>
        <div className="small muted">{t('Distance')}</div>
        <strong>{distText(S, summary.totals.distanceMeters / 1000)}</strong>
      </div>
      <div className="card" style={{ flex: '1 1 130px' }}>
        <div className="small muted">{t('Training time')}</div>
        <strong>{formatDuration(summary.totals.durationSeconds)}</strong>
      </div>
    </div>}
    {summary.weekly.length > 0 && <section className="card" aria-label={t('Weekly trend')}>
      <h2 style={{ marginTop: 0 }}>{t('Weekly trend')}</h2>
      {summary.weekly.slice(-4).map(week => <div className="row between small" key={week.weekStart} style={{ padding: '5px 0' }}>
        <span>{new Date(`${week.weekStart}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        <span>{distText(S, week.distanceMeters / 1000)} · {formatDuration(week.durationSeconds)}</span>
      </div>)}
    </section>}
    <section className="card" aria-labelledby="activity-form-heading">
      <h2 id="activity-form-heading" style={{ marginTop: 0 }}>{t('Log an activity')}</h2>
      <form onSubmit={save} style={{ display: 'grid', gap: 10 }}>
        {user && <>
          <input ref={activityInput} type="file" accept=".gpx,.tcx,.fit,application/gpx+xml,application/vnd.garmin.tcx+xml,application/vnd.ant.fit,application/vnd.garmin.fit,application/xml,text/xml" hidden onChange={importActivityFile} />
          {importedTrack
            ? <div className="row between small"><span>{importedTrack.track.length} GPS points · {distText(S, importedTrack.distanceMeters / 1000)}</span>
              <button type="button" className="btn ghost" onClick={() => { setImportedTrack(null); setForm(freshForm()) }}>{t('Remove')}</button></div>
            : <Button type="button" variant="ghost" icon="upload" onClick={() => activityInput.current?.click()}>{t('Import')}</Button>}
        </>}
        <label className="small">{t('Sport')}
          <select className="field" value={form.sport} onChange={e => setForm({ ...form, sport: e.target.value })}>
            {SPORTS.map(sport => <option key={sport} value={sport}>{t(LABELS[sport])}</option>)}
          </select>
        </label>
        <label className="small">{t('Date')}
          <TextField type="date" value={form.date} max={dateToday()} required disabled={!!importedTrack} onChange={e => setForm({ ...form, date: e.target.value })} />
        </label>
        <label className="small">{t('Activity name')}
          <TextField value={form.name} maxLength={120} placeholder={t('Optional')} onChange={e => setForm({ ...form, name: e.target.value })} />
        </label>
        <div className="row" style={{ gap: 10 }}>
          <label className="small" style={{ flex: 1 }}>{t('Duration')} ({t('min')})
            <TextField inputMode="decimal" type="number" min="1" max="2880" step="0.1" value={form.duration} required disabled={!!importedTrack}
              onChange={e => setForm({ ...form, duration: e.target.value })} />
          </label>
          <label className="small" style={{ flex: 1 }}>{t('Distance')} (km)
            <TextField inputMode="decimal" type="number" min="0.01" max="500" step="0.01" value={form.distance} disabled={!!importedTrack}
              onChange={e => setForm({ ...form, distance: e.target.value })} />
          </label>
        </div>
        <Button variant="primary" icon="plus" disabled={saving}>{saving ? t('Saving…') : t('Save')}</Button>
      </form>
      {!user && <div className="small muted" style={{ marginTop: 10 }}>{t('Guest activities stay on this device until you sign in and sync.')}</div>}
    </section>
    <div className="row between" style={{ margin: '18px 0 8px' }}>
      <h2 style={{ margin: 0 }}>{t('Activities')}</h2>
      {user && <button className="iconbtn" onClick={load} aria-label={t('Refresh')} disabled={loading}><Icon name="repeat" /></button>}
    </div>
    {loading && activities.length === 0
      ? <p className="small muted">{t('Loading…')}</p>
      : activities.length
        ? <div className="list">{activities.map(activity => <ActivityRow key={activity.id} activity={activity} S={S} onRate={rateActivity} />)}</div>
        : <EmptyState icon="mapPin" text={t('Your saved runs and other endurance activities will appear here.')} />}
  </>
}
