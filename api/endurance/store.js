import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 2;
export const SPORTS = Object.freeze(['run', 'ride', 'swim', 'walk', 'hike', 'row', 'other']);
export const SOURCES = Object.freeze([
  'manual', 'strava_archive', 'garmin_connect', 'health_connect', 'apple_health',
  'fit_file', 'gpx_file', 'tcx_file', 'strava'
]);

const MAX_TRACK_POINTS = 20_000;
const MAX_TRACK_PREVIEW_POINTS = 200;
const MAX_ANALYSIS_SPLITS = 500;
const MAX_ANALYSIS_LAPS = 500;
const MAX_DURATION_SECONDS = 172_800;

export class EnduranceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const bad = (field, message = `invalid ${field}`) => {
  throw new EnduranceError(400, 'invalid-activity', message);
};

function boundedNumber(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER, optional = false } = {}) {
  if (value == null && optional) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) bad(field);
  return n;
}

function normalizeTrack(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_TRACK_POINTS) bad('track');
  return value.map((point, index) => {
    if (!point || typeof point !== 'object' || Array.isArray(point)) bad(`track point ${index + 1}`);
    const lat = boundedNumber(point.lat, 'latitude', { min: -90, max: 90 });
    const lon = boundedNumber(point.lon, 'longitude', { min: -180, max: 180 });
    const ele = boundedNumber(point.ele, 'elevation', { min: -500, max: 10_000, optional: true });
    const time = point.time == null ? null : new Date(point.time).getTime();
    const segment = point.segment == null ? 0 : boundedNumber(point.segment, 'track segment', { min: 0, max: MAX_TRACK_POINTS });
    if (time != null && !Number.isFinite(time)) bad('track time');
    if (!Number.isInteger(segment)) bad('track segment');
    return { lat, lon, ...(ele == null ? {} : { ele }), ...(time == null ? {} : { time }), ...(segment ? { segment } : {}) };
  });
}

function normalizeRunAnalysis(value) {
  if (value == null) return { splits: [], bestEfforts: [] };
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('analysis');
  const splits = value.splits == null ? [] : value.splits;
  const bestEfforts = value.bestEfforts == null ? [] : value.bestEfforts;
  const laps = value.laps == null ? null : value.laps;
  if (!Array.isArray(splits) || splits.length > MAX_ANALYSIS_SPLITS) bad('analysis splits');
  if (!Array.isArray(bestEfforts) || bestEfforts.length > 5) bad('analysis best efforts');
  if (laps != null && (!Array.isArray(laps) || laps.length > MAX_ANALYSIS_LAPS)) bad('analysis laps');
  return {
    splits: splits.map((split, index) => {
      if (!split || typeof split !== 'object' || Array.isArray(split)) bad(`analysis split ${index + 1}`);
      const km = boundedNumber(split.km, 'analysis split km', { min: 1, max: MAX_ANALYSIS_SPLITS });
      if (!Number.isInteger(km)) bad('analysis split km');
      return {
        km,
        durationSeconds: boundedNumber(split.durationSeconds, 'analysis split duration', { min: 0.1, max: MAX_DURATION_SECONDS }),
        paceSecondsPerKm: boundedNumber(split.paceSecondsPerKm, 'analysis split pace', { min: 0.1, max: MAX_DURATION_SECONDS }),
      };
    }),
    bestEfforts: bestEfforts.map((effort, index) => {
      if (!effort || typeof effort !== 'object' || Array.isArray(effort)) bad(`analysis effort ${index + 1}`);
      const label = String(effort.label || '');
      if (!['1 km', '5 km', '10 km', 'Half marathon', 'Marathon'].includes(label)) bad('analysis effort label');
      return {
        label,
        distanceMeters: boundedNumber(effort.distanceMeters, 'analysis effort distance', { min: 1, max: 500_000 }),
        durationSeconds: boundedNumber(effort.durationSeconds, 'analysis effort duration', { min: 0.1, max: MAX_DURATION_SECONDS }),
      };
    }),
    ...(laps == null ? {} : { laps: laps.map((lap, index) => {
      if (!lap || typeof lap !== 'object' || Array.isArray(lap)) bad(`analysis lap ${index + 1}`);
      const number = boundedNumber(lap.number, 'analysis lap number', { min: 1, max: MAX_ANALYSIS_LAPS });
      if (!Number.isInteger(number)) bad('analysis lap number');
      const durationSeconds = boundedNumber(lap.durationSeconds, 'analysis lap duration', { min: 0.1, max: MAX_DURATION_SECONDS, optional: true });
      const distanceMeters = boundedNumber(lap.distanceMeters, 'analysis lap distance', { min: 0.1, max: 500_000, optional: true });
      const paceSecondsPerKm = boundedNumber(lap.paceSecondsPerKm, 'analysis lap pace', { min: 0.1, max: MAX_DURATION_SECONDS, optional: true });
      const avgHeartRate = boundedNumber(lap.avgHeartRate, 'analysis lap average heart rate', { min: 25, max: 250, optional: true });
      const maxHeartRate = boundedNumber(lap.maxHeartRate, 'analysis lap maximum heart rate', { min: 25, max: 250, optional: true });
      if (durationSeconds == null && distanceMeters == null) bad(`analysis lap ${index + 1}`);
      if (avgHeartRate != null && maxHeartRate != null && avgHeartRate > maxHeartRate) bad(`analysis lap ${index + 1} heart rate`);
      return {
        number,
        ...(durationSeconds == null ? {} : { durationSeconds }),
        ...(distanceMeters == null ? {} : { distanceMeters }),
        ...(paceSecondsPerKm == null ? {} : { paceSecondsPerKm }),
        ...(avgHeartRate == null ? {} : { avgHeartRate }),
        ...(maxHeartRate == null ? {} : { maxHeartRate }),
      };
    }) })
  };
}

export function normalizeActivity(input, { id = randomUUID(), now = Date.now() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) bad('activity');
  const sport = String(input.sport || '');
  if (!SPORTS.includes(sport)) bad('sport');
  const source = String(input.source || 'manual');
  if (!SOURCES.includes(source)) bad('source');
  const startedAt = input.startedAt == null || input.startedAt === '' ? NaN : new Date(input.startedAt).getTime();
  if (!Number.isFinite(startedAt)) bad('startedAt');
  const sourceId = input.sourceId == null || input.sourceId === '' ? null : String(input.sourceId);
  if (sourceId && sourceId.length > 200) bad('sourceId');
  const durationSeconds = boundedNumber(input.durationSeconds, 'durationSeconds', { max: MAX_DURATION_SECONDS });
  const distanceMeters = boundedNumber(input.distanceMeters, 'distanceMeters', { max: 500_000, optional: true });
  const elevationGainMeters = boundedNumber(input.elevationGainMeters, 'elevationGainMeters', { max: 100_000, optional: true });
  const avgHeartRate = boundedNumber(input.avgHeartRate, 'avgHeartRate', { min: 25, max: 250, optional: true });
  const maxHeartRate = boundedNumber(input.maxHeartRate, 'maxHeartRate', { min: 25, max: 250, optional: true });
  if (avgHeartRate != null && maxHeartRate != null && avgHeartRate > maxHeartRate) bad('heart rate');
  const name = input.name == null ? '' : String(input.name).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  const notes = input.notes == null ? '' : String(input.notes).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, 2000);
  return {
    id,
    source,
    sourceId,
    sport,
    name,
    startedAt,
    durationSeconds,
    distanceMeters,
    elevationGainMeters,
    avgHeartRate,
    maxHeartRate,
    notes,
    track: normalizeTrack(input.track),
    analysis: normalizeRunAnalysis(input.analysis),
    createdAt: now,
    updatedAt: now,
  };
}

function fromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    source: row.source,
    sourceId: row.source_id,
    sport: row.sport,
    name: row.name,
    startedAt: new Date(row.started_at).toISOString(),
    durationSeconds: row.duration_seconds,
    distanceMeters: row.distance_meters,
    elevationGainMeters: row.elevation_gain_meters,
    avgHeartRate: row.avg_heart_rate,
    maxHeartRate: row.max_heart_rate,
    notes: row.notes,
    track: JSON.parse(row.track_json),
    analysis: JSON.parse(row.analysis_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function previewTrack(track) {
  if (track.length <= MAX_TRACK_PREVIEW_POINTS) return track;
  const preview = [];
  for (let index = 0; index < MAX_TRACK_PREVIEW_POINTS; index++) {
    const sourceIndex = Math.round(index * (track.length - 1) / (MAX_TRACK_PREVIEW_POINTS - 1));
    preview.push(track[sourceIndex]);
  }
  return preview;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current > SCHEMA_VERSION) throw new Error(`endurance database version ${current} is newer than supported version ${SCHEMA_VERSION}`);
  if (current === SCHEMA_VERSION) return;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (current < 1) {
      db.exec(`
        CREATE TABLE activities (
          user_id TEXT NOT NULL,
          id TEXT NOT NULL,
          source TEXT NOT NULL,
          source_id TEXT,
          sport TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '',
          started_at INTEGER NOT NULL,
          duration_seconds REAL NOT NULL,
          distance_meters REAL,
          elevation_gain_meters REAL,
          avg_heart_rate REAL,
          max_heart_rate REAL,
          notes TEXT NOT NULL DEFAULT '',
          track_json TEXT NOT NULL DEFAULT '[]',
          analysis_json TEXT NOT NULL DEFAULT '{"splits":[],"bestEfforts":[]}',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, id),
          UNIQUE (user_id, source, source_id)
        );
        CREATE INDEX activities_user_started ON activities (user_id, started_at DESC, id DESC);
        CREATE TABLE plans (
          user_id TEXT NOT NULL,
          id TEXT NOT NULL,
          sport TEXT NOT NULL,
          goal TEXT NOT NULL,
          starts_on TEXT NOT NULL,
          ends_on TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          plan_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, id)
        );
        CREATE TABLE planned_sessions (
          user_id TEXT NOT NULL,
          id TEXT NOT NULL,
          plan_id TEXT,
          scheduled_on TEXT NOT NULL,
          sport TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          target_json TEXT NOT NULL DEFAULT '{}',
          completed_activity_id TEXT,
          status TEXT NOT NULL DEFAULT 'planned',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, id),
          FOREIGN KEY (user_id, plan_id) REFERENCES plans (user_id, id) ON DELETE CASCADE,
          FOREIGN KEY (user_id, completed_activity_id) REFERENCES activities (user_id, id)
        );
        CREATE INDEX planned_sessions_user_date ON planned_sessions (user_id, scheduled_on);
        CREATE TABLE connectors (
          user_id TEXT NOT NULL,
          id TEXT NOT NULL,
          provider TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'connected',
          encrypted_secrets TEXT NOT NULL DEFAULT '{}',
          config_json TEXT NOT NULL DEFAULT '{}',
          cursor_json TEXT NOT NULL DEFAULT '{}',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, id),
          UNIQUE (user_id, provider)
        );
        PRAGMA user_version = 2;
      `);
    } else if (current < 2) {
      db.exec(`
        ALTER TABLE activities ADD COLUMN analysis_json TEXT NOT NULL DEFAULT '{"splits":[],"bestEfforts":[]}';
        PRAGMA user_version = 2;
      `);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createEnduranceStore({ file, now = Date.now }) {
  if (typeof file !== 'string' || !file) throw new TypeError('endurance database file is required');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const target of [file, `${file}-wal`, `${file}-shm`]) {
    const fd = fs.openSync(target, 'a', 0o600);
    fs.closeSync(fd);
    try { fs.chmodSync(target, 0o600); } catch { /* a host bind mount may not permit chmod */ }
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  migrate(db);
  try { fs.chmodSync(file, 0o600); } catch { /* a host bind mount may not permit chmod */ }

  const insertActivity = db.prepare(`
    INSERT INTO activities (
      user_id, id, source, source_id, sport, name, started_at, duration_seconds,
      distance_meters, elevation_gain_meters, avg_heart_rate, max_heart_rate,
      notes, track_json, analysis_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, source, source_id) DO UPDATE SET
      sport = excluded.sport,
      name = excluded.name,
      started_at = excluded.started_at,
      duration_seconds = excluded.duration_seconds,
      distance_meters = excluded.distance_meters,
      elevation_gain_meters = excluded.elevation_gain_meters,
      avg_heart_rate = excluded.avg_heart_rate,
      max_heart_rate = excluded.max_heart_rate,
      notes = excluded.notes,
      track_json = excluded.track_json,
      analysis_json = excluded.analysis_json,
      updated_at = excluded.updated_at
  `);
  const getBySource = db.prepare('SELECT * FROM activities WHERE user_id = ? AND source = ? AND source_id = ?');
  const getById = db.prepare('SELECT * FROM activities WHERE user_id = ? AND id = ?');
  const countBySource = db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND source = ? AND source_id = ?');
  const list = db.prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?');
  const remove = db.prepare('DELETE FROM activities WHERE user_id = ? AND id = ?');
  const summaryRows = db.prepare('SELECT started_at, sport, duration_seconds, distance_meters FROM activities WHERE user_id = ? AND started_at >= ? ORDER BY started_at ASC');

  return {
    schemaVersion: SCHEMA_VERSION,
    upsertActivity(userId, input) {
      if (typeof userId !== 'string' || !userId || userId.length > 100) throw new TypeError('valid user id is required');
      const activity = normalizeActivity(input, { now: now() });
      const existed = activity.sourceId != null && !!countBySource.get(userId, activity.source, activity.sourceId);
      insertActivity.run(
        userId, activity.id, activity.source, activity.sourceId, activity.sport, activity.name,
        activity.startedAt, activity.durationSeconds, activity.distanceMeters, activity.elevationGainMeters,
        activity.avgHeartRate, activity.maxHeartRate, activity.notes, JSON.stringify(activity.track), JSON.stringify(activity.analysis),
        activity.createdAt, activity.updatedAt
      );
      const row = activity.sourceId == null ? getById.get(userId, activity.id) : getBySource.get(userId, activity.source, activity.sourceId);
      return { activity: fromRow(row), created: !existed };
    },
    getActivity(userId, id) {
      return fromRow(getById.get(userId, id));
    },
    listActivities(userId, { limit = 50, offset = 0 } = {}) {
      const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 50)));
      const safeOffset = Math.max(0, Math.min(100_000, Math.trunc(Number(offset) || 0)));
      return list.all(userId, safeLimit, safeOffset).map(row => {
        const activity = fromRow(row);
        activity.track = previewTrack(activity.track);
        return activity;
      });
    },
    deleteActivity(userId, id) {
      db.prepare('UPDATE planned_sessions SET completed_activity_id = NULL WHERE user_id = ? AND completed_activity_id = ?').run(userId, id);
      return remove.run(userId, id).changes > 0;
    },
    summary(userId, { days = 90 } = {}) {
      const periodDays = Math.max(1, Math.min(365, Math.trunc(Number(days) || 90)));
      const since = now() - periodDays * 86_400_000;
      const rows = summaryRows.all(userId, since);
      const total = { activities: rows.length, durationSeconds: 0, distanceMeters: 0 };
      const bySport = new Map();
      const weekly = new Map();
      for (const row of rows) {
        total.durationSeconds += row.duration_seconds;
        total.distanceMeters += row.distance_meters || 0;
        const sport = bySport.get(row.sport) || { sport: row.sport, activities: 0, durationSeconds: 0, distanceMeters: 0 };
        sport.activities++;
        sport.durationSeconds += row.duration_seconds;
        sport.distanceMeters += row.distance_meters || 0;
        bySport.set(row.sport, sport);

        const date = new Date(row.started_at);
        const day = (date.getUTCDay() + 6) % 7;
        date.setUTCHours(0, 0, 0, 0);
        date.setUTCDate(date.getUTCDate() - day);
        const weekStart = date.toISOString().slice(0, 10);
        const week = weekly.get(weekStart) || { weekStart, activities: 0, durationSeconds: 0, distanceMeters: 0 };
        week.activities++;
        week.durationSeconds += row.duration_seconds;
        week.distanceMeters += row.distance_meters || 0;
        weekly.set(weekStart, week);
      }
      return {
        days: periodDays,
        totals: total,
        bySport: [...bySport.values()].sort((a, b) => b.activities - a.activities || a.sport.localeCompare(b.sport)),
        weekly: [...weekly.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
      };
    },
    close() { db.close(); },
    _db: db,
  };
}
