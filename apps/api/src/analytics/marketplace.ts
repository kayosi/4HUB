import type { Db } from '../db/index.js';
import { COUNTS } from '../marketplace/reviewRepo.js';
import { bucketed, fill } from './series.js';
import type { Range } from './range.js';

const n = (v: unknown) => Number(v ?? 0);
const TOP = 10;

export async function marketplaceReport(db: Db, range: Range) {
  const lo = range.from; const hi = range.toExclusive;
  const statuses = (await db.query<{ status: string; c: string }>('select status, count(*) as c from marketplace_products group by status')).rows;
  const publishedInRange = n((await db.query<{ c: string }>('select count(*) as c from marketplace_products where published_at >= $1 and published_at < $2', [lo, hi])).rows[0]?.c);

  const acq = await bucketed(db, range, {
    source: 'marketplace_purchases pu', time: 'pu.completed_at', where: "pu.status in ('completed', 'refunded')",
    measures: { paid: "sum(case when pu.source = 'payment' then 1 else 0 end)", free: "sum(case when pu.source = 'free' then 1 else 0 end)", refunded: "sum(case when pu.status = 'refunded' then 1 else 0 end)" },
  });
  const acquisitions = fill(range, acq, ['paid', 'free', 'refunded'] as const);
  const dl = await bucketed(db, range, { source: 'marketplace_downloads d', time: 'd.created_at', where: 'd.purchase_id is not null', measures: { downloads: 'count(*)', downloaders: 'count(distinct d.user_id)' } });
  const downloads = fill(range, dl, ['downloads', 'downloaders'] as const);
  const uniqueDownloaders = n((await db.query<{ c: string }>('select count(distinct user_id) as c from marketplace_downloads where purchase_id is not null and created_at >= $1 and created_at < $2', [lo, hi])).rows[0]?.c);

  const top = (await db.query<{ id: string; name: string; paid: string; free: string }>(
    `select p.id, p.name, sum(case when pu.source = 'payment' then 1 else 0 end) as paid, sum(case when pu.source = 'free' then 1 else 0 end) as free
       from marketplace_products p join marketplace_purchases pu on pu.product_id = p.id
      where pu.status in ('completed', 'refunded') and pu.completed_at >= $1 and pu.completed_at < $2
      group by p.id, p.name order by count(*) desc, p.name asc limit ${TOP}`, [lo, hi])).rows;
  const ids = top.map((t) => t.id);
  const dlBy = new Map<string, number>(); const ratingBy = new Map<string, { avg: number | null; n: number }>();
  if (ids.length) {
    // One grouped query per measure for all top products (was two queries per product, one after another).
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const [dls, ratings] = await Promise.all([
      db.query<{ product_id: string; c: string }>(`select product_id, count(*) as c from marketplace_downloads where product_id in (${ph}) and purchase_id is not null and created_at >= $${ids.length + 1} and created_at < $${ids.length + 2} group by product_id`, [...ids, lo, hi]),
      db.query<{ product_id: string; a: string | null; c: string }>(`select r.product_id, avg(r.rating) as a, count(*) as c from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id where r.product_id in (${ph}) and ${COUNTS} group by r.product_id`, ids),
    ]);
    for (const r of dls.rows) dlBy.set(r.product_id, n(r.c));
    for (const r of ratings.rows) ratingBy.set(r.product_id, { avg: r.a == null ? null : Math.round(Number(r.a) * 10) / 10, n: n(r.c) });
  }
  const popularity = top.map((t) => ({ productId: t.id, name: t.name, paid: n(t.paid), free: n(t.free), acquisitions: n(t.paid) + n(t.free), downloads: dlBy.get(t.id) ?? 0, rating: ratingBy.get(t.id) ?? { avg: null, n: 0 } }));

  const dist = (await db.query<{ rating: number; c: string }>(`select r.rating, count(*) as c from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id where ${COUNTS} group by r.rating`)).rows;
  const counted = dist.reduce((s, r) => s + n(r.c), 0);
  const sum = dist.reduce((s, r) => s + Number(r.rating) * n(r.c), 0);
  const newReviews = n((await db.query<{ c: string }>(`select count(*) as c from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id where ${COUNTS} and r.created_at >= $1 and r.created_at < $2`, [lo, hi])).rows[0]?.c);

  const sumOf = (k: 'paid' | 'free' | 'refunded') => acquisitions.reduce((s, p) => s + p[k], 0);
  return {
    products: { byStatus: Object.fromEntries(statuses.map((r) => [r.status, n(r.c)])), publishedInRange },
    acquisitions: { paid: sumOf('paid'), free: sumOf('free'), refunded: sumOf('refunded'), series: acquisitions },
    downloads: { total: downloads.reduce((s, p) => s + p.downloads, 0), uniqueDownloaders, series: downloads.map((p) => ({ bucket: p.bucket, start: p.start, end: p.end, downloads: p.downloads })) },
    popularity,
    reviews: { counted, average: counted === 0 ? null : Math.round((sum / counted) * 10) / 10, newInRange: newReviews, distribution: [5, 4, 3, 2, 1].map((rating) => ({ rating, reviews: n(dist.find((r) => Number(r.rating) === rating)?.c) })) },
  };
}
