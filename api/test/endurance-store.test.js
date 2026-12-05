import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createEnduranceStore, EnduranceError, SCHEMA_VERSION } from '../endurance/store.js';

function temporaryStore(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openultra-endurance-'));
  const file = path.join(dir, 'endurance.sqlite');
  const store = createEnduranceStore({ file, ...options });
  t.after(() => {
    try { store.close(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  return { store, file };
}

const run = (overrides = {}) => ({
  source: 'strava_archive',
  sourceId: 'activity-42',
  sport: 'run',
  name: 'Easy run',
  startedAt: '2025-03-01T08:00:00.000Z',
  durationSeconds: 2700,
  distanceMeters: 8000,
  avgHeartRate: 142,
  track: [{ lat: 51.5, lon: -0.12, ele: 12, time: '2025-03-01T08:00:00.000Z' }],
  ...overrides,
});

test('creates the schema once and leaves its version stable on reopen', t => {
  const { store, file } = temporaryStore(t);
  assert.equal(store.schemaVersion, SCHEMA_VERSION);
  const reopened = createEnduranceStore({ file });
  t.after(() => reopened.close());
  assert.equal(reopened._db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
});

test('migrates version-one activities and gives them empty run analysis', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openultra-endurance-v1-'));
  const file = path.join(dir, 'endurance.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE activities (
      user_id TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT,
      sport TEXT NOT NULL, name TEXT NOT NULL, started_at INTEGER NOT NULL,
      duration_seconds REAL NOT NULL, distance_meters REAL, elevation_gain_meters REAL,
      avg_heart_rate REAL, max_heart_rate REAL, notes TEXT NOT NULL, track_json TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, id),
      UNIQUE (user_id, source, source_id)
    );
    INSERT INTO activities VALUES (
      'user-a', 'old-1', 'gpx_file', 'old-source', 'run', 'Old run', 1772352000000,
      1200, 5000, NULL, NULL, NULL, '', '[]', 1772352000000, 1772352000000
    );
    PRAGMA user_version = 1;
  `);
  db.close();
  const store = createEnduranceStore({ file });
  t.after(() => { try { store.close(); } finally { fs.rmSync(dir, { recursive: true, force: true }); } });

  assert.equal(store.schemaVersion, 2);
  assert.deepEqual(store.listActivities('user-a')[0].analysis, { splits: [], bestEfforts: [] });
  assert.equal(store._db.prepare('PRAGMA user_version').get().user_version, 2);
});

test('source imports are idempotent and records are isolated by user', t => {
  const { store } = temporaryStore(t, { now: () => Date.parse('2025-03-02T00:00:00Z') });
  const first = store.upsertActivity('user-a', run());
  assert.equal(first.created, true);
  const duplicate = store.upsertActivity('user-a', run({ durationSeconds: 2600 }));
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.activity.id, first.activity.id);
  assert.equal(duplicate.activity.durationSeconds, 2600);
  assert.equal(store.listActivities('user-a').length, 1);
  assert.equal(store.listActivities('user-b').length, 0);
  assert.equal(store.getActivity('user-b', first.activity.id), null);
  assert.equal(store.deleteActivity('user-b', first.activity.id), false);
  assert.equal(store.deleteActivity('user-a', first.activity.id), true);
  assert.equal(store.getActivity('user-a', first.activity.id), null);
});

test('validates sport, measurements, and route point bounds', t => {
  const { store } = temporaryStore(t);
  assert.throws(() => store.upsertActivity('user-a', run({ sport: 'weight-training' })), EnduranceError);
  assert.throws(() => store.upsertActivity('user-a', run({ avgHeartRate: 230, maxHeartRate: 190 })), EnduranceError);
  assert.throws(() => store.upsertActivity('user-a', run({ track: [{ lat: 91, lon: 0 }] })), EnduranceError);
  assert.throws(() => store.upsertActivity('user-a', run({ track: [{ lat: 0, lon: 0, segment: 1.5 }] })), EnduranceError);
  const saved = store.upsertActivity('user-a', run({ track: [{ lat: 0, lon: 0 }, { lat: 1, lon: 1, segment: 1 }] }));
  assert.deepEqual(saved.activity.track, [{ lat: 0, lon: 0 }, { lat: 1, lon: 1, segment: 1 }]);
});

test('activity listings bound route preview size while single-activity reads retain full tracks', t => {
  const { store } = temporaryStore(t);
  const track = Array.from({ length: 1_000 }, (_, index) => ({ lat: 40 + index / 100_000, lon: -70 + index / 100_000 }));
  const saved = store.upsertActivity('user-a', run({ track })).activity;
  const listed = store.listActivities('user-a')[0];

  assert.equal(listed.track.length, 200);
  assert.deepEqual(listed.track[0], track[0]);
  assert.deepEqual(listed.track[listed.track.length - 1], track[track.length - 1]);
  assert.equal(store.getActivity('user-a', saved.id).track.length, track.length);
});

test('persists validated splits and best efforts with the activity', t => {
  const { store } = temporaryStore(t);
  const analysis = {
    splits: [{ km: 1, durationSeconds: 330, paceSecondsPerKm: 330 }],
    bestEfforts: [{ label: '1 km', distanceMeters: 1000, durationSeconds: 330 }],
    laps: [{ number: 1, durationSeconds: 330, distanceMeters: 1000, paceSecondsPerKm: 330, avgHeartRate: 145, maxHeartRate: 172 }]
  };
  const saved = store.upsertActivity('user-a', run({ analysis })).activity;
  assert.deepEqual(saved.analysis, analysis);
  assert.throws(() => store.upsertActivity('user-a', run({ sourceId: 'bad-analysis', analysis: { splits: [{ km: 1.5 }] } })), EnduranceError);
  assert.throws(() => store.upsertActivity('user-a', run({ sourceId: 'bad-lap', analysis: { laps: [{ number: 1.5, durationSeconds: 330 }] } })), EnduranceError);
});

test('summary aggregates only the caller’s activities and buckets weeks in UTC', t => {
  const { store } = temporaryStore(t, { now: () => Date.parse('2025-03-10T00:00:00Z') });
  store.upsertActivity('user-a', run());
  store.upsertActivity('user-a', run({ sourceId: 'activity-43', sport: 'ride', durationSeconds: 3600, distanceMeters: 20000 }));
  store.upsertActivity('user-b', run({ sourceId: 'other-user', distanceMeters: 100000 }));
  const summary = store.summary('user-a', { days: 30 });
  assert.deepEqual(summary.totals, { activities: 2, durationSeconds: 6300, distanceMeters: 28000 });
  assert.equal(summary.bySport.length, 2);
  assert.equal(summary.weekly.length, 1);
  assert.equal(summary.weekly[0].weekStart, '2025-02-24');
});
