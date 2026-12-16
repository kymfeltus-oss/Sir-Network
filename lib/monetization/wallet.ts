import { dbBool, dbGet, dbRun, ensureDatabaseSchema, type DbRow } from '@/lib/db';
import { now, type UserRow } from '@/lib/auth';
import { ApiError } from '@/lib/http';

export type WalletBalance = { balance: number; frozen: boolean; lifetimePurchased: number; lifetimeSpent: number };

export async function ensureCoinWallet(userId: number) {
  await dbRun(
    'INSERT INTO coin_wallets(user_id,balance,frozen,lifetime_purchased,lifetime_spent,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING',
    [userId, 0, 0, 0, 0, now()],
  );
}

export async function readWalletBalance(userId: number) {
  await ensureCoinWallet(userId);
  const row = await dbGet<{ balance: number }>('SELECT balance FROM coin_wallets WHERE user_id=?', [userId]);
  return Number(row?.balance || 0);
}

export async function walletBalance(user: UserRow): Promise<WalletBalance> {
  await ensureDatabaseSchema();
  await ensureCoinWallet(Number(user.id));
  const row = await dbGet<DbRow>('SELECT balance,frozen,lifetime_purchased,lifetime_spent FROM coin_wallets WHERE user_id=?', [user.id]);
  return {
    balance: Number(row?.balance || 0),
    frozen: Boolean(row?.frozen),
    lifetimePurchased: Number(row?.lifetime_purchased || 0),
    lifetimeSpent: Number(row?.lifetime_spent || 0),
  };
}

export async function debitWallet(userId: number, coins: number) {
  if (!Number.isSafeInteger(coins) || coins <= 0) throw new ApiError('Gift cost is invalid.', 400);
  await ensureCoinWallet(userId);
  const updated = await dbGet<{ balance: number }>(
    'UPDATE coin_wallets SET balance=balance-?,lifetime_spent=lifetime_spent+?,updated=? WHERE user_id=? AND balance>=? AND frozen=? RETURNING balance',
    [coins, coins, now(), userId, coins, dbBool(false)],
  );
  if (!updated) {
    const balance = await readWalletBalance(userId);
    throw new ApiError(`You need ${coins.toLocaleString()} coins, but your wallet has ${balance.toLocaleString()}.`, 402);
  }
  return Number(updated.balance);
}

export async function creditWallet(userId: number, coins: number) {
  if (!Number.isSafeInteger(coins) || coins <= 0) return 0;
  await ensureCoinWallet(userId);
  const updated = await dbGet<{ balance: number }>(
    'UPDATE coin_wallets SET balance=balance+?,updated=? WHERE user_id=? RETURNING balance',
    [coins, now(), userId],
  );
  return Number(updated?.balance || 0);
}

