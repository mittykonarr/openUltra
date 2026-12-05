export function enduranceRoutes({ json, readBody, readSession, store, integrations, audit = () => {} }) {
  const signedIn = fn => async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    try { await fn(req, res, user); }
    catch (error) {
      if (!Number.isInteger(error?.status)) throw error;
      json(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
  };

  return {
    'GET /api/endurance/activities': signedIn(async (req, res, user) => {
      const query = new URL(req.url, 'http://x').searchParams;
      json(res, 200, { activities: store.listActivities(user.id, { limit: query.get('limit'), offset: query.get('offset') }) });
    }),

    'GET /api/endurance/summary': signedIn(async (req, res, user) => {
      const days = new URL(req.url, 'http://x').searchParams.get('days');
      json(res, 200, store.summary(user.id, { days }));
    }),

    'POST /api/endurance/activities': signedIn(async (req, res, user) => {
      const body = await readBody(req);
      const result = store.upsertActivity(user.id, body.activity);
      audit(req, 'endurance.activity.save', { user, msg: `${result.activity.sport} via ${result.activity.source}` });
      json(res, result.created ? 201 : 200, result);
    }),

    'POST /api/endurance/strava/import': signedIn(async (req, res, user) => {
      if (!integrations?.importStrava) return json(res, 404, { error: 'Strava import is not enabled on this server', code: 'off' });
      const body = await readBody(req) || {};
      const days = body.days == null ? 90 : Number(body.days);
      const before = body.before == null ? null : Number(body.before);
      if (!Number.isInteger(days) || days < 1 || days > 365) return json(res, 400, { error: 'days must be between 1 and 365', code: 'invalid-days' });
      if (before != null && (!Number.isSafeInteger(before) || before < 1)) return json(res, 400, { error: 'before must be a positive Unix timestamp', code: 'invalid-before' });
      const batch = await integrations.importStrava(user.id, { days, before });
      let created = 0;
      let updated = 0;
      for (const activity of batch.activities) {
        const result = store.upsertActivity(user.id, activity);
        if (result.created) created++;
        else updated++;
      }
      audit(req, 'endurance.strava.import', { user, msg: `${created} new, ${updated} updated` });
      json(res, 200, { imported: batch.activities.length, created, updated, hasMore: batch.hasMore, nextBefore: batch.nextBefore });
    }),

    'POST /api/endurance/activities/delete': signedIn(async (req, res, user) => {
      const body = await readBody(req);
      const id = typeof body.id === 'string' ? body.id.slice(0, 80) : '';
      if (!id) return json(res, 400, { error: 'activity id is required', code: 'invalid-id' });
      if (!store.deleteActivity(user.id, id)) return json(res, 404, { error: 'activity not found', code: 'missing' });
      audit(req, 'endurance.activity.delete', { user, msg: 'activity deleted' });
      json(res, 200, { ok: true });
    }),
  };
}
