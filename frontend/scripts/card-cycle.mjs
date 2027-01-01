import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const unit = 1000000;
export function cycle({ id, ref, directory, read, operator, binding, send, rpc, vibed }) {
  const path = '/cards/' + id;
  const journal = directory + 'refill-' + ref + '.json';
  function persist(record) {
    const tmp = journal + '.' + process.pid;
    writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
    renameSync(tmp, journal);
  }
  async function inspect() {
    const card = await vibed(path);
    assert.equal(card.id, id);
    assert.equal(card.client_ref, ref);
    assert.equal(card.type, 'standard');
    assert.equal(card.status, 'active');
    assert.equal(card.frozen, false);
    if (
      card.balance_usd == null &&
      card.activation_pending === true &&
      card.first_topup_min_usd === 10
    ) {
      const tx = await vibed(path + '/transactions');
      if (Array.isArray(tx.data) && !tx.data.length) return { balance: 0, first: true };
    }
    assert.ok(Number.isFinite(card.balance_usd) && card.balance_usd >= 0, 'Missing card balance');
    return {
      balance: Math.round(card.balance_usd * 100) * 10000,
      first: !!card.activation_pending,
    };
  }
  async function bound() {
    const p = await read();
    assert.ok(
      p.hash.equals(binding) && p.operator.equals(operator),
      'No matching card authorization',
    );
    assert.ok(p.expiry > Date.now() / 1000, 'Authorization expired');
    return p;
  }
  async function sync() {
    let p = await bound();
    let card = await inspect();
    console.log(
      'Card USD',
      card.balance / unit,
      'pending',
      p.pending / unit,
      'shares',
      p.shares / unit,
    );
    if (!p.pending) {
      if (card.balance >= p.threshold) return;
      const price = await (
        await fetch('https://vibed.cards/api/v1/pricing', { signal: AbortSignal.timeout(10000) })
      ).json();
      assert.equal(price.topup_fee_percent, 3);
      assert.equal(price.topup_fixed_fee_usd, 0);
      const credit = p.target - card.balance;
      assert.ok(credit >= unit * (card.first ? 10 : price.topup_min_usd));
      const debit = credit + Math.ceil((credit * 3) / unit) * 10000;
      assert.ok(p.shares >= debit, 'Insufficient KLend receipts');
      assert.ok(
        (p.day === Math.floor(Date.now() / 86400000) ? p.used : 0) + debit <= p.limit,
        'Daily limit',
      );
      const reserveSig = await send('reserve_refill', p.sequence, binding, card.balance, debit);
      persist({
        sequence: p.sequence + 1,
        credit,
        prior: card.balance,
        reserveSig,
        created: Date.now(),
        stage: 'reserved',
      });
      p = await bound();
      assert.equal(p.pending, credit);
    }
    assert.ok(existsSync(journal), 'Missing reconciliation journal');
    const j = JSON.parse(readFileSync(journal, 'utf8'));
    assert.equal(j.sequence, p.sequence);
    assert.equal(j.credit, p.pending);
    assert.equal(j.credit + j.prior, p.target);
    assert.ok(Date.now() - j.created < 3600000, 'Manual reconciliation required');
    const finalized = (
      await rpc.getSignatureStatuses([j.reserveSig], { searchTransactionHistory: true })
    ).value[0];
    if (finalized?.confirmationStatus !== 'finalized') {
      const confirmed = await rpc.confirmTransaction(j.reserveSig, 'finalized');
      assert.equal(confirmed.value.err, null);
    } else assert.equal(finalized.err, null);
    p = await bound();
    assert.equal(p.sequence, j.sequence);
    assert.equal(p.pending, j.credit);
    card = await inspect();
    if (j.stage === 'reserved') {
      const tr = await vibed(
        path + '/topup',
        { amount: j.credit / unit },
        ref + '-topup-' + j.sequence,
      );
      console.log('Sandbox topup', tr.status, tr.amount_usd, tr.charged_usd);
      assert.equal(tr.card_id, id);
      assert.equal(tr.amount_usd, j.credit / unit);
      assert.equal(Math.round(tr.charged_usd * 100), Math.ceil((j.credit * 103) / unit));
      assert.ok(['processing', 'completed', 'succeeded'].includes(tr.status));
      j.stage = 'requested';
      persist(j);
    }
    if (card.first && j.stage === 'requested') {
      await vibed('/sandbox' + path + '/activate', {}, ref + '-activate-' + j.sequence);
    }
    for (let i = 0; i < 15; i++) {
      const live = await inspect();
      if (!live.first && live.balance === p.target) {
        assert.equal(j.stage, 'requested', 'Unexpected card credit');
        const sig = await send('confirm_refill', p.sequence);
        persist({ ...j, stage: 'confirmed', confirmSig: sig });
        console.log('Confirmed Vibed USD', live.balance / unit);
        return;
      }
      await delay(2000);
    }
    throw Error('Vibed credit still pending. Retry sync without redeeming again.');
  }
  async function purchase() {
    const p = await bound();
    const card = await inspect();
    assert.ok(
      !card.first &&
        !p.pending &&
        card.balance === p.target &&
        p.shares >= 9380000 &&
        (p.day !== Math.floor(Date.now() / 86400000) || p.used + 9380000 <= p.limit),
    );
    const result = await vibed(
      '/sandbox' + path + '/transactions',
      { amount_usd: 9.1, merchant: 'DenPay Devnet Cafe', outcome: 'approved' },
      ref + '-purchase-' + p.sequence,
    );
    const tx = result.transaction ?? result;
    console.log('Purchase', tx.status, tx.amount_usd);
    assert.ok(['success', 'approved'].includes(tx.status));
    assert.equal(Math.abs(tx.amount_usd), 9.1);
    await sync();
  }
  return { sync, purchase, inspect };
}
