// Devnet-only worker for the dedicated DenPay demo wallet. Never serve this file as an API.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { directory, operator, read, rpc, send, vault } from './earn-chain.mjs';

const ref = 'den-' + vault.toBase58();
const unit = 1000000;
const action = process.argv[2];
assert.ok(['inspect', 'issue', 'enable', 'sync', 'purchase', 'revoke', 'watch'].includes(action));
// Revocation must still work during provider downtime or a rotated API key.
if (action === 'revoke') {
  await send('revoke_card');
  process.exit(0);
}
const { vibed, issue } = await import('./vibed-test.mjs');
const cards = (await vibed('/cards?client_ref=' + ref)).data.filter((c) => c.client_ref === ref);
if (action === 'issue' && !cards.length) cards.push(await issue(ref));
assert.equal(cards.length, 1, 'Expected one dedicated sandbox card');
const id = cards[0].id;
assert.match(id, /^[a-zA-Z0-9_-]+$/);
const binding = createHash('sha256')
  .update('vibed-test:' + id)
  .digest();
const { cycle } = await import('./card-cycle.mjs');
const { inspect, purchase, sync } = cycle({
  id,
  ref,
  directory,
  read,
  operator,
  binding,
  send,
  rpc,
  vibed,
});
if (action === 'enable') {
  const p = await read();
  assert.ok(!p.pending && p.expiry < Date.now() / 1000);
  await send(
    'enable_card',
    operator.toBytes(),
    binding,
    10 * unit,
    unit,
    20 * unit,
    Math.floor(Date.now() / 1000) + 3600,
  );
} else if (action === 'purchase') {
  await purchase();
} else if (action === 'sync') await sync();
else if (action === 'watch') {
  for (let i = 0; i < 240; i++) {
    await sync();
    await delay(15000);
  }
} else console.log(await inspect());
