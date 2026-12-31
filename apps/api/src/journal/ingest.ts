import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';
import { withTransaction } from '../db/index.js';
import type { ProviderTrade } from './provider.js';

/**
 * Writes provider trades for ONE account. Safe to repeat and to overlap: (account_id, provider_trade_id) is unique, so a trade that is
 * imported again (a retry, a later sync, a corrected closed trade) updates the existing row instead of creating a second one.
 * The user and account are checked here, in the same statement, so trades can never be attached to someone else's account.
 * Returns how many trades were new and how many already existed.
 */
export async function ingestTrades(db: Db, userId: string, accountId: string, trades: ProviderTrade[]): Promise<{ created: number; updated: number }> {
  return withTransaction(db, async (tx) => {
    const owner = await tx.query('select 1 from trading_accounts where id = $1 and user_id = $2', [accountId, userId]);
    if (owner.rows.length === 0) throw new Error('Account not found for this user');
    let created = 0; let updated = 0;
    for (const t of trades) {
      const existing = await tx.query('select 1 from journal_trades where account_id = $1 and provider_trade_id = $2', [accountId, t.providerTradeId]);
      await tx.query(
        `insert into journal_trades (id, user_id, account_id, provider_trade_id, symbol, direction, volume, opened_at, closed_at, entry_price, exit_price, stop_loss, take_profit,
           profit_minor, commission_minor, swap_minor, fee_minor, currency)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         on conflict (account_id, provider_trade_id) do update set volume = excluded.volume, entry_price = excluded.entry_price, closed_at = excluded.closed_at, exit_price = excluded.exit_price, stop_loss = excluded.stop_loss,
           take_profit = excluded.take_profit, profit_minor = excluded.profit_minor, commission_minor = excluded.commission_minor, swap_minor = excluded.swap_minor,
           fee_minor = excluded.fee_minor, updated_at = now()`,
        [randomUUID(), userId, accountId, t.providerTradeId, t.symbol, t.direction, t.volume, t.openedAt, t.closedAt, t.entryPrice, t.exitPrice, t.stopLoss, t.takeProfit,
          t.profitMinor, t.commissionMinor, t.swapMinor, t.feeMinor, t.currency]);
      if (existing.rows.length) updated++; else created++;
    }
    await tx.query("update trading_accounts set last_synced_at = now(), last_sync_status = 'ok', last_sync_error = null, status = 'connected', updated_at = now() where id = $1", [accountId]);
    return { created, updated };
  });
}

/** Records a failed sync without touching any imported trade. */
export async function recordSyncFailure(db: Db, accountId: string, message: string): Promise<void> {
  await db.query("update trading_accounts set last_sync_status = 'error', last_sync_error = $2, status = 'error', updated_at = now() where id = $1", [accountId, message.slice(0, 300)]);
}
