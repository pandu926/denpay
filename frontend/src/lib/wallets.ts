import type { Transaction, VersionedTransaction } from '@solana/web3.js';

export type SolanaWalletId = 'phantom' | 'solflare' | 'backpack';

export interface SolanaWalletAdapter {
  id: SolanaWalletId;
  name: string;
  installed: boolean;
  provider: any;
}

declare global {
  interface Window {
    phantom?: { solana?: any };
    solflare?: any;
    backpack?: { solana?: any };
    solana?: any;
    ethereum?: any;
  }
}

export function detectSolanaWallets(): SolanaWalletAdapter[] {
  const phantom = window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  const solflare = window.solflare?.isSolflare ? window.solflare : null;
  const backpack = window.backpack?.solana || (window.solana?.isBackpack ? window.solana : null);

  return [
    { id: 'phantom', name: 'Phantom', installed: !!phantom, provider: phantom },
    { id: 'solflare', name: 'Solflare', installed: !!solflare, provider: solflare },
    { id: 'backpack', name: 'Backpack', installed: !!backpack, provider: backpack },
  ];
}

export async function connectSolanaWallet(
  adapter: SolanaWalletAdapter
): Promise<{ publicKey: string; provider: any }> {
  if (!adapter.provider) {
    throw new Error(`${adapter.name} wallet extension was not detected in this browser.`);
  }
  const resp = await adapter.provider.connect();
  const pk = resp?.publicKey?.toString?.() || adapter.provider.publicKey?.toString?.();
  if (!pk) {
    throw new Error(`Failed to read public key from ${adapter.name}.`);
  }
  return { publicKey: pk, provider: adapter.provider };
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function uint8ArrayToBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const digits = [0];
  for (let i = 0; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let leadingZeros = 0;
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) leadingZeros++;
  return (
    '1'.repeat(leadingZeros) +
    digits
      .reverse()
      .map((d) => BASE58_ALPHABET[d])
      .join('')
  );
}

export async function signSolanaMessage(provider: any, message: string): Promise<string> {
  if (!provider?.signMessage) {
    throw new Error('Connected wallet does not support signMessage for SIWS.');
  }
  const encoded = new TextEncoder().encode(message);
  const signed = await provider.signMessage(encoded, 'utf8');
  const sigBytes: Uint8Array = signed?.signature ? signed.signature : signed;
  return uint8ArrayToBase58(sigBytes);
}

/**
 * Signs an unmodified base64 Solana transaction returned by Vibed POST /api/v1/terminal/build.
 * Supports both VersionedTransaction (v0) and legacy Transaction without altering instructions.
 */
export async function signBase64SolanaTx(
  provider: any,
  txBase64: string
): Promise<string> {
  if (!provider?.signTransaction) {
    throw new Error('Connected wallet does not support signTransaction.');
  }
  const { VersionedTransaction, Transaction } = await import('@solana/web3.js');
  const rawBytes = base64ToUint8Array(txBase64);
  let txObj: VersionedTransaction | Transaction;
  try {
    txObj = VersionedTransaction.deserialize(rawBytes);
  } catch {
    txObj = Transaction.from(rawBytes);
  }

  const signedTx = await provider.signTransaction(txObj);
  const serialized: Uint8Array = signedTx.serialize();
  return uint8ArrayToBase64(serialized);
}

// --- EVM Wallet (MetaMask / Rabby / Coinbase EIP-1193) ---

export async function connectEvmWallet(): Promise<string> {
  if (!window.ethereum) {
    throw new Error('No EVM wallet (MetaMask, Rabby, or Coinbase Wallet) detected.');
  }
  const accounts: string[] = await window.ethereum.request({
    method: 'eth_requestAccounts',
  });
  if (!accounts || accounts.length === 0) {
    throw new Error('No EVM account selected.');
  }
  return accounts[0];
}

export async function sendEvmBridgeTransaction(
  chainId: number,
  txRequest: { to: string; data?: string; value?: string; from?: string }
): Promise<string> {
  if (!window.ethereum) {
    throw new Error('No EVM wallet detected.');
  }
  const hexChain = `0x${chainId.toString(16)}`;
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChain }],
    });
  } catch (err: any) {
    if (err?.code !== 4902) throw err;
  }
  const accounts: string[] = await window.ethereum.request({
    method: 'eth_requestAccounts',
  });
  const txHash: string = await window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: txRequest.from || accounts[0],
        to: txRequest.to,
        data: txRequest.data || '0x',
        value: txRequest.value || '0x0',
      },
    ],
  });
  return txHash;
}
