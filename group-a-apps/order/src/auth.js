import { createRemoteJWKSet, jwtVerify } from 'jose';

const enabled = process.env.AUTH_ENABLED !== 'false';
const jwks = enabled ? createRemoteJWKSet(new URL(process.env.ENTRA_JWKS_URL)) : null;
const roleMap = JSON.parse(process.env.ROLE_MAP || '{}'); // clientId -> roles[]

function fail(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

export function requireRole(...allowed) {
  return async (req, res, next) => {
    if (!enabled) return next();
    try {
      const header = req.headers.authorization || '';
      if (!header.startsWith('Bearer ')) return fail(res, 401, 'UNAUTHORIZED', 'Bearer token required');

      const { payload } = await jwtVerify(header.slice(7), jwks, {
        issuer: process.env.ENTRA_ISSUER,
        audience: process.env.ENTRA_AUDIENCE,
      });

      const clientId = payload.azp || payload.appid;
      const roles = Array.isArray(payload.roles) ? payload.roles : roleMap[clientId] || [];
      if (!roles.some((r) => allowed.includes(r))) {
        return fail(res, 403, 'FORBIDDEN', `Requires one of: ${allowed.join(', ')}`);
      }
      req.auth = { clientId, roles };
      next();
    } catch (err) {
      return fail(res, 401, 'UNAUTHORIZED', 'Invalid or expired token');
    }
  };
}