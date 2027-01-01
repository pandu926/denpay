//! Test tokens only. Earn and card are sub-ledgers backed by the same SPL vault.
//! The independent earn PDA uses Circle Devnet USDC and KLend.
#![allow(unexpected_cfgs)]
use anchor_lang::prelude::*;
mod earn;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};
use earn::*;

declare_id!("D7gxu94eHAudjuMRMW1c2oTRRmK39AknJXJvjgS7ifwK");
const UNIT: u64 = 1_000_000;

#[program]
pub mod denpay_sandbox {
    use super::*;

    pub fn open_earn(ctx: Context<OpenEarn>) -> Result<()> {
        ctx.accounts.earn.owner = ctx.accounts.owner.key();
        Ok(())
    }

    pub fn enable_card(
        ctx: Context<Rules>,
        operator: Pubkey,
        card_hash: [u8; 32],
        target: u64,
        threshold: u64,
        daily_limit: u64,
        expiry: i64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let e = &mut ctx.accounts.earn;
        require!(
            e.pending == 0
                && operator != Pubkey::default()
                && card_hash != [0; 32]
                && target >= 10 * UNIT
                && target <= 200 * UNIT
                && target % 10000 == 0
                && threshold > 0
                && threshold <= target - 9 * UNIT
                && target * 103 / 100 <= daily_limit
                && daily_limit <= 500 * UNIT
                && expiry > now
                && expiry <= now + 86400,
            Fault::Policy
        );
        e.operator = operator;
        e.card_hash = card_hash;
        e.target = target;
        e.threshold = threshold;
        e.daily_limit = daily_limit;
        e.expiry = expiry;
        e.sequence += 1;
        Ok(())
    }

    pub fn revoke_card(ctx: Context<Rules>) -> Result<()> {
        let e = &mut ctx.accounts.earn;
        e.operator = Pubkey::default();
        e.expiry = 0;
        Ok(())
    }

    pub fn supply_usdc(ctx: Context<Pool>, amount: u64, min_shares: u64) -> Result<()> {
        let a = ctx.accounts;
        a.owner_only()?;
        token::transfer(
            CpiContext::new(
                a.token_program.to_account_info(),
                Transfer {
                    from: a.wallet.to_account_info(),
                    to: a.cash.to_account_info(),
                    authority: a.signer.to_account_info(),
                },
            ),
            amount,
        )?;
        a.cash.reload()?;
        a.exchange(true, amount, min_shares, ctx.bumps.earn)
    }

    pub fn redeem_usdc(ctx: Context<Pool>, shares: u64, min_usdc: u64) -> Result<()> {
        let a = ctx.accounts;
        a.owner_only()?;
        let before = a.cash.amount;
        a.exchange(false, shares, min_usdc, ctx.bumps.earn)?;
        a.release(a.cash.amount - before, ctx.bumps.earn)
    }

    pub fn release_usdc(ctx: Context<Pool>, amount: u64) -> Result<()> {
        ctx.accounts.release(amount, ctx.bumps.earn)
    }

    // Only the scoped operator can report a sandbox balance. The resulting USDC
    // stays in the owner's PDA. No third-party address is a valid destination.
    pub fn reserve_refill(
        ctx: Context<Pool>,
        sequence: u64,
        card_hash: [u8; 32],
        balance: u64,
        shares: u64,
    ) -> Result<()> {
        let a = ctx.accounts;
        let e = &mut a.earn;
        let now = Clock::get()?.unix_timestamp;
        let day = now.div_euclid(86400);
        require_keys_eq!(a.signer.key(), e.operator);
        require!(
            now < e.expiry
                && day >= e.day
                && e.pending == 0
                && sequence == e.sequence
                && card_hash == e.card_hash
                && balance < e.threshold
                && balance % 10000 == 0,
            Fault::Inactive
        );
        let credit = e.target - balance;
        require!(credit % 10000 == 0, Fault::Policy);
        let debit = credit + (credit * 3).div_ceil(1_000_000) * 10_000;
        if day > e.day {
            e.day = day;
            e.used = 0;
        }
        require!(
            shares <= debit && e.used + debit <= e.daily_limit,
            Fault::Policy
        );
        e.used += debit;
        e.sequence += 1;
        e.pending = credit;
        a.exchange(false, shares, debit, ctx.bumps.earn)
    }

    pub fn confirm_refill(ctx: Context<Pool>, sequence: u64) -> Result<()> {
        let a = ctx.accounts;
        let e = &mut a.earn;
        require!(
            e.pending > 0
                && e.sequence == sequence
                && (a.signer.key() == e.owner || a.signer.key() == e.operator),
            Fault::Inactive
        );
        e.pending = 0;
        Ok(())
    }

    pub fn open(ctx: Context<Open>) -> Result<()> {
        let s = &mut ctx.accounts.state;
        s.owner = ctx.accounts.owner.key();
        s.paused = true;
        s.yield_only = true;
        let seed = [ctx.bumps.state];
        let signer = &[&[b"account".as_ref(), s.owner.as_ref(), &seed][..]];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.wallet.to_account_info(),
                    authority: s.to_account_info(),
                },
                signer,
            ),
            10_000 * UNIT,
        )
    }

    pub fn configure(
        ctx: Context<Manage>,
        threshold: u64,
        target: u64,
        per_refill: u64,
        daily: u64,
        yield_only: bool,
    ) -> Result<()> {
        require!(
            threshold > 0
                && threshold < target
                && target <= 10_000 * UNIT
                && per_refill > 0
                && per_refill <= daily
                && daily <= 10_000 * UNIT,
            Fault::Policy
        );
        let s = &mut ctx.accounts.state;
        s.threshold = threshold;
        s.target = target;
        s.per_refill = per_refill;
        s.daily = daily;
        s.yield_only = yield_only;
        s.paused = false;
        Ok(())
    }

    pub fn pause(ctx: Context<Manage>) -> Result<()> {
        ctx.accounts.state.paused = true;
        Ok(())
    }

    pub fn deposit(ctx: Context<Funds>, amount: u64) -> Result<()> {
        require!(amount > 0, Fault::Amount);
        let a = ctx.accounts;
        a.accrue(ctx.bumps.state)?;
        token::transfer(
            CpiContext::new(
                a.token_program.to_account_info(),
                Transfer {
                    from: a.wallet.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.owner.to_account_info(),
                },
            ),
            amount,
        )?;
        a.state.principal += amount;
        a.try_refill(ctx.bumps.state, false)
    }

    pub fn withdraw(ctx: Context<Funds>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        a.accrue(ctx.bumps.state)?;
        let s = &mut a.state;
        let amount = if amount == u64::MAX {
            s.principal + s.profit + s.card
        } else {
            amount
        };
        require!(
            amount > 0 && amount <= s.principal + s.profit + s.card,
            Fault::Amount
        );
        let earned = amount.min(s.profit);
        let principal = (amount - earned).min(s.principal);
        s.profit -= earned;
        s.principal -= principal;
        s.card -= amount - earned - principal;
        let seed = [ctx.bumps.state];
        let signer = &[&[b"account".as_ref(), s.owner.as_ref(), &seed][..]];
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                Transfer {
                    from: a.vault.to_account_info(),
                    to: a.wallet.to_account_info(),
                    authority: s.to_account_info(),
                },
                signer,
            ),
            amount,
        )
    }

    pub fn settle(ctx: Context<Funds>) -> Result<()> {
        ctx.accounts.accrue(ctx.bumps.state)?;
        ctx.accounts.try_refill(ctx.bumps.state, false)
    }

    pub fn exit_vault(ctx: Context<Funds>) -> Result<()> {
        withdraw(ctx, u64::MAX)
    }

    // Explicit, owner-only test fixture. Never use as an interest oracle.
    pub fn mock_yield(ctx: Context<Funds>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        require!(
            a.state.principal > 0 && amount > 0 && amount <= 1000 * UNIT,
            Fault::Amount
        );
        a.accrue(ctx.bumps.state)?;
        a.credit(amount, ctx.bumps.state)?;
        a.try_refill(ctx.bumps.state, false)
    }

    // A test purchase is final even when a policy blocks the subsequent refill.
    pub fn purchase(ctx: Context<Funds>, amount: u64, sequence: u64) -> Result<()> {
        let s = &mut ctx.accounts.state;
        require!(!s.paused && s.sequence == sequence, Fault::Inactive);
        require!(amount > 0 && amount <= s.card, Fault::Amount);
        s.sequence += 1;
        s.card -= amount;
        ctx.accounts.accrue(ctx.bumps.state)?;
        ctx.accounts.burn(amount, ctx.bumps.state)?;
        ctx.accounts.try_refill(ctx.bumps.state, false)
    }

    pub fn refill(ctx: Context<Funds>) -> Result<()> {
        ctx.accounts.accrue(ctx.bumps.state)?;
        ctx.accounts.try_refill(ctx.bumps.state, true)
    }
}

#[account]
#[derive(InitSpace, Default)]
pub struct Smart {
    pub owner: Pubkey,
    pub principal: u64,
    pub profit: u64,
    pub card: u64,
    pub threshold: u64,
    pub target: u64,
    pub per_refill: u64,
    pub daily: u64,
    pub used: u64,
    pub day: i64,
    pub fees: u64,
    pub sequence: u64,
    pub paused: bool,
    pub yield_only: bool,
    pub last_update: i64,
    pub remainder: u64,
    pub accrued: u64,
}

impl Smart {
    fn quote(&self, day: i64) -> Option<(u64, u64, u64)> {
        if self.paused || self.card >= self.threshold || day < self.day {
            return None;
        }
        let credit = self.target - self.card;
        let fee = (credit * 3).div_ceil(100);
        let debit = credit + fee;
        let used = if self.day == day { self.used } else { 0 };
        if debit > self.per_refill
            || used + debit > self.daily
            || debit > self.profit + if self.yield_only { 0 } else { self.principal }
        {
            return None;
        }
        Some((credit, fee, used + debit))
    }
}

#[derive(Accounts)]
pub struct Open<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init,payer=owner,space=8+Smart::INIT_SPACE,seeds=[b"account",owner.key().as_ref()],bump)]
    pub state: Account<'info, Smart>,
    #[account(init,payer=owner,seeds=[b"mint",state.key().as_ref()],bump,mint::decimals=6,mint::authority=state)]
    pub mint: Account<'info, Mint>,
    #[account(init,payer=owner,seeds=[b"wallet",state.key().as_ref()],bump,token::mint=mint,token::authority=owner)]
    pub wallet: Account<'info, TokenAccount>,
    #[account(init,payer=owner,seeds=[b"vault",state.key().as_ref()],bump,token::mint=mint,token::authority=state)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Manage<'info> {
    pub owner: Signer<'info>,
    #[account(mut,has_one=owner,seeds=[b"account",owner.key().as_ref()],bump)]
    pub state: Account<'info, Smart>,
}
#[derive(Accounts)]
pub struct Funds<'info> {
    pub owner: Signer<'info>,
    #[account(mut,has_one=owner,seeds=[b"account",owner.key().as_ref()],bump)]
    pub state: Account<'info, Smart>,
    #[account(mut,seeds=[b"mint",state.key().as_ref()],bump,mint::authority=state)]
    pub mint: Account<'info, Mint>,
    #[account(mut,seeds=[b"wallet",state.key().as_ref()],bump,token::mint=mint,token::authority=owner)]
    pub wallet: Account<'info, TokenAccount>,
    #[account(mut,seeds=[b"vault",state.key().as_ref()],bump,token::mint=mint,token::authority=state)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
impl Funds<'_> {
    // Sandbox 5% simple APR. Retain fractions of a micro-unit across updates.
    fn accrue(&mut self, bump: u8) -> Result<()> {
        const DENOM: u128 = 20 * 365 * 86400;
        let now = Clock::get()?.unix_timestamp;
        let s = &mut self.state;
        if now <= s.last_update {
            return Ok(());
        }
        let value = s.principal as u128 * (now - s.last_update) as u128 + s.remainder as u128;
        s.last_update = now;
        s.remainder = (value % DENOM) as u64;
        let amount = u64::try_from(value / DENOM).map_err(|_| Fault::Amount)?;
        if amount == 0 {
            return Ok(());
        }
        s.accrued += amount;
        self.credit(amount, bump)
    }
    fn credit(&mut self, amount: u64, bump: u8) -> Result<()> {
        let s = &mut self.state;
        let seed = [bump];
        let signer = &[&[b"account".as_ref(), s.owner.as_ref(), &seed][..]];
        token::mint_to(
            CpiContext::new_with_signer(
                self.token_program.to_account_info(),
                MintTo {
                    mint: self.mint.to_account_info(),
                    to: self.vault.to_account_info(),
                    authority: s.to_account_info(),
                },
                signer,
            ),
            amount,
        )?;
        s.profit += amount;
        Ok(())
    }

    fn burn(&self, amount: u64, bump: u8) -> Result<()> {
        let seed = [bump];
        let signer = &[&[b"account".as_ref(), self.state.owner.as_ref(), &seed][..]];
        token::burn(
            CpiContext::new_with_signer(
                self.token_program.to_account_info(),
                Burn {
                    mint: self.mint.to_account_info(),
                    from: self.vault.to_account_info(),
                    authority: self.state.to_account_info(),
                },
                signer,
            ),
            amount,
        )
    }
    fn try_refill(&mut self, bump: u8, strict: bool) -> Result<()> {
        let day = Clock::get()?.unix_timestamp.div_euclid(86400);
        let Some((credit, fee, used)) = self.state.quote(day) else {
            require!(!strict, Fault::Policy);
            return Ok(());
        };
        self.burn(fee, bump)?;
        let s = &mut self.state;
        let earned = (credit + fee).min(s.profit);
        s.profit -= earned;
        s.principal -= credit + fee - earned;
        s.card += credit;
        s.fees += fee;
        s.day = day;
        s.used = used;
        Ok(())
    }
}
#[error_code]
pub enum Fault {
    #[msg("Invalid amount or insufficient balance")]
    Amount,
    #[msg("Refill blocked by rules or available funds")]
    Policy,
    #[msg("Paused or duplicate purchase")]
    Inactive,
}
