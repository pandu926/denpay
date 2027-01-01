// Explicit opt-in. The dedicated test signer pays Devnet rent and transaction fees.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { sandbox, unit as U } from '../src/lib/smart.ts';

if (process.argv[2] !== '--devnet') {
  console.log('Skipped Devnet smoke test. Pass --devnet to run.');
} else {
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(homedir() + '/.config/denpay-dev/payer.json', 'utf8'))),
  );
  assert.equal(payer.publicKey.toBase58(), 'TsyNmavpebtfgsZUMY6bNQbTvDLKT5jTAiNxgPpuuEq');
  const account = await sandbox({
    connect: async () => ({ publicKey: payer.publicKey }),
    signTransaction: async (tx) => {
      tx.sign(payer);
      return tx;
    },
  });
  console.log('Vault', account.state.toBase58());
  if (!(await account.read())) console.log('Open', await account.send(['open']));
  const initial = await account.read();
  assert.equal(initial.balance, 0, 'Use an empty test vault');
  console.log(
    'Deposit',
    await account.send(
      ['configure', 50 * U, 200 * U, 210 * U, 10000 * U, false],
      ['deposit', 1000 * U],
    ),
  );
  const before = await account.read();
  assert.equal(before.card, 200 * U);
  assert.equal(before.principal, 794 * U);
  console.log('Purchase', await account.send(['purchase', 155 * U, before.sequence]));
  const after = await account.read();
  assert.equal(after.card, 200 * U);
  assert.equal(after.fees - initial.fees, 10650000);
  assert.equal(after.sequence, before.sequence + 1);
  assert.equal(after.balance, 834350000 + after.accrued - initial.accrued);
  console.log('Verified', after);
  console.log('Exit', await account.send(['pause'], ['exit_vault']));
  const final = await account.read();
  assert.equal(final.paused, true);
  assert.equal(final.balance, 0);
}
