import { Buffer } from 'buffer';
import {
  Connection,
  PublicKey,
  SystemProgram,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  TransactionInstruction,
} from '@solana/web3.js';
import { addresses, programId } from './smart.ts';

export const endpoint = 'https://api.devnet.solana.com';
export const mint = new PublicKey('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
export const reserve = new PublicKey('HRwMj8uuoGVWCanKzKvpTWN5ZvXjtjKGxcFbn2qTPKMW');
const collateral = new PublicKey('6FY2rwh5wWrtSveAG9t9ANc2YsrChNasVSEpMQubJcXd');
const token = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const market = new PublicKey('6aaNTBEmwdN19AAdTwbNrWyUo6iEyiLguxCTePEzSqoH');
const authority = new PublicKey('7Aoc3MHQkYSB5y3g3ipyFKWF2TBsYdvqNWHbQ2btWXJt');
const supply = new PublicKey('6icVFmuKEsH5dzDwTSrxzrnJ14N27gDKRc2XAxPtB4ep');
const klend = new PublicKey('KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD');
const ata = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export function accounts(owner: PublicKey) {
  const [state] = addresses(owner);
  const derive = (s: string, p: PublicKey) =>
    PublicKey.findProgramAddressSync([Buffer.from(s), p.toBuffer()], programId)[0];
  const earn = derive('earn', state);
  return {
    state,
    earn,
    cash: derive('cash', earn),
    shares: derive('shares', earn),
    wallet: PublicKey.findProgramAddressSync(
      [owner.toBuffer(), token.toBuffer(), mint.toBuffer()],
      ata,
    )[0],
  };
}
type Action =
  | 'open_earn'
  | 'enable_card'
  | 'revoke_card'
  | 'supply_usdc'
  | 'redeem_usdc'
  | 'release_usdc'
  | 'reserve_refill'
  | 'confirm_refill';
export async function earnIx(
  owner: PublicKey,
  signer: PublicKey,
  name: Action,
  ...args: (number | Uint8Array)[]
) {
  const { state, earn, cash, shares, wallet } = accounts(owner);
  let keys = [
    signer,
    state,
    earn,
    wallet,
    cash,
    shares,
    mint,
    collateral,
    supply,
    reserve,
    market,
    authority,
    SYSVAR_INSTRUCTIONS_PUBKEY,
    token,
    klend,
  ];
  let writable = [2, 3, 4, 5, 7, 8, 9];
  if (name === 'open_earn') {
    keys = [owner, state, earn, mint, collateral, cash, shares, token, SystemProgram.programId];
    writable = [0, 2, 5, 6];
  } else if (name === 'enable_card' || name === 'revoke_card') {
    keys = [owner, earn];
    writable = [1];
  }
  const tag = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('global:' + name));
  const fields = args.map((n) => {
    if (typeof n !== 'number') {
      if (n.length !== 32) throw Error('Invalid public key or binding');
      return Buffer.from(n);
    }
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid amount');
    const buf = Buffer.alloc(8);
    new DataView(buf.buffer, buf.byteOffset, 8).setBigUint64(0, BigInt(n), true);
    return buf;
  });
  return new TransactionInstruction({
    programId,
    keys: keys.map((pubkey, i) => ({
      pubkey,
      isSigner: i === 0,
      isWritable: writable.includes(i),
    })),
    data: Buffer.concat([Buffer.from(tag).subarray(0, 8), ...fields]),
  });
}
export async function position(rpc: Connection, owner: PublicKey) {
  const { earn, cash, shares, wallet } = accounts(owner);
  const [e, c, s, w] = await rpc.getMultipleAccountsInfo([earn, cash, shares, wallet]);
  if (!e) return null;
  if (
    !e.owner.equals(programId) ||
    e.data.length !== 168 ||
    !new PublicKey(e.data.subarray(8, 40)).equals(owner) ||
    !c ||
    !s
  )
    throw Error('Invalid Earn position');
  const [sequence, pending, limit, used, day, expiry, target, threshold] = Array.from(
    { length: 8 },
    (_, i) => Number(e.data.readBigUInt64LE(104 + i * 8)),
  );
  return {
    sequence,
    pending,
    limit,
    used,
    day,
    expiry,
    target,
    threshold,
    operator: new PublicKey(e.data.subarray(40, 72)),
    hash: e.data.subarray(72, 104),
    cash: Number(c.data.readBigUInt64LE(64)),
    shares: Number(s.data.readBigUInt64LE(64)),
    wallet: w ? Number(w.data.readBigUInt64LE(64)) : 0,
  };
}

// Both the connected wallet and the worker derive this from the same owner PDA.
export const refillOperator = new PublicKey('2XxBNVGp47jd773CFaX77hC33dtzCME515Ld3htJbM6R');
export const cardReference = (owner: PublicKey) => 'dp1-' + accounts(owner).earn.toBase58();
export async function cardBinding(owner: PublicKey) {
  return new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode('vibed-sandbox:' + cardReference(owner)),
    ),
  );
}
