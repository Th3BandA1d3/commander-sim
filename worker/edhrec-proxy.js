// Optional Cloudflare Worker that lets the app read EDHREC's JSON if your browser blocks it (CORS).
// Deploy: dash.cloudflare.com → Workers & Pages → Create → "Hello World" worker → paste this → Deploy.
// Then in Commander Realms → Settings → EDHREC proxy, enter:  https://<your-worker>.workers.dev/?url=
// It only forwards requests to json.edhrec.com, so it can't be used as an open proxy.
export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const target = new URL(request.url).searchParams.get('url') || '';
    let u;
    try { u = new URL(target); } catch { return new Response('Bad url', { status: 400, headers: cors }); }
    if (u.hostname !== 'json.edhrec.com') return new Response('Only json.edhrec.com is allowed', { status: 403, headers: cors });
    const r = await fetch(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'CommanderAide/1.0 (personal use)' }, cf: { cacheTtl: 21600, cacheEverything: true } });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=21600' } });
  },
};
