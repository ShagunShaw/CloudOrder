import { readFileSync } from 'node:fs';
import { SecretClient } from '@azure/keyvault-secrets';
import { createDefaultHttpClient } from '@azure/core-rest-pipeline';

// The SDK demands https for the auth challenge; the emulator speaks plain http.
const url = process.env.KEYVAULT_URL || 'https://localhost:4577/devstoreaccount1-keyvault';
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

const credential = {
  getToken: async () => ({ token: 'local-dev', expiresOnTimestamp: Date.now() + 3600_000 }),
};
const client = new SecretClient(url, credential, {
  httpClient,
  disableChallengeResourceVerification: true,
});

try {
  const secrets = JSON.parse(readFileSync(new URL('./secrets.seed.json', import.meta.url), 'utf8'));
  for (const [name, value] of Object.entries(secrets)) {
    await client.setSecret(name, value);
    console.log('set', name);
  }
  const check = await client.getSecret('cosmos-key');
  console.log('read-back ok:', check.name, check.value.slice(0, 6) + '...');
} catch (err) {
  console.error(err);
  process.exit(1);
}