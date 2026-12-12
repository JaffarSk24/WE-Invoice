// GET /v1/health: version and the recent state of each upstream, for
// external monitoring. "degraded" when any upstream failed recently.
export default async function healthRoutes(app, { config, stats, updateFeed }) {
  app.get('/v1/health', async () => {
    const upstreams = stats ? stats.upstreamStatus() : {};
    const updates = updateFeed ? updateFeed.status() : 'not_configured';
    return {
      status: Object.values(upstreams).includes('down') || updates === 'token_expired' ? 'degraded' : 'ok',
      version: config.version,
      time: new Date().toISOString(),
      upstreams,
      // The token of the update feed: ok, unknown (not used yet),
      // token_expired (renew it) or not_configured.
      updateFeed: updates
    };
  });
}
