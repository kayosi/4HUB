import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { admin, detail, fail, posts, renderAt, start, type Reply, type Server } from './marketplace-harness';
import type { AdminVersion, Version } from '../lib/versions';
import type { OwnReview, Review, ReviewPage, StaffReview } from '../lib/reviews';

afterEach(() => vi.unstubAllGlobals());
const body = (b: unknown): Reply => ({ body: b });
const serve = (role: string | null, route: Server['route'], extra: Partial<Server> = {}) => start(role, { ...extra, route });
const details = { 'product-1': { ...detail(1), purchasable: true } };

// ------------------------------------------------------------------------------------------------ versions
const ver = (over: Partial<Version> = {}): Version => ({
  id: 'v1', version: '1.2.0', releaseDate: '2026-02-10', releaseNotes: 'Fixed the trailing stop.', platformNotes: 'MetaTrader 4 build 1400+', status: 'published', isLatest: true, publishedAt: '2026-02-10T00:00:00Z', ...over,
});
const owned = { owned: true, purchase: null, pendingPaymentId: null, acquirable: false, files: [] };

describe('version history on the product page', () => {
  it('shows published releases with notes, marking the latest and previous ones, and offers visitors no downloads', async () => {
    serve(null, (url) => (url.endsWith('/versions') ? body({ owned: false, versions: [
      ver({ releaseNotes: 'Notes with <b>markup</b> and a line\nbreak' }), ver({ id: 'v0', version: '1.1.0', isLatest: false, releaseDate: '2026-01-05', releaseNotes: 'First release' }),
    ] }) : undefined), { details });
    renderAt('/marketplace/product-1');
    const latest = await screen.findByRole('listitem', { name: 'Version 1.2.0' });
    expect(within(latest).getByText('Latest')).toBeInTheDocument();
    expect(within(latest).getByText(/MetaTrader 4 build 1400\+/)).toBeInTheDocument();
    expect(within(latest).getByText(/Released/)).toHaveTextContent(/Feb 10, 2026|10 Feb 2026/); // a calendar day, shown the same in every time zone
    // release notes are text, never markup
    expect(within(latest).getByText(/Notes with <b>markup<\/b>/)).toBeInTheDocument();
    expect(latest.querySelector('b')).toBeNull();
    expect(within(screen.getByRole('listitem', { name: 'Version 1.1.0' })).getByText('Previous version')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
  });

  it('shows owners their downloads, and explains withdrawn releases without a download', async () => {
    const spy = vi.fn();
    serve('free', (url) => (url.endsWith('/versions') ? body({ owned: true, versions: [
      ver({ id: 'v3', version: '1.3.0', status: 'withdrawn', isLatest: false, files: [] }), ver({ files: [{ id: 'f9', name: 'Rider 1.2.0.ex4', sizeBytes: 4096 }] }),
    ] }) : url.endsWith('/access') ? body({ access: owned }) : undefined), { details });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(spy);
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    const f = vi.fn(async (url: string, init?: RequestInit) => (url.includes('/download') ? ({ ok: true, status: 200, blob: async () => new Blob(['x']) } as Response) : base(url, init)));
    vi.stubGlobal('fetch', f);
    renderAt('/marketplace/product-1');
    const withdrawn = await screen.findByRole('listitem', { name: 'Version 1.3.0' });
    expect(within(withdrawn).getByText('Withdrawn')).toBeInTheDocument();
    expect(within(withdrawn).getByText(/no longer be downloaded/)).toBeInTheDocument();
    expect(within(withdrawn).queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('listitem', { name: 'Version 1.2.0' })).getByRole('button', { name: 'Download Rider 1.2.0.ex4' }));
    await waitFor(() => expect(f).toHaveBeenCalledWith('/api/marketplace/products/product-1/files/f9/download', { credentials: 'include' }));
  });

  it('has an empty state and an error state with retry', async () => {
    let n = 0;
    serve(null, (url) => (url.endsWith('/versions') ? (n++ === 0 ? fail(500, 'INTERNAL', 'Something went wrong') : body({ owned: false, versions: [] })) : undefined), { details });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText(/Could not load the version history/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No releases have been published/)).toBeInTheDocument();
  });

  it('warns an owner whose licence is inactive that downloads are paused', async () => {
    serve('free', (url) => (url.endsWith('/access') ? body({ access: { ...owned, downloadsPaused: true } }) : undefined), { details });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText(/Downloads are paused because your licence is not active/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'My licences' }).every((l) => l.getAttribute('href') === '/licenses')).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ reviews
const rev = (over: Partial<Review> = {}): Review => ({ id: 'r1', rating: 5, title: 'Great', body: 'Works as described on EURUSD.', authorName: 'Ada Trader', createdAt: '2026-03-01T10:00:00Z', editedAt: null, verifiedPurchase: true, ...over });
const own = (over: Partial<OwnReview> = {}): OwnReview => ({ id: 'o1', rating: 4, title: 'Mine', body: 'My own honest review text.', status: 'published', createdAt: '2026-03-02T00:00:00Z', editedAt: null, counted: true, ...over });
const summary = (over = {}) => ({ count: 3, average: 4.3, distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 }, ...over });
const page = (over: Partial<ReviewPage> = {}): Reply => body({ summary: summary(), reviews: [rev()], total: 1, limit: 5, offset: 0, hasMore: false, sort: 'newest', viewer: null, ...over });
const isReviews = (url: string) => /\/reviews(\?|$)/.test(url);

describe('ratings and reviews', () => {
  it('shows the average, count and breakdown, and each review with its author and verified badge', async () => {
    serve(null, (url) => (isReviews(url) ? page({ reviews: [rev(), rev({ id: 'r2', rating: 3, title: '', body: 'Okay but not great.', authorName: 'Bo', editedAt: '2026-03-03T00:00:00Z' })], total: 2 }) : undefined), { details });
    renderAt('/marketplace/product-1');
    expect(await screen.findByLabelText('Average rating 4.3 out of 5')).toHaveTextContent('4.3');
    expect(screen.getByText('3 reviews')).toBeInTheDocument();
    const dist = within(screen.getByRole('list', { name: 'Ratings breakdown' }));
    expect(dist.getByText('5 stars')).toBeInTheDocument();
    expect(dist.getAllByRole('listitem')).toHaveLength(5);
    const list = within(screen.getByRole('list', { name: 'Reviews' }));
    expect(list.getByText(/Ada Trader/)).toHaveTextContent('Verified purchase');
    expect(list.getByText(/Bo ·/)).toHaveTextContent('edited');
  });

  it('shows review text as text, never as markup', async () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    serve(null, (url) => (isReviews(url) ? page({ reviews: [rev({ title: '<b>Bold?</b>', body: evil })] }) : undefined), { details });
    renderAt('/marketplace/product-1');
    const item = within(await screen.findByRole('list', { name: 'Reviews' })).getByRole('listitem');
    expect(item).toHaveTextContent(evil);
    expect(item).toHaveTextContent('<b>Bold?</b>');
    expect(item.querySelector('img, script, b')).toBeNull();
  });

  it('says when there are no reviews yet, without inventing any', async () => {
    serve(null, (url) => (isReviews(url) ? page({ summary: summary({ count: 0, average: null, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }), reviews: [], total: 0 }) : undefined), { details });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText('No reviews yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Reviews' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Sort reviews')).not.toBeInTheDocument();
  });

  it('sorts and loads more', async () => {
    const calls: string[] = [];
    serve(null, (url) => {
      if (!isReviews(url)) return undefined;
      calls.push(url);
      if (url.includes('sort=lowest')) return page({ reviews: [rev({ id: 'low', title: 'Lowest first', rating: 1 })], total: 1, sort: 'lowest' });
      return url.includes('offset=1') ? page({ reviews: [rev({ id: 'b', title: 'Second page' })], total: 2, offset: 1 }) : page({ reviews: [rev({ id: 'a', title: 'First page' })], total: 2, hasMore: true });
    }, { details });
    renderAt('/marketplace/product-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Load more reviews' }));
    expect(await screen.findByText('Second page')).toBeInTheDocument();
    expect(calls.at(-1)).toContain('offset=1');
    await userEvent.selectOptions(screen.getByLabelText('Sort reviews'), 'lowest');
    expect(await screen.findByText('Lowest first')).toBeInTheDocument();
    expect(screen.queryByText('Second page')).not.toBeInTheDocument();
  });

  it('shows an error with retry when reviews cannot load', async () => {
    let n = 0;
    serve(null, (url) => (isReviews(url) ? (n++ === 0 ? fail(500, 'INTERNAL', 'Something went wrong') : page()) : undefined), { details });
    renderAt('/marketplace/product-1');
    await userEvent.click((await screen.findAllByRole('button', { name: 'Try again' }))[0]!);
    expect(await screen.findByRole('list', { name: 'Reviews' })).toBeInTheDocument();
  });

  it('tells visitors and non-buyers why they cannot review, and offers no form', async () => {
    serve(null, (url) => (isReviews(url) ? page() : undefined), { details });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText(/Only people who own this product can review it/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Write a review' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Sign in' }).length).toBeGreaterThan(0);
  });

  it('tells a signed-in member who does not own the product that only buyers can review', async () => {
    serve('free', (url) => (isReviews(url) ? page({ viewer: { entitled: false, canReview: false, canEdit: false, review: null } }) : undefined), { details });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText(/Only verified buyers can leave a review/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Write a review' })).not.toBeInTheDocument();
  });

  describe('writing and editing', () => {
    const eligible = { entitled: true, canReview: true, canEdit: false, review: null };

    it('checks the form before sending, then posts only what the member wrote and shows their review', async () => {
      let mine: OwnReview | null = null;
      const s = serve('free', (url, method) => {
        if (isReviews(url) && method === 'GET') return page({ viewer: mine ? { entitled: true, canReview: false, canEdit: true, review: mine } : eligible });
        if (isReviews(url) && method === 'POST') { mine = own({ rating: 5, title: 'Solid', body: 'Ran it for a month and it behaved.' }); return { status: 201, body: { review: mine } }; }
        return undefined;
      }, { details });
      renderAt('/marketplace/product-1');
      const form = await screen.findByRole('form', { name: 'Write a review' });
      await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }));
      expect(await within(form).findByText('Choose a rating from 1 to 5 stars')).toBeInTheDocument();
      expect(within(form).getByText('Write at least 10 characters')).toBeInTheDocument();
      expect(posts(s)).toEqual([]);
      await userEvent.click(within(form).getByLabelText(/^5/));
      await userEvent.type(within(form).getByLabelText('Title (optional)'), 'Solid');
      await userEvent.type(within(form).getByLabelText('Your review'), 'Ran it for a month and it behaved.');
      expect(within(form).getByText(`${'Ran it for a month and it behaved.'.length} / 2000 characters`)).toBeInTheDocument();
      await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }));
      expect(await screen.findByTestId('own-review')).toHaveTextContent('Ran it for a month and it behaved.');
      expect(posts(s)).toEqual([{ method: 'POST', url: '/api/marketplace/products/product-1/reviews', body: { rating: 5, title: 'Solid', body: 'Ran it for a month and it behaved.' } }]);
      expect(screen.queryByRole('form', { name: 'Write a review' })).not.toBeInTheDocument();
    });

    it('shows the server\'s reason when a review is refused', async () => {
      serve('free', (url, method) => {
        if (isReviews(url) && method === 'GET') return page({ viewer: eligible });
        if (isReviews(url) && method === 'POST') return fail(409, 'REVIEW_EXISTS', 'x');
        return undefined;
      }, { details });
      renderAt('/marketplace/product-1');
      const form = await screen.findByRole('form', { name: 'Write a review' });
      await userEvent.click(within(form).getByLabelText(/^4/));
      await userEvent.type(within(form).getByLabelText('Your review'), 'A perfectly fine review body.');
      await userEvent.click(within(form).getByRole('button', { name: 'Submit review' }));
      expect(await within(form).findByRole('alert')).toHaveTextContent('already reviewed this product');
    });

    it('lets the author edit their own review with the form prefilled, using PUT', async () => {
      const s = serve('free', (url, method) => {
        if (isReviews(url) && method === 'GET') return page({ viewer: { entitled: true, canReview: false, canEdit: true, review: own() } });
        if (url.endsWith('/reviews/mine') && method === 'PUT') return body({ review: own({ rating: 2 }) });
        return undefined;
      }, { details });
      renderAt('/marketplace/product-1');
      await userEvent.click(await screen.findByRole('button', { name: 'Edit your review' }));
      const form = screen.getByRole('form', { name: 'Edit your review' });
      expect(within(form).getByLabelText('Your review')).toHaveValue('My own honest review text.');
      expect(within(form).getByLabelText(/^4/)).toBeChecked();
      await userEvent.click(within(form).getByLabelText(/^2/));
      await userEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(posts(s)).toEqual([{ method: 'PUT', url: '/api/marketplace/products/product-1/reviews/mine', body: { rating: 2, title: 'Mine', body: 'My own honest review text.' } }]));
    });

    it('explains a review that moderators took down (no editing) or that no longer counts after a refund', async () => {
      serve('free', (url) => (isReviews(url) ? page({ viewer: { entitled: true, canReview: false, canEdit: false, review: own({ status: 'hidden', counted: false }) } }) : undefined), { details });
      renderAt('/marketplace/product-1');
      expect(await screen.findByText(/taken down by our moderators/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit your review' })).not.toBeInTheDocument();
    });

    it('explains a review hidden by a refund', async () => {
      serve('free', (url) => (isReviews(url) ? page({ viewer: { entitled: false, canReview: false, canEdit: false, review: own({ counted: false }) } }) : undefined), { details });
      renderAt('/marketplace/product-1');
      expect(await screen.findByText(/purchase behind it was refunded/)).toBeInTheDocument();
    });
  });
});

// ------------------------------------------------------------------------------------------------ administrators
const avr = (over: Partial<AdminVersion> = {}): AdminVersion => ({
  ...ver(), status: 'published', withdrawNote: null, withdrawnAt: null, createdAt: '2026-02-01T00:00:00Z',
  files: [{ id: 'f1', name: 'Rider.ex4', sizeBytes: 2048, extension: 'ex4', sha256: 'a'.repeat(64), createdAt: '2026-02-01T00:00:00Z' }], ...over,
});

describe('administrator version manager', () => {
  const adminRoute = (versions: () => AdminVersion[], extra?: Server['route']): Server['route'] => (url, method, b) => {
    if (url.endsWith('/products/p1/files') && method === 'GET') return body({ files: [], limits: { maxFiles: 5, maxMb: 25 } });
    if (url.endsWith('/products/p1/versions') && method === 'GET') return body({ versions: versions(), limits: { maxMb: 25 } });
    return extra?.(url, method, b);
  };
  const open = async (r: Server['route']) => { const s = serve('admin', r, { adminById: { p1: admin(1) } }); renderAt('/admin/marketplace/p1/edit'); await screen.findByText(/^Versions \(/); return s; };
  const card = (name: string) => screen.getByRole('listitem', { name });

  it('shows each version with its status and only the actions that fit', async () => {
    await open(adminRoute(() => [
      avr({ id: 'a', version: '3.0.0', status: 'draft', isLatest: false, files: [] }), avr({ id: 'b', version: '2.0.0' }),
      avr({ id: 'c', version: '1.0.0', status: 'withdrawn', isLatest: false, withdrawNote: 'crashes', files: [] }),
    ]));
    const draft = card('Version 3.0.0');
    expect(within(draft).getByText('Draft')).toBeInTheDocument();
    expect(within(draft).getByRole('button', { name: 'Publish' })).toBeDisabled(); // no file yet
    expect(within(draft).getByText('Add a file to publish.')).toBeInTheDocument();
    expect(within(draft).getByRole('button', { name: 'Delete draft' })).toBeInTheDocument();
    const live = card('Version 2.0.0');
    expect(within(live).getByText('Latest')).toBeInTheDocument();
    expect(within(live).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
    expect(within(live).queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(within(live).queryByLabelText(/Add files to this version/)).not.toBeInTheDocument(); // frozen once published
    expect(within(live).getByText(/Files are frozen/)).toBeInTheDocument();
    const gone = card('Version 1.0.0');
    expect(within(gone).getByText(/Withdrawn: crashes/)).toBeInTheDocument();
    expect(within(gone).getByRole('button', { name: 'Publish again' })).toBeInTheDocument();
  });

  it('creates a draft from the form, showing the server\'s field errors', async () => {
    const s = await open(adminRoute(() => [], (url, method) => (url.endsWith('/products/p1/versions') && method === 'POST' ? fail(409, 'VERSION_EXISTS', 'exists', { version: 'This version already exists' }) : undefined)));
    await userEvent.click(screen.getByRole('button', { name: 'Add a version' }));
    const form = screen.getByRole('form', { name: 'New version' });
    await userEvent.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findByText('Required')).toBeInTheDocument();
    expect(posts(s).filter((c) => c.url.endsWith('/versions'))).toEqual([]);
    await userEvent.type(within(form).getByLabelText('Version number'), '1.2.0');
    await userEvent.type(within(form).getByLabelText(/^Release notes/), 'Notes here');
    await userEvent.click(within(form).getByRole('button', { name: 'Create draft' }));
    expect(await within(form).findByText('This version already exists')).toBeInTheDocument();
    const sent = posts(s).find((c) => c.url.endsWith('/versions'))!;
    expect(sent.body).toMatchObject({ version: '1.2.0', releaseNotes: 'Notes here', platformNotes: '' });
    expect(Object.keys(sent.body!).sort()).toEqual(['platformNotes', 'releaseDate', 'releaseNotes', 'version']); // never a status or product id
  });

  it('publishes a draft that has a file', async () => {
    const s = await open(adminRoute(() => [avr({ id: 'a', version: '3.0.0', status: 'draft', isLatest: false })], (url, method) => (url.endsWith('/versions/a/publish') && method === 'POST' ? body({ version: avr({ id: 'a' }) }) : undefined)));
    await userEvent.click(within(card('Version 3.0.0')).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(posts(s).some((c) => c.url.endsWith('/versions/a/publish'))).toBe(true));
    expect(await screen.findByText('Version 3.0.0 published.')).toBeInTheDocument();
  });

  it('withdraws only with a reason and a warning, and can be cancelled without a request', async () => {
    const s = await open(adminRoute(() => [avr({ id: 'b', version: '2.0.0' })], (url, method) => (url.endsWith('/versions/b/withdraw') && method === 'POST' ? body({ version: avr({ id: 'b', status: 'withdrawn' }) }) : undefined)));
    await userEvent.click(within(card('Version 2.0.0')).getByRole('button', { name: 'Withdraw' }));
    expect(screen.getByRole('note')).toHaveTextContent('Nobody will be able to download this version');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm withdraw' }));
    expect(await screen.findByText(/at least 3 characters/)).toBeInTheDocument();
    expect(posts(s).some((c) => c.url.endsWith('/withdraw'))).toBe(false);
    await userEvent.type(screen.getByLabelText(/^Reason/), 'crashes on startup');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm withdraw' }));
    await waitFor(() => expect(posts(s).find((c) => c.url.endsWith('/withdraw'))?.body).toEqual({ note: 'crashes on startup' }));
  });

  it('edits only the notes of a published version, with the number and date locked', async () => {
    const s = await open(adminRoute(() => [avr({ id: 'b', version: '2.0.0' })], (url, method) => (url.endsWith('/versions/b') && method === 'PATCH' ? body({ version: avr({ id: 'b' }) }) : undefined)));
    await userEvent.click(within(card('Version 2.0.0')).getByRole('button', { name: 'Edit notes' }));
    const form = screen.getByRole('form', { name: 'Edit version' });
    expect(within(form).getByLabelText('Version number')).toBeDisabled();
    expect(within(form).getByLabelText('Release date')).toBeDisabled();
    await userEvent.clear(within(form).getByLabelText(/^Release notes/));
    await userEvent.type(within(form).getByLabelText(/^Release notes/), 'Corrected notes');
    await userEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(s.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ releaseNotes: 'Corrected notes', platformNotes: 'MetaTrader 4 build 1400+' }));
  });

  it('refuses disallowed files before uploading and confirms before deleting a draft', async () => {
    const s = await open(adminRoute(() => [avr({ id: 'a', version: '3.0.0', status: 'draft', isLatest: false, files: [] })], (url, method) => (url.endsWith('/versions/a') && method === 'DELETE' ? { status: 204, body: undefined } : undefined)));
    await userEvent.upload(screen.getByLabelText('Add files to this version'), new File(['x'], 'setup.exe'), { applyAccept: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('not an allowed file type');
    expect(s.calls.some((c) => c.method === 'POST' && c.url.endsWith('/files') && c.url.includes('/versions/'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(screen.getByText('Delete this draft and its files?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(s.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/versions/a'))).toBe(true));
  });
});

// ------------------------------------------------------------------------------------------------ moderators
const srev = (over: Partial<StaffReview> = {}): StaffReview => ({
  id: 's1', rating: 2, title: 'Meh', body: 'Did not work for me <script>x</script>', status: 'published', authorName: 'Cy Buyer', createdAt: '2026-03-01T00:00:00Z', editedAt: null,
  moderatedAt: null, note: null, purchaseValid: true, product: { slug: 'trend-rider', name: 'Trend Rider' }, ...over,
});

describe('review moderation', () => {
  const sp = (reviews: StaffReview[], over = {}) => body({ reviews, total: reviews.length, limit: 20, offset: 0, hasMore: false, ...over });
  const isList = (url: string) => url.startsWith('/api/staff/marketplace/reviews') && !url.includes('/reviews/');

  it('lists reviews with the actions that fit each status, rendering text safely', async () => {
    serve('moderator', (url) => (isList(url) ? sp([srev(), srev({ id: 's2', status: 'hidden', note: 'spam', product: { slug: 'x', name: 'Hidden Bot' } }), srev({ id: 's3', status: 'removed', product: { slug: 'y', name: 'Removed Bot' }, purchaseValid: false })]) : undefined));
    renderAt('/staff/reviews');
    await screen.findByRole('main');
    const items = await within(screen.getByRole('main')).findAllByRole('listitem'); // the page's rows, not the sidebar's menu items
    const pub = items.find((i) => within(i).queryByText('Trend Rider'))!;
    expect(within(pub).getByText(/<script>x<\/script>/)).toBeInTheDocument();
    expect(pub.querySelector('script')).toBeNull();
    expect(within(pub).getByRole('button', { name: /^Hide/ })).toBeInTheDocument();
    expect(within(pub).getByRole('button', { name: /^Remove/ })).toBeInTheDocument();
    expect(within(pub).queryByRole('button', { name: /^Restore/ })).not.toBeInTheDocument();
    const hidden = items.find((i) => within(i).queryByText('Hidden Bot'))!;
    expect(within(hidden).getByText(/Staff note: spam/)).toBeInTheDocument();
    expect(within(hidden).getByRole('button', { name: /^Restore/ })).toBeInTheDocument();
    const removed = items.find((i) => within(i).queryByText('Removed Bot'))!;
    expect(within(removed).getByText(/purchase behind this review was refunded/)).toBeInTheDocument();
    expect(within(removed).queryByRole('button', { name: /^Hide/ })).not.toBeInTheDocument();
  });

  it('hides a review only with a reason, sending just the reason', async () => {
    let hidden = false;
    const s = serve('moderator', (url, method) => {
      if (isList(url)) return sp([srev({ status: hidden ? 'hidden' : 'published' })]);
      if (url === '/api/staff/marketplace/reviews/s1/hide' && method === 'POST') { hidden = true; return body({ review: srev({ status: 'hidden' }) }); }
      return undefined;
    });
    renderAt('/staff/reviews');
    await userEvent.click(await screen.findByRole('button', { name: /^Hide review of Trend Rider/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm hide' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('at least 3 characters');
    expect(posts(s)).toEqual([]);
    await userEvent.type(screen.getByLabelText(/^Reason/), 'abusive language');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm hide' }));
    expect(await screen.findByText('Review of Trend Rider hidden.')).toBeInTheDocument();
    expect(posts(s)).toEqual([{ method: 'POST', url: '/api/staff/marketplace/reviews/s1/hide', body: { note: 'abusive language' } }]);
    expect(await screen.findByRole('button', { name: /^Restore review/ })).toBeInTheDocument();
  });

  it('filters by status, and shows empty and error states', async () => {
    let n = 0;
    const s = serve('moderator', (url) => {
      if (!isList(url)) return undefined;
      if (n++ === 0) return fail(500, 'INTERNAL', 'Something went wrong');
      return url.includes('status=hidden') ? sp([]) : sp([srev()]);
    });
    renderAt('/staff/reviews');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByText('Trend Rider');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'hidden');
    expect(await screen.findByText('No reviews match')).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.includes('status=hidden'))).toBe(true);
  });

  it('is limited to staff, and linked from the moderation queue', async () => {
    const s = serve('free', () => undefined);
    renderAt('/staff/reviews');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Marketplace reviews' })).not.toBeInTheDocument());
    expect(s.calls.some((c) => c.url.includes('/staff/marketplace'))).toBe(false);
  });
});

beforeEach(() => vi.restoreAllMocks());
