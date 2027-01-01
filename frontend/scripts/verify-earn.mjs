// Read-only cross-check of the Devnet run against the scoped Vibed test card.
import assert from 'node:assert/strict';
import { rpc, vault } from './earn-chain.mjs';
import { vibed } from './vibed-test.mjs';
import { programId } from '../src/lib/smart.ts';
import { mint, reserve } from '../src/lib/earn.ts';
import { proof } from '../src/lib/earnProof.ts';
assert.equal(await rpc.getGenesisHash(), 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
for (const [signature, amount] of [
  [proof.deposit, -20000000],
  [proof.initial, 10300000],
  [proof.refill, 9380000],
  [proof.confirm, 0],
]) {
  const tx = await rpc.getTransaction(signature, {
    commitment: 'finalized',
    maxSupportedTransactionVersion: 0,
  });
  assert.equal(tx.meta.err, null);
  const keys = tx.transaction.message.getAccountKeys().staticAccountKeys;
  assert.ok(keys.some((k) => k.equals(programId)) && keys.some((k) => k.equals(reserve)));
  const cash = (balances) =>
    BigInt(
      balances.find((b) => b.owner === vault.toBase58() && b.mint === mint.toBase58()).uiTokenAmount
        .amount,
    );
  const wallet = (balances) =>
    BigInt(
      balances.find((b) => b.owner === proof.owner && b.mint === mint.toBase58()).uiTokenAmount
        .amount,
    );
  if (amount !== 0) {
    assert.ok(
      tx.meta.logMessages.some((line) =>
        line.includes('KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD success'),
      ),
    );
    const delta = amount > 0 ? cash : wallet;
    assert.equal(
      delta(tx.meta.postTokenBalances) - delta(tx.meta.preTokenBalances),
      BigInt(amount),
    );
  }
}
const ref = 'den-' + vault.toBase58();
const cards = (await vibed('/cards?client_ref=' + ref)).data.filter((c) => c.client_ref === ref);
assert.equal(cards.length, 1);
const path = '/cards/' + cards[0].id;
const records = (await vibed(path + '/transactions')).data;
assert.deepEqual(
  records
    .slice(-3)
    .reverse()
    .map((t) => [t.type, t.amount_usd, t.status]),
  [
    ['topup', 10, 'success'],
    ['purchase', -9.1, 'success'],
    ['topup', 9.1, 'success'],
  ],
);
console.log('Verified four finalized Devnet transactions and three Vibed Sandbox records.');
