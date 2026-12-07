import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../auth/AuthContext';
import { BODY_MAX, BODY_MIN, REVIEW_SORT_LABEL, TITLE_MAX, reviewMessage, starText, type OwnReview, type Review, type ReviewPage, type ReviewSort } from '../../lib/reviews';
import { fmtDate } from '../../lib/billing';
import type { ProductDetail } from '../../lib/marketplace';
import { Alert, Button, ButtonLink, Card, Spinner } from '../ui';

const PAGE = 5;

function Summary({ s }: { s: ReviewPage['summary'] }) {
  if (s.count === 0) return <p className="muted">No reviews yet.</p>;
  return (
    <div className="rating-summary">
      <div>
        <p className="rating-average" aria-label={`Average rating ${s.average} out of 5`}>{s.average?.toFixed(1)}</p>
        <p className="rating-stars" aria-hidden="true">{starText(Math.round(s.average ?? 0))}</p>
        <p className="muted small">{s.count} {s.count === 1 ? 'review' : 'reviews'}</p>
      </div>
      <ul className="rating-bars" aria-label="Ratings breakdown">
        {([5, 4, 3, 2, 1] as const).map((n) => (
          <li key={n}>
            <span className="small">{n} {n === 1 ? 'star' : 'stars'}</span>
            <span className="rating-bar" aria-hidden="true"><span style={{ width: `${(s.distribution[String(n) as '1'] / s.count) * 100}%` }} /></span>
            <span className="small muted">{s.distribution[String(n) as '1']}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReviewForm({ slug, existing, onSaved, onCancel }: { slug: string; existing: OwnReview | null; onSaved: () => void; onCancel?: () => void }) {
  const [rating, setRating] = useState(existing?.rating ?? 0);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [errors, setErrors] = useState<{ rating?: string; body?: string; title?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (rating < 1) next.rating = 'Choose a rating from 1 to 5 stars';
    if (body.trim().length < BODY_MIN) next.body = `Write at least ${BODY_MIN} characters`;
    if (Object.keys(next).length) return setErrors(next);
    setBusy(true); setErrors({});
    try {
      // Only what the member wrote is sent. Who they are and what they own is decided by the server.
      await api(`/marketplace/products/${encodeURIComponent(slug)}/reviews${existing ? '/mine' : ''}`, { method: existing ? 'PUT' : 'POST', body: { rating, title: title.trim(), body: body.trim() } });
      onSaved();
    } catch (err) {
      const d = err instanceof ApiError ? err.details : undefined;
      setErrors(d && (d.body || d.title || d.rating) ? { ...(d.body ? { body: d.body } : {}), ...(d.title ? { title: d.title } : {}), ...(d.rating ? { rating: d.rating } : {}) } : { form: reviewMessage(err) });
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={submit} noValidate aria-label={existing ? 'Edit your review' : 'Write a review'}>
      <fieldset className="rating-input">
        <legend>Your rating</legend>
        <div className="row">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="check"><input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} /> {n}<span className="sr-only"> {n === 1 ? 'star' : 'stars'}</span></label>
          ))}
        </div>
        {errors.rating && <span className="field-error" role="alert">{errors.rating}</span>}
      </fieldset>
      <div className="field">
        <label htmlFor="review-title">Title (optional)</label>
        <input id="review-title" className="input" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
        {errors.title && <span className="field-error" role="alert">{errors.title}</span>}
      </div>
      <div className="field">
        <label htmlFor="review-body">Your review</label>
        <textarea id="review-body" className="input" rows={5} value={body} maxLength={BODY_MAX} onChange={(e) => setBody(e.target.value)} aria-describedby="review-count" />
        <span id="review-count" className="muted small">{body.length} / {BODY_MAX} characters</span>
        {errors.body && <span className="field-error" role="alert">{errors.body}</span>}
      </div>
      {errors.form && <Alert>{errors.form}</Alert>}
      <div className="row">
        <Button type="submit" loading={busy}>{existing ? 'Save changes' : 'Submit review'}</Button>
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

function OwnReviewPanel({ review, canEdit, slug, onSaved }: { review: OwnReview; canEdit: boolean; slug: string; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <ReviewForm slug={slug} existing={review} onSaved={() => { setEditing(false); onSaved(); }} onCancel={() => setEditing(false)} />;
  return (
    <div className="stack" data-testid="own-review">
      <p><strong>Your review</strong> <span aria-label={`${review.rating} out of 5`}>{starText(review.rating)}</span></p>
      {review.title && <p><strong>{review.title}</strong></p>}
      <p className="plain-text">{review.body}</p>
      {review.status !== 'published' && <Alert>Your review was taken down by our moderators, so it is not shown and cannot be edited.</Alert>}
      {review.status === 'published' && !review.counted && <Alert kind="info">Your review is not shown because the purchase behind it was refunded.</Alert>}
      {canEdit && <div><Button small variant="secondary" onClick={() => setEditing(true)}>Edit your review</Button></div>}
    </div>
  );
}

/** Ratings and customer reviews. All text is rendered as text (never as markup); who may write is decided by the server. */
export function Reviews({ product }: { product: ProductDetail }) {
  const { user } = useAuth();
  const [sort, setSort] = useState<ReviewSort>('newest');
  const [items, setItems] = useState<Review[]>([]);
  const [page, setPage] = useState<ReviewPage>();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [nonce, setNonce] = useState(0);
  const base = `/marketplace/products/${encodeURIComponent(product.slug)}/reviews`;

  useEffect(() => {
    let live = true;
    api<ReviewPage>(`${base}?sort=${sort}&limit=${PAGE}&offset=0`)
      .then((r) => { if (live) { setPage(r); setItems(r.reviews); setState('ready'); } })
      .catch((e) => { if (live) { setError(reviewMessage(e)); setState('error'); } });
    return () => { live = false; };
  }, [base, sort, nonce, user?.id]);

  const loadMore = async () => {
    setMore(true);
    try {
      const r = await api<ReviewPage>(`${base}?sort=${sort}&limit=${PAGE}&offset=${items.length}`);
      setItems((cur) => [...cur, ...r.reviews]); setPage(r);
    } catch (e) { setError(reviewMessage(e)); } finally { setMore(false); }
  };
  const reload = () => { setState('loading'); setNonce((n) => n + 1); };

  return (
    <Card title="Ratings and reviews">
      {state === 'loading' && <Spinner label="Loading reviews" />}
      {state === 'error' && <p role="alert" className="negative">{error} <Button small variant="ghost" onClick={reload}>Try again</Button></p>}
      {state === 'ready' && page && (
        <div className="stack">
          <Summary s={page.summary} />
          {/* Who can write */}
          {!user && <p className="muted small">Only people who own this product can review it. <Link to="/login">Sign in</Link> to continue.</p>}
          {user && page.viewer && !page.viewer.entitled && !page.viewer.review && <p className="muted small" role="note">Only verified buyers can leave a review. Buy or add this product to review it.</p>}
          {page.viewer?.canReview && <ReviewForm slug={product.slug} existing={null} onSaved={reload} />}
          {page.viewer?.review && <OwnReviewPanel review={page.viewer.review} canEdit={page.viewer.canEdit} slug={product.slug} onSaved={reload} />}

          {page.total > 0 && (
            <div className="field" style={{ maxWidth: 240 }}>
              <label htmlFor="review-sort">Sort reviews</label>
              <select id="review-sort" className="input" value={sort} onChange={(e) => { setState('loading'); setSort(e.target.value as ReviewSort); }}>
                {(Object.keys(REVIEW_SORT_LABEL) as ReviewSort[]).map((s) => <option key={s} value={s}>{REVIEW_SORT_LABEL[s]}</option>)}
              </select>
            </div>
          )}
          {items.length > 0 && (
            <ul className="review-list" aria-label="Reviews">
              {items.map((r) => (
                <li key={r.id} className="review-item">
                  <p style={{ margin: 0 }}><span aria-label={`${r.rating} out of 5`}>{starText(r.rating)}</span> {r.title && <strong>{r.title}</strong>}</p>
                  <p className="plain-text">{r.body}</p>
                  <p className="muted small" style={{ margin: 0 }}>{r.authorName} · {fmtDate(r.createdAt)}{r.editedAt ? ' · edited' : ''} · Verified purchase</p>
                </li>
              ))}
            </ul>
          )}
          {error && <Alert>{error}</Alert>}
          {page.hasMore && <div><Button variant="secondary" loading={more} onClick={loadMore}>Load more reviews</Button></div>}
          {!user && page.total === 0 && <ButtonLink to="/marketplace" variant="ghost" small>Browse more products</ButtonLink>}
        </div>
      )}
    </Card>
  );
}
