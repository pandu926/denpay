// Offline tests. The two unsigned deposit samples came from Kamino /ktx/klend/deposit
// using a throwaway public address. Nothing signs, submits or needs a wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VersionedTransaction } from '@solana/web3.js';
import { units, verifyTransaction } from '../src/lib/lending.ts';
const samples = JSON.parse(readFileSync(new URL('./lending-fixture.json', import.meta.url)));
const { wallet, table } = samples;
const blockhash = '11111111111111111111111111111111';
for (const asset of ['USDC', 'SOL']) {
  const intent = { asset, operation: 'deposit', wallet, amount: asset === 'USDC' ? '10' : '1' };
  const data = { wallet, table, blockhash, transaction: samples[asset], position: { id: null } };
  test(asset + ' deposit and blockhash replacement', () => {
    assert.equal(verifyTransaction(intent, data).message.recentBlockhash, blockhash);
  });
  test(asset + ' inconsistent terms', () => {
    for (const bad of [
      { wallet: blockhash },
      { amount: '1.01' },
      { operation: 'borrow' },
      { asset: asset === 'SOL' ? 'USDC' : 'SOL' },
    ]) {
      assert.throws(() => verifyTransaction({ ...intent, ...bad }, data));
    }
  });
  test(asset + ' rejects unexpected and duplicate instructions', () => {
    const tx = VersionedTransaction.deserialize(Buffer.from(data.transaction, 'base64'));
    const list = tx.message.compiledInstructions;
    const main = list.find((i) => i.data[0] === 216);
    list.push(main);
    const check = () =>
      verifyTransaction(intent, {
        ...data,
        transaction: Buffer.from(tx.serialize()).toString('base64'),
      });
    assert.throws(check);
    list.pop();
    main.data[0] = 255;
    assert.throws(check);
  });
}
test('base units respect token precision', () => {
  assert.equal(units('1.000001', 6), 1000001n);
  for (const x of ['1.0000001', '-1', '1e9', 'NaN']) assert.throws(() => units(x, 6));
});
test('allocation rounds down once, caps debt and preserves remaining cents', async () => {
  const { allocation } = await import('../src/lib/lending.ts');
  assert.deepEqual(allocation('100', '110'), { repay: 60, retained: 25, card: 15 });
  assert.deepEqual(allocation('100.01', '2.099'), { repay: 2.09, retained: 82.92, card: 15 });
  assert.deepEqual(allocation('0.01', '0'), { repay: 0, retained: 0.01, card: 0 });
});
