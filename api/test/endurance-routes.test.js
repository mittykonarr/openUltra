import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';
import { enduranceRoutes } from '../endurance/routes.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};

test('endurance routes require a session and isolate idempotent activities per profile', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openultra-endurance-api-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: 'user_a', name: 'A' }, { id: 'user_b', name: 'B' }],
    creds: [], subs: [], invites: []
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
  });
  let log = '';
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  t.after(() => {
    child.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`;
  const call = async (method, route, body, uid = 'user_a') => {
    const headers = { 'Content-Type': 'application/json' };
    if (uid) headers.Cookie = `gymsid=${mint(uid)}`;
    const response = await fetch(base + route, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, body: await response.json() };
  };
  const activity = {
    source: 'strava_archive',
    sourceId: 'external-123',
    sport: 'run',
    name: 'Morning run',
    startedAt: new Date(Date.now() - 3_600_000).toISOString(),
    durationSeconds: 1800,
    distanceMeters: 5000,
    avgHeartRate: 140,
    maxHeartRate: 158,
    track: [{ lat: 51.5, lon: -0.12, time: new Date(Date.now() - 3_600_000).toISOString() }],
    analysis: {
      splits: [{ km: 1, durationSeconds: 350, paceSecondsPerKm: 350 }],
      bestEfforts: [{ label: '1 km', distanceMeters: 1000, durationSeconds: 350 }]
    }
  };

  assert.equal((await call('GET', '/api/endurance/activities', undefined, null)).status, 401);
  const created = await call('POST', '/api/endurance/activities', { activity });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const duplicate = await call('POST', '/api/endurance/activities', { activity: { ...activity, durationSeconds: 1750 } });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.activity.id, created.body.activity.id);
  assert.equal(duplicate.body.activity.durationSeconds, 1750);
  assert.deepEqual(duplicate.body.activity.analysis, activity.analysis);
  assert.equal((await call('GET', '/api/endurance/activities', undefined, 'user_b')).body.activities.length, 0);
  assert.equal((await call('GET', '/api/endurance/activities')).body.activities.length, 1);
  assert.equal((await call('GET', '/api/endurance/summary')).body.totals.distanceMeters, 5000);
  assert.equal((await call('POST', '/api/endurance/activities/delete', { id: created.body.activity.id }, 'user_b')).status, 404);
  assert.equal((await call('POST', '/api/endurance/activities/delete', { id: created.body.activity.id })).status, 200);

  const database = path.join(dataDir, 'endurance.sqlite');
  assert.equal(fs.existsSync(database), true);
  assert.equal(fs.statSync(database).mode & 0o077, 0, 'database file must not be group/world-readable');
});

test('Strava import validates pagination and saves only the authenticated profile’s records', async () => {
  const saved = [];
  const calls = [];
  const routes = enduranceRoutes({
    json: (res, status, body) => Object.assign(res, { status, body }),
    readBody: async req => req.body,
    readSession: () => ({ id: 'user_a' }),
    store: { upsertActivity: (uid, activity) => {
      saved.push({ uid, activity });
      return { created: activity.sourceId !== 'existing' };
    } },
    integrations: { importStrava: async (uid, options) => {
      calls.push({ uid, options });
      return { activities: [{ sourceId: 'new' }, { sourceId: 'existing' }], hasMore: true, nextBefore: 1_700_000_000 };
    } }
  });
  const invalid = {};
  await routes['POST /api/endurance/strava/import']({ body: { days: 366 } }, invalid);
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const res = {};
  await routes['POST /api/endurance/strava/import']({ body: { days: 30, before: 1_699_000_000 } }, res);
  assert.equal(res.status, 200);
  assert.deepEqual(calls, [{ uid: 'user_a', options: { days: 30, before: 1_699_000_000 } }]);
  assert.deepEqual(saved.map(item => item.uid), ['user_a', 'user_a']);
  assert.deepEqual(res.body, { imported: 2, created: 1, updated: 1, hasMore: true, nextBefore: 1_700_000_000 });
});
