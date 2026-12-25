"use client";

import { SolanaSignTransaction, type SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { StandardConnect, type StandardConnectFeature } from "@wallet-standard/features";
import { useSyncExternalStore } from "react";

export type SolanaWallet = Wallet & { features: StandardConnectFeature & SolanaSignTransactionFeature };

const isSolana = (wallet: Wallet): wallet is SolanaWallet =>
  wallet.chains.some((chain) => chain.startsWith("solana:")) &&
  StandardConnect in wallet.features &&
  SolanaSignTransaction in wallet.features;

const none: SolanaWallet[] = [];
let known = none;

function subscribe(onChange: () => void) {
  const { get, on } = getWallets();
  const update = () => {
    known = get().filter(isSolana);
    onChange();
  };
  const stops = [on("register", update), on("unregister", update)];
  update();
  return () => stops.forEach((stop) => stop());
}

/** The Solana wallets in this browser. Wallets announce themselves, so none is built in. */
export function useWallets() {
  return useSyncExternalStore(subscribe, () => known, () => none);
}

/** Opens the wallet and returns the account the person chose, or null when they said no. */
export async function connect(wallet: SolanaWallet): Promise<WalletAccount | null> {
  try {
    const { accounts } = await wallet.features[StandardConnect].connect();
    return accounts.find((a) => a.chains.some((chain) => chain.startsWith("solana:"))) ?? null;
  } catch {
    return null;
  }
}

export async function signForDevnet(wallet: SolanaWallet, account: WalletAccount, transaction: Uint8Array) {
  const [{ signedTransaction }] = await wallet.features[SolanaSignTransaction].signTransaction({
    account,
    transaction,
    chain: "solana:devnet",
  });
  return signedTransaction;
}
