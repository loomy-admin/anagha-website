import { Router, type Request, type Response } from 'express';
import { attachCustomer } from '../lib/customerAuth.js';
import {
  createPromotion,
  deletePromotion,
  getPromoSettings,
  listLivePromotions,
  listPromotions,
  publicPromotion,
  quotePromotions,
  savePromoSettings,
  updatePromotion,
} from '../lib/promotions.js';

function handle(err: unknown, res: Response, fallback: string) {
  const status =
    typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) || 500 : 500;
  const message = err instanceof Error ? err.message : fallback;
  if (status >= 500) console.error('[promotions]', err);
  res.status(status).json({ error: message || fallback });
}

function tagsFromBody(body: unknown) {
  const raw = body && typeof body === 'object' ? (body as { tag_numbers?: unknown }).tag_numbers : [];
  const list = Array.isArray(raw) ? raw : [];
  return [...new Set(list.map((tag) => String(tag || '').trim().toUpperCase()).filter(Boolean))];
}

export const publicPromotionsRouter = Router();

publicPromotionsRouter.get('/', async (_req, res) => {
  try {
    const [promotions, settings] = await Promise.all([listLivePromotions(), getPromoSettings()]);
    res.json({ data: { promotions, settings } });
  } catch (err) {
    handle(err, res, 'Failed to load promotions');
  }
});

publicPromotionsRouter.post('/quote', attachCustomer, async (req: Request, res: Response) => {
  try {
    const quote = await quotePromotions({
      tags: tagsFromBody(req.body),
      couponCode: req.body?.coupon_code,
      offerCode: req.body?.offer_code,
      offerId: req.body?.offer_id,
      skipOffer: Boolean(req.body?.skip_offer),
      skipCoupon: Boolean(req.body?.skip_coupon),
      customerId: req.customer?.id,
    });
    res.json({ data: quote });
  } catch (err) {
    handle(err, res, 'Failed to quote promotions');
  }
});

export const adminPromotionsRouter = Router();

adminPromotionsRouter.get('/settings', async (_req, res) => {
  try {
    res.json({ data: await getPromoSettings() });
  } catch (err) {
    handle(err, res, 'Failed to load settings');
  }
});

adminPromotionsRouter.put('/settings', async (req, res) => {
  try {
    res.json({ data: await savePromoSettings(req.body || {}) });
  } catch (err) {
    handle(err, res, 'Failed to save settings');
  }
});

adminPromotionsRouter.get('/', async (_req, res) => {
  try {
    const rows = await listPromotions();
    res.json({ data: { promotions: rows.map(publicPromotion) } });
  } catch (err) {
    handle(err, res, 'Failed to load promotions');
  }
});

adminPromotionsRouter.post('/', async (req, res) => {
  try {
    const row = await createPromotion(req.body || {});
    res.json({ data: publicPromotion(row) });
  } catch (err) {
    handle(err, res, 'Failed to create promotion');
  }
});

adminPromotionsRouter.put('/:id', async (req, res) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const row = await updatePromotion(String(id || ''), req.body || {});
    res.json({ data: publicPromotion(row) });
  } catch (err) {
    handle(err, res, 'Failed to update promotion');
  }
});

adminPromotionsRouter.delete('/:id', async (req, res) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    await deletePromotion(String(id || ''));
    res.json({ success: true });
  } catch (err) {
    handle(err, res, 'Failed to delete promotion');
  }
});
