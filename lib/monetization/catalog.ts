import { dbAll, dbGet, dbRun, dbTransaction, ensureDatabaseSchema, dbBool, type DbRow } from '@/lib/db';
import { now } from '@/lib/auth';
import { wearableFor, type WearableAttachment } from '@/lib/live/wearables';
import { giftArtFields } from '@/lib/monetization/giftArt';

export type GiftTier = 'low' | 'mid' | 'high';
export type GiftAssetType = 'unicode' | 'svg' | 'png' | 'image' | 'lottie';

export type GiftCatalogRow = DbRow & {
  id: string;
  name: string;
  coin_cost: number;
  tier: GiftTier;
  asset_type: GiftAssetType;
  asset_value: string;
  fallback_emoji: string;
  animation: string;
  sort_order: number;
  active: boolean | number;
  created: number;
  updated: number;
};

export type GiftCatalogItem = {
  id: string;
  name: string;
  coinCost: number;
  tier: GiftTier;
  assetType: GiftAssetType;
  assetValue: string;
  fallbackEmoji: string;
  animation: string;
  sortOrder: number;
  active: boolean;
  /* Set for gifts worn on the streamer's face while they play (lib/live/wearables.ts); null for every other gift. */
  attachment: WearableAttachment | null;
};

const DEFAULT_GIFTS = [
  { id: 'rose', name: 'Rose', coinCost: 1, tier: 'low', assetType: 'unicode', assetValue: '🌹', fallbackEmoji: '🌹', animation: 'trail', sortOrder: 10 },
  { id: 'clap', name: 'Clap', coinCost: 5, tier: 'low', assetType: 'unicode', assetValue: '👏', fallbackEmoji: '👏', animation: 'trail', sortOrder: 20 },
  { id: 'fire', name: 'Fire', coinCost: 10, tier: 'low', assetType: 'unicode', assetValue: '🔥', fallbackEmoji: '🔥', animation: 'trail', sortOrder: 30 },
  { id: 'heart-hands', name: 'Heart Hands', coinCost: 25, tier: 'low', assetType: 'unicode', assetValue: '🫶', fallbackEmoji: '🫶', animation: 'trail', sortOrder: 40 },
  { id: 'coooins', name: 'COOOINS!', coinCost: 50, tier: 'mid', assetType: 'svg', assetValue: '/gifts/coooins.svg', fallbackEmoji: '🪙', animation: 'mid', sortOrder: 50 },
  { id: 'mic', name: 'Mic', coinCost: 100, tier: 'mid', assetType: 'unicode', assetValue: '🎤', fallbackEmoji: '🎤', animation: 'mid', sortOrder: 60 },
  { id: 'diamond-brim', name: 'Diamond Brim', coinCost: 250, tier: 'high', assetType: 'svg', assetValue: '/gifts/diamond-brim.svg', fallbackEmoji: '💎', animation: 'burst', sortOrder: 70 },
  { id: 'crown', name: 'The Crown', coinCost: 500, tier: 'high', assetType: 'svg', assetValue: '/gifts/crown.svg', fallbackEmoji: '👑', animation: 'burst', sortOrder: 80 },
] as const;

function itemOutput(row: GiftCatalogRow): GiftCatalogItem {
  const storedType = ['unicode', 'svg', 'png', 'image', 'lottie'].includes(String(row.asset_type)) ? row.asset_type : 'unicode';
  // Unicode gifts are shown with bundled art (lib/monetization/giftArt.ts); the row itself is unchanged.
  const art = giftArtFields(String(row.id), storedType, String(row.asset_value || row.fallback_emoji || '🎁'));
  return {
    id: String(row.id),
    name: String(row.name),
    coinCost: Number(row.coin_cost),
    tier: row.tier === 'high' || row.tier === 'mid' ? row.tier : 'low',
    assetType: art.assetType as GiftAssetType,
    assetValue: art.assetValue,
    fallbackEmoji: String(row.fallback_emoji || '🎁'),
    animation: String(row.animation || 'trail'),
    sortOrder: Number(row.sort_order || 0),
    active: Boolean(row.active),
    attachment: wearableFor(String(row.id))?.attachment ?? null,
  };
}

export async function ensureGiftCatalog() {
  await ensureDatabaseSchema();
  const existing = await dbGet<{ count: number }>('SELECT COUNT(*) AS count FROM gift_catalog WHERE active=?', [dbBool(true)]);
  if (Number(existing?.count || 0) > 0) return;
  await dbTransaction(async () => {
    for (const gift of DEFAULT_GIFTS) {
      await dbRun(
        'INSERT INTO gift_catalog(id,name,coin_cost,tier,asset_type,asset_value,fallback_emoji,animation,sort_order,active,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
        [gift.id, gift.name, gift.coinCost, gift.tier, gift.assetType, gift.assetValue, gift.fallbackEmoji, gift.animation, gift.sortOrder, dbBool(true), now(), now()],
      );
    }
  });
}

export async function listGiftCatalog(includeInactive = false) {
  await ensureGiftCatalog();
  const rows = includeInactive
    ? await dbAll<GiftCatalogRow>('SELECT * FROM gift_catalog ORDER BY sort_order ASC,id ASC')
    : await dbAll<GiftCatalogRow>('SELECT * FROM gift_catalog WHERE active=? ORDER BY sort_order ASC,id ASC', [dbBool(true)]);
  return rows.map(itemOutput);
}

export async function giftById(id: string, includeInactive = false) {
  await ensureGiftCatalog();
  const row = await dbGet<GiftCatalogRow>(
    includeInactive ? 'SELECT * FROM gift_catalog WHERE id=?' : 'SELECT * FROM gift_catalog WHERE id=? AND active=?',
    includeInactive ? [id] : [id, dbBool(true)],
  );
  return row ? itemOutput(row) : null;
}

