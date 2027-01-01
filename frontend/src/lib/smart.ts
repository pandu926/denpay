import { Buffer } from 'buffer';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';

export const programId = new PublicKey('D7gxu94eHAudjuMRMW1c2oTRRmK39AknJXJvjgS7ifwK');
const token = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const devnet = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const unit = 1_000_000;
export type Action =
  | 'open'
  | 'deposit'
  | 'withdraw'
  | 'purchase'
  | 'configure'
  | 'pause'
  | 'refill'
  | 'mock_yield'
  | 'settle'
  | 'exit_vault';
export type Call = [Action, ...(number | boolean)[]];
export function addresses(owner: PublicKey) {
  function derive(label: string, parent: PublicKey) {
    return PublicKey.findProgramAddressSync([Buffer.from(label), parent.toBuffer()], programId)[0];
  }
  const state = derive('account', owner);
  return [state, derive('mint', state), derive('wallet', state), derive('vault', state)];
}
export async function instruction(owner: PublicKey, [name, ...args]: Call) {
  const keys = [owner, ...addresses(owner), token];
  if (name === 'open') keys.push(SystemProgram.programId);
  if (name === 'configure' || name === 'pause') keys.length = 2;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('global:' + name));
  const fields = args.map((n) => {
    if (typeof n === 'boolean') return Buffer.from([Number(n)]);
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid amount');
    const buf = Buffer.alloc(8);
    new DataView(buf.buffer, buf.byteOffset, 8).setBigUint64(0, BigInt(n), true);
    return buf;
  });
  return new TransactionInstruction({
    programId,
    keys: keys.map((pubkey, i) => ({ pubkey, isSigner: i === 0, isWritable: i < 5 })),
    data: Buffer.concat([Buffer.from(digest).subarray(0, 8), ...fields]),
  });
}

export async function sandbox(provider?: {
  connect: () => Promise<{ publicKey: PublicKey }>;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
}) {
  const rpc = new Connection(
    provider ? 'https://api.devnet.solana.com' : 'http://127.0.0.1:18899',
    'confirmed',
  );
  const hash = await rpc.getGenesisHash();
  if (
    provider
      ? hash !== devnet
      : [devnet, '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z'].includes(
          hash,
        )
  )
    throw Error('Unexpected cluster');
  if (!(await rpc.getAccountInfo(programId))?.executable)
    throw Error('The sandbox program is not deployed on this cluster.');
  const local = provider ? null : Keypair.generate();
  const owner = provider ? new PublicKey((await provider.connect()).publicKey) : local!.publicKey;
  if (local) {
    const sig = await rpc.requestAirdrop(owner, 100_000_000);
    if ((await rpc.confirmTransaction(sig, 'confirmed')).value.err)
      throw Error('Local faucet failed');
  }
  const [state, , wallet, vault] = addresses(owner);
  async function read() {
    const [account, w, v] = await rpc.getMultipleAccountsInfo([state, wallet, vault]);
    if (!account) return null;
    const d = account.data;
    if (
      !account.owner.equals(programId) ||
      d.length !== 154 ||
      !new PublicKey(d.subarray(8, 40)).equals(owner) ||
      !w ||
      !v
    )
      throw Error('Unexpected vault data');
    const [
      principal,
      profit,
      card,
      threshold,
      target,
      perRefill,
      daily,
      used,
      day,
      fees,
      sequence,
    ] = Array.from({ length: 11 }, (_, i) => Number(d.readBigUInt64LE(40 + 8 * i)));
    const balance = Number(v.data.readBigUInt64LE(64));
    if (balance !== principal + profit + card) throw Error('Vault balance mismatch');
    return {
      principal,
      profit,
      card,
      threshold,
      target,
      perRefill,
      daily,
      used,
      day,
      fees,
      sequence,
      accrued: Number(d.readBigUInt64LE(146)),
      paused: !!d[128],
      yieldOnly: !!d[129],
      wallet: Number(w.data.readBigUInt64LE(64)),
      balance,
    };
  }
  async function send(...calls: Call[]) {
    return submit(await Promise.all(calls.map((c) => instruction(owner, c))));
  }
  async function submit(ixs: TransactionInstruction[]) {
    if (!ixs.length || ixs.some((ix) => !ix.programId.equals(programId)))
      throw Error('Unexpected instruction');
    if ((await rpc.getGenesisHash()) !== hash) throw Error('Network changed');
    const block = await rpc.getLatestBlockhash();
    const tx = new Transaction({ ...block, feePayer: owner });
    tx.add(...ixs);
    const message = tx.serializeMessage();
    if (local) tx.sign(local);
    const signed = provider ? await provider.signTransaction(tx) : tx;
    if (!message.equals(signed.serializeMessage())) throw Error('Transaction changed');
    const signature = await rpc.sendRawTransaction(signed.serialize());
    if ((await rpc.confirmTransaction({ ...block, signature }, 'confirmed')).value.err)
      throw Error('Transaction failed');
    return signature;
  }
  return { owner, state, send, read, submit, rpc };
}
