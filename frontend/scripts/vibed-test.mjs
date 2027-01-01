import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import assert from 'node:assert/strict';
const env = process.env.VIBED_MODE
  ? process.env
  : parseEnv(readFileSync(new URL('../../.env', import.meta.url), 'utf8'));
const key = env.VIBED_TEST_API_KEY;
if (env.VIBED_MODE !== 'sandbox' || !key?.startsWith('vbd_test_'))
  throw Error('Requires Vibed sandbox credentials');
export async function vibed(path, body, idem) {
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  if (body) {
    assert.ok(idem);
    headers['Idempotency-Key'] = idem;
  }
  const response = await fetch('https://vibed.cards/api/v1' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error('Vibed HTTP ' + response.status + ' ' + (result.code || result.error?.code || ''));
  assert.equal(result.livemode, false, 'Missing sandbox flag');
  return result;
}
export async function issue(ref) {
  const data = await vibed(
    '/cards',
    { name: 'DenPay Devnet', client_ref: ref, type: 'standard', phone: '+12025550129' },
    ref + '-issue',
  );
  return data.card ?? data;
}
