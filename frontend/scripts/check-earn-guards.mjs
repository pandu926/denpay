// Devnet simulations only. Requires the funded demo position and its unexpired refill rules.
import assert from 'node:assert/strict';
import { Transaction } from '@solana/web3.js';
import { owner, operator, rpc, read } from './earn-chain.mjs';
import { earnIx } from '../src/lib/earn.ts';

const p = await read();
assert.ok(p && p.expiry > Date.now() / 1000 && p.pending === 0 && p.used + 9380000 > p.limit);
async function simulate(signer, action, args, code) {
  const ix = await earnIx(owner, signer, action, ...args);
  const result = (await rpc.simulateTransaction(new Transaction({ feePayer: signer }).add(ix)))
    .value;
  if (code)
    assert.equal(result.err?.InstructionError?.[1]?.Custom, code, JSON.stringify(result.err));
  else assert.equal(result.err, null);
  console.log(action, code ? 'denied ' + code : 'allowed');
}
await simulate(operator, 'reserve_refill', [p.sequence - 1, p.hash, 900000, 9380000], 6002);
await simulate(operator, 'reserve_refill', [p.sequence, new Uint8Array(32), 900000, 9380000], 6002);
await simulate(operator, 'reserve_refill', [p.sequence, p.hash, p.threshold, 9380000], 6002);
await simulate(operator, 'reserve_refill', [p.sequence, p.hash, 900000, 9380000], 6001);
await simulate(operator, 'release_usdc', [1], 2502);
await simulate(operator, 'redeem_usdc', [1, 1], 2502);
await simulate(owner, 'release_usdc', [p.cash]);
await simulate(owner, 'redeem_usdc', [p.shares, p.shares]);
