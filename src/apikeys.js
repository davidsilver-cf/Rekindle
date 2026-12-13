// Personal API keys, for the time API (POST /api/time) and the MCP connector
// (/mcp). Each key belongs to one person, so what it logs is theirs:
//   time    log your own time, see your own entries (hours only)
//   shared  one key many people share (Ember's workspace-wide connector):
//           log anyone's time, naming them every time; hours only
//   admin   log anyone's time, see costs and unbilled amounts
// Only a SHA-256 of the key is stored; it's shown once, when made, and can be
// revoked on Settings. REKINDLE_ADMIN_TOKEN still works as an admin key.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

export const SCOPES = ['time', 'shared', 'admin'];
export const hashKey = (key) => createHash('sha256').update(String(key)).digest('hex');
export function newKey() {
  const key = `rk_${randomBytes(24).toString('base64url')}`;
  return { key, hash: hashKey(key), prefix: key.slice(0, 9) };
}

function sameToken(want, got) {
  if (!want || !got) return false;
  const a = Buffer.from(String(want));
  const b = Buffer.from(String(got));
  return a.length === b.length && timingSafeEqual(a, b);
}

// The key a request carries: Authorization: Bearer <key>, or in the path
// (/mcp/<key>) for connectors that only take a URL.
export function keyFrom(req, url) {
  const bearer = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) return bearer;
  return url.pathname.match(/^\/mcp\/([A-Za-z0-9_-]{10,})$/)?.[1] || null;
}

// Who is calling: { email, scope, keyId, name } or null.
export async function callerFor(key, store) {
  if (!key) return null;
  if (sameToken(process.env.REKINDLE_ADMIN_TOKEN, key)) return { email: 'admin-token', name: 'Access token', scope: 'admin', keyId: null };
  if (!key.startsWith('rk_') || !store.findApiKey) return null;
  const k = await store.findApiKey(hashKey(key));
  if (!k) return null;
  store.touchApiKey(k.id).catch(() => {});
  return { email: k.email, name: k.name, scope: k.scope, keyId: k.id };
}
