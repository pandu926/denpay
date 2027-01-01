import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { accounts, earnIx, endpoint, position } from '../src/lib/earn.ts';
export const owner = new PublicKey('TsyNmavpebtfgsZUMY6bNQbTvDLKT5jTAiNxgPpuuEq');
export const operator = new PublicKey('2XxBNVGp47jd773CFaX77hC33dtzCME515Ld3htJbM6R');
export const directory = homedir() + '/.config/denpay-dev/';
export const vault = accounts(owner).earn;
export const rpc = new Connection(endpoint, 'confirmed');
export const read = () => position(rpc, owner);
export async function send(action, ...args) {
  assert.equal(await rpc.getGenesisHash(), 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
  const delegated = ['reserve_refill', 'confirm_refill'].includes(action);
  const key = Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(readFileSync(directory + (delegated ? 'operator' : 'payer') + '.json', 'utf8')),
    ),
  );
  assert.ok(key.publicKey.equals(delegated ? operator : owner));
  const ix = await earnIx(owner, key.publicKey, action, ...args);
  const sig = await sendAndConfirmTransaction(rpc, new Transaction().add(ix), [key], {
    commitment: 'confirmed',
  });
  console.log(action, sig);
  return sig;
}
