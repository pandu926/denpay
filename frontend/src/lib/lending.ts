import { AddressLookupTableAccount, PublicKey, VersionedTransaction } from '@solana/web3.js';

export const assets = {
  USDC: {
    reserve: 'D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59',
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: 6,
  },
  SOL: {
    reserve: 'd4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q',
    mint: 'So11111111111111111111111111111111111111112',
    decimals: 9,
  },
};
export type Asset = keyof typeof assets;
export type Operation = 'deposit' | 'borrow' | 'repay' | 'withdraw';
export type Intent = { operation: Operation; asset: Asset; amount: string; wallet: string };
export type Position = {
  id: string | null;
  supply: string;
  debt: string;
  ltv: string;
  max_ltv: string;
  liquidation: string;
  usdc_debt: string;
  supported: boolean;
  deposits: { asset: Asset; amount: string; withdrawable: string; shares: string }[];
};
export type Prepared = {
  wallet: string;
  transaction: string;
  blockhash: string;
  table: string;
  position: Position;
  riskEstimate: string;
};
const market = '7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF';
const lookup = 'FGMSBiyVE8TvZcdQnZETAAKw28tkQJ2ccZy6pyp95URb';
const klend = 'KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD';
const ata = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const spl = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const system = '11111111111111111111111111111111';
// Kamino KLend V2 discriminators and account positions from the published IDL.
const layout = {
  deposit: ['d8e0bf1bcc9766af', 4, 9],
  borrow: ['a1808ff5abc7c206', 4, 8],
  repay: ['74aed54cb435d290', 3, 6],
  withdraw: ['eb34779895c51407', 4, 9],
} as const;
const setup = [
  '75a9b045c5170fa2',
  'fb0ae74c1b0b9f60',
  '883f0fbad398a8a4',
  '02da8aeb4fc91966',
  '218493e497c04859',
];
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw new Error('Transaction does not match your request. Signing blocked.');
}
const bytes = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
export function units(amount: string, decimals: number) {
  if (!/^\d+(\.\d+)?$/.test(amount) || amount.length > 48)
    throw new Error('Enter a decimal amount.');
  const [whole, fraction = ''] = amount.split('.');
  if (fraction.length > decimals) throw new Error('Too many decimal places.');
  return BigInt(whole + fraction.padEnd(decimals, '0'));
}
export function verifyTransaction(i: Intent, b: Prepared) {
  const tx = VersionedTransaction.deserialize(bytes(b.transaction));
  const m = tx.message;
  requireMatch(
    b.wallet === i.wallet &&
      m.header.numRequiredSignatures === 1 &&
      m.staticAccountKeys[0].toBase58() === i.wallet &&
      tx.signatures[0].every((n) => !n),
  );
  const table = new AddressLookupTableAccount({
    key: new PublicKey(lookup),
    state: AddressLookupTableAccount.deserialize(bytes(b.table)),
  });
  const keys = m.getAccountKeys({ addressLookupTableAccounts: [table] });
  const token = assets[i.asset];
  const account = PublicKey.findProgramAddressSync(
    [
      new PublicKey(i.wallet).toBytes(),
      new PublicKey(spl).toBytes(),
      new PublicKey(token.mint).toBytes(),
    ],
    new PublicKey(ata),
  )[0].toBase58();
  const requested = units(i.amount, token.decimals);
  requireMatch(requested > 0n);
  let count = 0,
    wrapped = false,
    created = false;
  for (const ix of m.compiledInstructions) {
    const program = keys.get(ix.programIdIndex)?.toBase58();
    const a = ix.accountKeyIndexes.map((j) => keys.get(j)?.toBase58());
    const data = ix.data;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (program === klend) {
      const tag = Array.from(data.slice(0, 8), (n) => n.toString(16).padStart(2, '0')).join('');
      if (setup.includes(tag)) continue;
      const [expected, reserve, user] = layout[i.operation];
      requireMatch(
        tag === expected &&
          a[0] === i.wallet &&
          a[2] === market &&
          a[reserve] === token.reserve &&
          a[reserve + 1] === token.mint &&
          a[user] === account &&
          data.length === 16,
      );
      if (b.position.id) requireMatch(a[1] === b.position.id);
      const raw = view.getBigUint64(8, true);
      if (i.operation === 'withdraw') {
        // Withdraw uses collateral shares. Bound their value with the refreshed position.
        const holding = b.position.deposits.find((x) => x.asset === i.asset);
        requireMatch(
          holding && BigInt(holding.shares) > 0n && raw > 0n && raw <= BigInt(holding.shares),
        );
        const expectedShares =
          (requested * BigInt(holding.shares) * 10n ** (36n - BigInt(token.decimals))) /
          units(holding.amount, 36);
        requireMatch(raw <= expectedShares + 1n && raw + 1n >= expectedShares);
      } else requireMatch(raw === requested);
      count++;
    } else if (program === 'ComputeBudget111111111111111111111111111111') {
      requireMatch(
        (data[0] === 2 && view.getUint32(1, true) <= 1400000) ||
          (data[0] === 3 && view.getBigUint64(1, true) <= 1000000n),
      );
    } else if (program === ata) {
      requireMatch(
        a[0] === i.wallet &&
          a[1] === account &&
          a[2] === i.wallet &&
          a[3] === token.mint &&
          a[4] === system &&
          a[5] === spl &&
          (data.length === 0 || data[0] === 1),
      );
    } else if (program === 'AddressLookupTab1e1111111111111111111111111') {
      requireMatch(
        !created &&
          view.getUint32(0, true) === 0 &&
          a[1] === i.wallet &&
          a[2] === i.wallet &&
          a[3] === system,
      );
      created = true;
    } else if (program === system) {
      requireMatch(
        i.operation === 'deposit' &&
          i.asset === 'SOL' &&
          !wrapped &&
          a[0] === i.wallet &&
          a[1] === account &&
          view.getUint32(0, true) === 2 &&
          view.getBigUint64(4, true) <= requested + 2100000n,
      );
      wrapped = true;
    } else if (program === spl) {
      requireMatch(
        i.asset === 'SOL' &&
          a[0] === account &&
          (data[0] === 17 || (data[0] === 9 && a[1] === i.wallet && a[2] === i.wallet)),
      );
    } else requireMatch(false);
  }
  requireMatch(count === 1);
  m.recentBlockhash = b.blockhash;
  return tx;
}

// Use decimal strings so cent truncation never loses an extra cent to binary rounding.
export function allocation(profit: string, debt: string) {
  const scaled = (n: string) => {
    if (!/^\d{1,12}(\.\d{1,36})?$/.test(n)) return 0n;
    return units(n, 36);
  };
  const scale = 10n ** 36n;
  const p = scaled(profit);
  const budget = (p * 60n) / scale;
  const owed = (scaled(debt) * 100n) / scale;
  const repay = budget < owed ? budget : owed;
  const card = (p * 15n) / scale;
  const cents = (p * 100n) / scale;
  return {
    repay: Number(repay) / 100,
    card: Number(card) / 100,
    retained: Number(cents - repay - card) / 100,
  };
}
