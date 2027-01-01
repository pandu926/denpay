//! Devnet only. Keep real KLend receipts separate from the per-wallet simulator.
use super::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};

pub const USDC: Pubkey = pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
pub const KLEND: Pubkey = pubkey!("KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD");
pub const RESERVE: Pubkey = pubkey!("HRwMj8uuoGVWCanKzKvpTWN5ZvXjtjKGxcFbn2qTPKMW");
pub const MARKET: Pubkey = pubkey!("6aaNTBEmwdN19AAdTwbNrWyUo6iEyiLguxCTePEzSqoH");
pub const AUTH: Pubkey = pubkey!("7Aoc3MHQkYSB5y3g3ipyFKWF2TBsYdvqNWHbQ2btWXJt");
pub const SUPPLY: Pubkey = pubkey!("6icVFmuKEsH5dzDwTSrxzrnJ14N27gDKRc2XAxPtB4ep");
pub const COLLATERAL: Pubkey = pubkey!("6FY2rwh5wWrtSveAG9t9ANc2YsrChNasVSEpMQubJcXd");

#[account]
#[derive(InitSpace)]
pub struct Earn {
    pub owner: Pubkey,
    pub operator: Pubkey,
    pub card_hash: [u8; 32],
    pub sequence: u64,
    pub pending: u64,
    pub daily_limit: u64,
    pub used: u64,
    pub day: i64,
    pub expiry: i64,
    pub target: u64,
    pub threshold: u64,
}

#[derive(Accounts)]
pub struct OpenEarn<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(has_one=owner,seeds=[b"account",owner.key().as_ref()],bump)]
    pub state: Account<'info, Smart>,
    #[account(init,payer=owner,seeds=[b"earn",state.key().as_ref()],bump,space=8+Earn::INIT_SPACE)]
    pub earn: Account<'info, Earn>,
    #[account(address=USDC)]
    pub mint: Account<'info, Mint>,
    #[account(address=COLLATERAL)]
    pub collateral: Account<'info, Mint>,
    #[account(init,payer=owner,seeds=[b"cash",earn.key().as_ref()],bump,token::mint=mint,token::authority=earn)]
    pub cash: Account<'info, TokenAccount>,
    #[account(init,payer=owner,seeds=[b"shares",earn.key().as_ref()],bump,token::mint=collateral,token::authority=earn)]
    pub shares: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Rules<'info> {
    pub owner: Signer<'info>,
    #[account(mut,has_one=owner)]
    pub earn: Account<'info, Earn>,
}

#[derive(Accounts)]
pub struct Pool<'info> {
    pub signer: Signer<'info>,
    #[account(seeds=[b"account",earn.owner.as_ref()],bump)]
    pub state: Account<'info, Smart>,
    #[account(mut,seeds=[b"earn",state.key().as_ref()],bump)]
    pub earn: Account<'info, Earn>,
    #[account(mut,token::mint=mint,token::authority=earn.owner)]
    pub wallet: Box<Account<'info, TokenAccount>>,
    #[account(mut,seeds=[b"cash",earn.key().as_ref()],bump,token::mint=mint,token::authority=earn)]
    pub cash: Box<Account<'info, TokenAccount>>,
    #[account(mut,seeds=[b"shares",earn.key().as_ref()],bump,token::mint=collateral,token::authority=earn)]
    pub shares: Box<Account<'info, TokenAccount>>,
    #[account(address=USDC)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut,address=COLLATERAL)]
    pub collateral: Box<Account<'info, Mint>>,
    #[account(mut,address=SUPPLY)]
    pub supply: Box<Account<'info, TokenAccount>>,
    /// CHECK: fixed Devnet reserve, also verified by KLend
    #[account(mut,address=RESERVE,owner=KLEND)]
    pub reserve: UncheckedAccount<'info>,
    /// CHECK: fixed Devnet market
    #[account(address=MARKET,owner=KLEND)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: fixed KLend market authority
    #[account(address=AUTH)]
    pub authority: UncheckedAccount<'info>,
    /// CHECK: instruction sysvar for KLend
    #[account(address=pubkey!("Sysvar1nstructions1111111111111111111111111"))]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    /// CHECK: only invoke the pinned KLend program
    #[account(address=KLEND,executable)]
    pub klend: UncheckedAccount<'info>,
}

impl Pool<'_> {
    pub fn owner_only(&self) -> Result<()> {
        require_keys_eq!(self.signer.key(), self.earn.owner);
        Ok(())
    }
    // KLend depositReserveLiquidity and redeemReserveCollateral have different account order.
    pub fn exchange(&mut self, deposit: bool, amount: u64, minimum: u64, bump: u8) -> Result<()> {
        require!(amount > 0 && minimum > 0, Fault::Amount);
        let mut infos = [
            self.earn.to_account_info(),
            self.reserve.to_account_info(),
            self.market.to_account_info(),
            self.authority.to_account_info(),
            self.mint.to_account_info(),
            self.supply.to_account_info(),
            self.collateral.to_account_info(),
            self.cash.to_account_info(),
            self.shares.to_account_info(),
            self.token_program.to_account_info(),
            self.token_program.to_account_info(),
            self.instructions.to_account_info(),
        ];
        let mut data = if deposit {
            vec![169, 201, 30, 126, 6, 205, 102, 68]
        } else {
            infos.swap(1, 2);
            infos.swap(5, 6);
            infos.swap(7, 8);
            vec![234, 117, 181, 125, 185, 142, 220, 29]
        };
        data.extend_from_slice(&amount.to_le_bytes());
        let accounts = infos
            .iter()
            .enumerate()
            .map(|(i, a)| AccountMeta {
                pubkey: *a.key,
                is_signer: i == 0,
                is_writable: matches!(i, 5..=8) || i == if deposit { 1 } else { 2 },
            })
            .collect();
        let state = self.state.key();
        let before = if deposit {
            self.shares.amount
        } else {
            self.cash.amount
        };
        invoke_signed(
            &Instruction {
                program_id: KLEND,
                accounts,
                data,
            },
            &infos,
            &[&[b"earn", state.as_ref(), &[bump]]],
        )?;
        self.cash.reload()?;
        self.shares.reload()?;
        let after = if deposit {
            self.shares.amount
        } else {
            self.cash.amount
        };
        require!(
            after.checked_sub(before).is_some_and(|got| got >= minimum),
            Fault::Amount
        );
        Ok(())
    }
    pub fn release(&self, amount: u64, bump: u8) -> Result<()> {
        self.owner_only()?;
        require!(amount > 0 && amount <= self.cash.amount, Fault::Amount);
        let state = self.state.key();
        token::transfer(
            CpiContext::new_with_signer(
                self.token_program.to_account_info(),
                Transfer {
                    from: self.cash.to_account_info(),
                    to: self.wallet.to_account_info(),
                    authority: self.earn.to_account_info(),
                },
                &[&[b"earn", state.as_ref(), &[bump]]],
            ),
            amount,
        )
    }
}
