import { SecretClient } from '@azure/keyvault-secrets';
import { createDefaultHttpClient } from '@azure/core-rest-pipeline';

const url = process.env.KEYVAULT_URL;
const cache = new Map();
let client = null;

async function getClient() {
  if (client) return client;
  if (!url) throw new Error('KEYVAULT_URL is not set');

  if (process.env.KEYVAULT_LOCAL === 'true') {
    // Emulator: no real identity. In Azure, DefaultAzureCredential uses Managed Identity.
    const credential = {
      getToken: async () => ({ token: 'local-dev', expiresOnTimestamp: Date.now() + 3600_000 }),
    };
    const base = createDefaultHttpClient();
    const httpClient = {
      sendRequest: async (req) => {
        const originalUrl = req.url;
        req.url = req.url.replace(/^https:/, 'http:');
        req.allowInsecureConnection = true;
        try {
          return await base.sendRequest(req);
        } finally {
          req.url = originalUrl;
        }
      },
    };

    client = new SecretClient(url, credential, {
      httpClient,
      disableChallengeResourceVerification: true,
    });
  } else {
    const { DefaultAzureCredential } = await import('@azure/identity');
    client = new SecretClient(url, new DefaultAzureCredential());
  }
  return client;
}

export async function getSecret(name) {
  if (cache.has(name)) return cache.get(name);
  let lastErr;
  for (let i = 1; i <= 5; i++) {
    try {
      const s = await (await getClient()).getSecret(name);
      cache.set(name, s.value);
      return s.value;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
  throw new Error(`Could not read secret "${name}" from Key Vault: ${lastErr?.message}`);
}