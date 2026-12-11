import { config } from '../config.js';

let cached = { token: null, exp: 0 };

export async function getServiceToken() {
  if (cached.token && Date.now() < cached.exp - 60_000) return cached.token;

  const res = await fetch(config.entra.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: config.entra.serviceClientId,
      client_secret: config.entra.serviceClientSecret,
      scope: `${config.entra.audience}/.default`,
    }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`token request failed: ${res.status}`);
  const body = await res.json();
  cached = { token: body.access_token, exp: Date.now() + body.expires_in * 1000 };
  return cached.token;
}