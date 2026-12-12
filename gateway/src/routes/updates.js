// GET /v1/updates/e-uctovnik/latest and /asset/:id: the update feed of the
// private desktop program (see lib/update-feed.js). No client key: a key
// built into the app would protect nothing; the per-IP rate limit applies.
const limit = (max) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export default async function updateRoutes(app, { updateFeed }) {
  app.get('/v1/updates/e-uctovnik/latest', { config: limit(30) }, async () => updateFeed.latest());

  app.get('/v1/updates/e-uctovnik/asset/:id', {
    config: limit(20),
    schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[0-9]{1,15}$' } } } }
  }, async (request, reply) => {
    const url = await updateFeed.assetUrl(request.params.id);
    return reply.redirect(url, 302);
  });
}
