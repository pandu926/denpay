import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { cycle } from '../scripts/card-cycle.mjs';

function fixture(t) {
  const directory = mkdtempSync(tmpdir() + '/denpay-refill-') + '/';
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const operator = Buffer.alloc(32, 1),
    binding = Buffer.alloc(32, 2);
  const state = {
    operator,
    hash: binding,
    target: 10000000,
    threshold: 1000000,
    limit: 20000000,
    used: 10300000,
    day: Math.floor(Date.now() / 86400000),
    expiry: Date.now() / 1000 + 600,
    pending: 0,
    sequence: 2,
    shares: 9700000,
  };
  let balance = 0.9;
  const calls = [],
    keys = [];
  t.mock.method(globalThis, 'fetch', async () => ({
    json: async () => ({ topup_fee_percent: 3, topup_fixed_fee_usd: 0, topup_min_usd: 9 }),
  }));
  async function vibed(path, body, idem) {
    if (path === '/cards/one')
      return {
        id: 'one',
        client_ref: 'ref',
        type: 'standard',
        status: 'active',
        frozen: false,
        balance_usd: balance,
      };
    assert.equal(path, '/cards/one/topup');
    assert.equal(body.amount, 9.1);
    keys.push(idem);
    balance = 10;
    if (keys.length === 1) throw Error('response lost');
    return { card_id: 'one', status: 'completed', amount_usd: 9.1, charged_usd: 9.38 };
  }
  async function send(action, seq, hash, prior, debit) {
    assert.equal(seq, state.sequence);
    calls.push(action);
    if (action === 'reserve_refill') {
      assert.equal(debit, 9380000);
      assert.equal(prior, 900000);
      assert.deepEqual(hash, binding);
      state.pending = 9100000;
      state.sequence++;
      state.shares -= debit;
    } else {
      assert.equal(action, 'confirm_refill');
      state.pending = 0;
    }
    return 'sig';
  }
  const rpc = {
    getSignatureStatuses: async () => ({ value: [{ confirmationStatus: 'finalized', err: null }] }),
  };
  const flow = cycle({
    id: 'one',
    ref: 'ref',
    directory,
    read: async () => ({ ...state }),
    operator,
    binding,
    send,
    rpc,
    vibed,
  });
  return { flow, calls, keys, state };
}
test('lost top-up response reuses the same idempotency key and redeems once', async (t) => {
  const { flow, calls, keys, state } = fixture(t);
  await assert.rejects(flow.sync(), /response lost/);
  await flow.sync();
  await flow.sync();
  assert.deepEqual(calls, ['reserve_refill', 'confirm_refill']);
  assert.deepEqual(keys, ['ref-topup-3', 'ref-topup-3']);
  assert.equal(state.shares, 320000);
  assert.equal(state.pending, 0);
});
test('wrong binding, expired grant and exhausted cap prevent redemption', async (t) => {
  const { flow, calls, state } = fixture(t);
  const original = state.hash;
  state.hash = Buffer.alloc(32);
  await assert.rejects(flow.sync(), /authorization/);
  state.hash = original;
  state.expiry = 0;
  await assert.rejects(flow.sync(), /expired/);
  state.expiry = Date.now() / 1000 + 120;
  state.used = 11000000;
  await assert.rejects(flow.sync(), /Daily limit/);
  assert.equal(calls.length, 0);
});
