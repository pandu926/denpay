import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Connection, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { sandbox, instruction, unit as U } from '../src/lib/smart.ts';

test('SPL vault, fee-inclusive limits, replay protection, pause and exit', async () => {
  const s = await sandbox();
  await s.send(['open']);
  assert.equal((await s.read()).wallet, 10000 * U);
  await s.send(['deposit', 1000 * U], ['configure', 50 * U, 200 * U, 210 * U, 400 * U, true]);
  await assert.rejects(s.send(['refill']), /0x1771/);
  await s.send(['mock_yield', 206 * U]);
  let a = await s.read();
  assert.equal(a.principal, 1000 * U);
  assert.equal(a.card, 200 * U);
  assert.equal(a.fees, 6 * U);
  assert.equal(a.profit, a.accrued);
  await s.send(['purchase', 150 * U, 0]);
  assert.equal((await s.read()).card, 50 * U);
  await s.send(['purchase', 5 * U, 1]);
  assert.equal((await s.read()).card, 45 * U);
  await assert.rejects(s.send(['purchase', 5 * U, 1]), /0x1772/);
  await s.send(['configure', 50 * U, 200 * U, 155 * U, 400 * U, false]);
  await assert.rejects(s.send(['refill']), /0x1771/);
  await s.send(['configure', 50 * U, 200 * U, 210 * U, 400 * U, false], ['refill']);
  assert.equal((await s.read()).used, 365650000);
  await s.send(['purchase', 160 * U, 2]);
  assert.equal((await s.read()).card, 40 * U);
  await s.send(['configure', 50 * U, 200 * U, 210 * U, 800 * U, false], ['mock_yield', 10 * U]);
  await s.send(['purchase', 155 * U, 3]);
  a = await s.read();
  assert.equal(a.card, 200 * U);
  assert.equal(a.principal, 525900000 + a.accrued);
  assert.equal(a.profit, 0);
  assert.equal(a.fees, 20100000);
  await assert.rejects(s.send(['purchase', 201 * U, 4]), /0x1770/);
  await s.send(['pause']);
  await assert.rejects(s.send(['purchase', U, 4]), /0x1772/);
  await s.send(['exit_vault']);
  const end = await s.read();
  assert.equal((await s.read()).wallet, 9000 * U + a.balance + end.accrued - a.accrued);
  assert.equal((await s.read()).balance, 0);
});
test('a different signer cannot manage the vault', async () => {
  const s = await sandbox();
  await s.send(['open']);
  const attacker = Keypair.generate();
  const rpc = new Connection('http://127.0.0.1:18899', 'confirmed');
  await rpc.confirmTransaction(await rpc.requestAirdrop(attacker.publicKey, 10000000), 'confirmed');
  const ix = await instruction(s.owner, ['configure', 1, 2, 3, 4, false]);
  ix.keys[0].pubkey = attacker.publicKey;
  await assert.rejects(
    sendAndConfirmTransaction(rpc, new Transaction().add(ix), [attacker]),
    /ConstraintSeeds|ConstraintHasOne|0x7d[16]/,
  );
  assert.equal((await s.read()).paused, true);
});

test('simulated yield accrues on principal, even with refills paused', async () => {
  const s = await sandbox();
  await s.send(['open']);
  await s.send(['deposit', 10000 * U]);
  await new Promise((resolve) => setTimeout(resolve, 2200));
  await s.send(['settle']);
  const a = await s.read();
  assert.ok(a.profit > 0);
  assert.equal(a.profit, a.accrued);
  assert.equal(a.balance, 10000 * U + a.profit);
  await s.send(['withdraw', 10 * U]);
  assert.equal((await s.read()).wallet, 10 * U);
});
