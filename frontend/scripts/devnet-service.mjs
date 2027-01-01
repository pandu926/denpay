// Service credentials contain only the sandbox key and the Devnet refill delegate.
import { createServer } from 'node:http';
import { randomBytes, verify, createPublicKey } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  Connection,
  PublicKey,
  Keypair,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import {
  cardBinding,
  cardReference,
  earnIx,
  endpoint,
  position,
  refillOperator as operator,
} from '../src/lib/earn.ts';
import { vibed, issue } from './vibed-test.mjs';
import { proof } from '../src/lib/earnProof.ts';
import { cycle } from './card-cycle.mjs';

const directory = '/var/lib/denpay-devnet/';
const key = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(process.env.CREDENTIALS_DIRECTORY + '/operator'))),
);
assert.ok(key.publicKey.equals(operator));
const rpc = new Connection(endpoint, 'confirmed');
async function network() {
  assert.equal(await rpc.getGenesisHash(), 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
}
await network();
const file = directory + 'pilot.json';
const db = existsSync(file)
  ? JSON.parse(readFileSync(file))
  : { accounts: {}, ratings: { easy: 0, unclear: 0, blocked: 0 } };
function save() {
  writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}
const running = new Set();
async function run(address, buy = false) {
  const entry = db.accounts[address];
  if (!entry || entry.frozen || running.has(address)) return;
  running.add(address);
  entry.stage = buy ? 'Purchasing' : 'Checking';
  try {
    await network();
    const owner = new PublicKey(address);
    const binding = Buffer.from(await cardBinding(owner));
    const read = () => position(rpc, owner);
    const p = await read();
    if (
      !p ||
      !p.operator.equals(operator) ||
      !p.hash.equals(binding) ||
      p.expiry <= Date.now() / 1000
    ) {
      entry.stage = 'Off';
      entry.until = 0;
      return;
    }
    assert.ok(p.target === 10000000 && p.threshold === 1000000 && p.limit === 20000000);
    entry.until = p.expiry;
    const ref = cardReference(owner);
    if (!entry.id) {
      if (p.shares < 10300000 || p.pending) {
        entry.stage = 'Deposit at least 10.30 USDC';
        return;
      }
      const found = (await vibed('/cards?client_ref=' + ref)).data.filter(
        (c) => c.client_ref === ref,
      );
      assert.ok(found.length <= 1);
      const card = found[0] ?? (await issue(ref));
      assert.ok(/^[A-Za-z0-9_-]+$/.test(card.id) && card.client_ref === ref);
      entry.id = card.id;
      save();
    }
    const send = async (action, ...args) => {
      assert.ok(['reserve_refill', 'confirm_refill'].includes(action));
      await network();
      const ix = await earnIx(owner, operator, action, ...args);
      return sendAndConfirmTransaction(rpc, new Transaction().add(ix), [key], {
        commitment: 'confirmed',
      });
    };
    const flow = cycle({ id: entry.id, ref, directory, read, operator, binding, send, rpc, vibed });
    if (buy) {
      assert.ok(!entry.purchase || entry.purchase === p.sequence);
      entry.purchase = p.sequence;
      save();
      await flow.purchase();
    } else await flow.sync();
    const current = await flow.inspect();
    entry.balance = current.balance / 1000000;
    entry.stage = current.first ? 'Activating' : 'Ready';
    if (entry.purchase && (await read()).sequence > entry.purchase && entry.balance === 10)
      entry.completed = true;
  } catch (error) {
    entry.stage = 'Check pending';
    delete entry.balance;
    console.error('Cycle paused', error.name, String(error.message).split('\n')[0].slice(0, 90));
  } finally {
    running.delete(address);
    save();
  }
}
for (const [address, row] of Object.entries(db.accounts))
  if (row.until > Date.now() / 1000) void run(address);
setInterval(() => {
  for (const [address, row] of Object.entries(db.accounts))
    if (!row.completed && row.until > Date.now() / 1000) void run(address);
}, 45000);
const nonce = () => randomBytes(32).toString('hex');
const tokens = new Map();
let calls = 0,
  feedback = 0;
setInterval(() => {
  calls = 0;
  feedback = 0;
  for (const [k, v] of tokens) if (v.exp < Date.now()) tokens.delete(k);
}, 60000);
async function handle({ action, address, token, signature, rating }) {
  if (action === 'feedback') {
    assert.ok(++feedback <= 30 && ['easy', 'unclear', 'blocked'].includes(rating));
    db.ratings[rating]++;
    save();
    return { ok: true };
  }
  assert.ok(typeof address === 'string' && address.length <= 44);
  const owner = new PublicKey(address);
  assert.ok(owner.toBase58() === address && PublicKey.isOnCurve(owner.toBytes()));
  if (action === 'challenge') {
    assert.ok(tokens.size < 300);
    const token = nonce();
    const message = [
      'denpay.rbexp.com',
      'Open a 1-hour Vibed Sandbox session to view, freeze or unfreeze your test card and request a $9.10 test purchase.',
      'No transfer or mainnet access.',
      address,
      token,
    ].join('\n');
    tokens.set(token, { address, message, exp: Date.now() + 120000 });
    return { token, message };
  }
  const session = tokens.get(token);
  if (!session || session.exp <= Date.now() || session.address !== address)
    return { expired: true };
  if (action === 'login') {
    tokens.delete(token);
    const publicKey = createPublicKey({
      type: 'spki',
      format: 'der',
      key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), owner.toBuffer()]),
    });
    assert.ok(
      session.message &&
        verify(null, Buffer.from(session.message), publicKey, Buffer.from(signature, 'base64')),
    );
    const id = nonce();
    tokens.set(id, { address, exp: Date.now() + 3600000 });
    return { token: id };
  }
  assert.ok(!session.message);
  const full =
    !db.accounts[address] &&
    address !== proof.owner &&
    Object.keys(db.accounts).filter((a) => a !== proof.owner).length >= 10;
  if (action === 'available' || (action === 'start' && full))
    return {
      full,
      stage: full ? 'Pilot full' : 'Available',
      completed: !!db.accounts[address]?.completed,
    };
  if (action === 'start') {
    const p = await position(rpc, owner);
    if (
      !p?.operator.equals(operator) ||
      !p.hash.equals(await cardBinding(owner)) ||
      p.expiry <= Date.now() / 1000
    )
      return { stage: 'Off' };
    if (
      !db.accounts[address] &&
      (p.shares < 10300000 ||
        p.target !== 10000000 ||
        p.threshold !== 1000000 ||
        p.limit !== 20000000)
    )
      return { stage: 'Check deposit and limits' };
    db.accounts[address] ??= {};
    db.accounts[address].until = p.expiry;
    save();
    void run(address);
  }
  const row = db.accounts[address];
  if (!row) return { stage: 'Off' };
  if (['history', 'freeze', 'unfreeze'].includes(action)) {
    assert.ok(row.id && !running.has(address));
    running.add(address);
    try {
      const path = '/cards/' + row.id;
      const inspect = async () => {
        const card = await vibed(path);
        assert.equal(card.id, row.id);
        assert.equal(card.client_ref, cardReference(owner));
        assert.equal(typeof card.frozen, 'boolean');
        return card;
      };
      let card = await inspect();
      if (action !== 'history' && card.frozen !== (action === 'freeze')) {
        row.freezeSeq = (row.freezeSeq || 0) + 1;
        save();
        await vibed(
          path + '/' + action,
          {},
          cardReference(owner) + '-' + action + '-' + row.freezeSeq,
        );
        card = await inspect();
        assert.equal(card.frozen, action === 'freeze');
      }
      row.frozen = card.frozen;
      if (row.frozen) row.stage = 'Frozen';
      else if (row.stage === 'Frozen') row.stage = 'Ready';
      if (Number.isFinite(card.balance_usd)) row.balance = card.balance_usd;
      save();
      const transactions = (await vibed(path + '/transactions')).data
        .slice(0, 8)
        .map((t) => ({ type: t.type, amount: t.amount_usd, status: t.status }));
      return {
        transactions,
        frozen: row.frozen,
        balance: row.balance,
        stage: row.stage,
        completed: !!row.completed,
      };
    } finally {
      running.delete(address);
    }
  }
  if (action === 'spend') {
    assert.ok(
      !row.frozen &&
        row.stage === 'Ready' &&
        !row.completed &&
        row.balance === 10 &&
        !running.has(address),
    );
    void run(address, true);
  }
  return {
    frozen: !!row.frozen,
    stage: row.stage,
    balance: row.balance,
    completed: !!row.completed,
    busy: running.has(address),
  };
}
createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json');
  try {
    assert.ok(req.method === 'POST' && ++calls <= 360);
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      assert.ok(body.length <= 2048);
    }
    res.end(JSON.stringify(await handle(JSON.parse(body))));
  } catch {
    res.writeHead(400);
    res.end('{}');
  }
}).listen(18096, '127.0.0.1');
