import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { card, cards, detail, fail, lastQuery, paid, renderAt, start } from './marketplace-harness';

afterEach(() => vi.unstubAllGlobals());

// ------------------------------------------------------------------------------------------------ browsing
describe('browsing the marketplace', () => {
  it('lets visitors browse without signing in, with each listing\'s key facts', async () => {
    const s = start(null, { catalogue: [paid(1, 499900, { name: 'Gold Scalper Pro', platform: 'mt5', kind: 'trading_bot', publisher: 'AlphaQuant', version: 'v1.2.0', availability: 'coming_soon' }), card(2, { name: 'Free Trend Bot' })] });
    renderAt('/marketplace');
    expect(await screen.findByRole('heading', { name: 'Marketplace' })).toBeInTheDocument();
    const [gold, free] = await waitFor(() => cards());
    expect(within(gold!).getByRole('link', { name: 'Gold Scalper Pro' })).toHaveAttribute('href', '/marketplace/product-1');
    expect(within(gold!).getByText('MetaTrader 5')).toBeInTheDocument();
    expect(within(gold!).getByText('Trading bot')).toBeInTheDocument();
    expect(within(gold!).getByText('KES 4,999')).toBeInTheDocument();
    expect(within(gold!).getByText(/AlphaQuant · v1\.2\.0/)).toBeInTheDocument(); // "v" is not doubled
    expect(within(gold!).getByText('Coming soon')).toBeInTheDocument();
    expect(within(free!).getByText('Free')).toBeInTheDocument();
    expect(gold!.querySelector('img')).toHaveAttribute('src', '/api/marketplace/products/product-1/images/i1');
    expect(screen.getByRole('status')).toHaveTextContent('Showing 2 of 2 products');
    expect(s.calls.some((c) => c.url.includes('/admin/'))).toBe(false); // nothing administrative is requested
  });

  it('shows a placeholder when a listing has no cover', async () => {
    start(null, { catalogue: [card(1, { cover: null })] });
    renderAt('/marketplace');
    expect(await screen.findByText('No preview')).toBeInTheDocument();
  });

  it('shows loading, then an empty catalogue message, and a retryable error', async () => {
    start(null);
    const first = renderAt('/marketplace');
    expect(await screen.findByText('No products yet')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No products found');
    first.unmount();
    let failing = true;
    start(null, { catalogue: [card(1)], route: (url) => (url.startsWith('/api/marketplace/products?') && failing ? fail(500, 'INTERNAL', 'Boom') : undefined) });
    renderAt('/marketplace');
    expect(await screen.findByText('We couldn’t load this')).toBeInTheDocument();
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Product 1')).toBeInTheDocument();
  });

  it('searches, putting the words in the address bar and the request', async () => {
    const s = start(null, { catalogue: [card(1, { name: 'Gold Scalper' }), card(2, { name: 'Trend Rider' })] });
    renderAt('/marketplace');
    await screen.findByText('Gold Scalper');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the marketplace' }), 'gold{Enter}');
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(lastQuery(s).get('q')).toBe('gold');
    expect(within(cards()[0]!).getByText('Gold Scalper')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Showing 1 of 1 product');
  });

  it('explains a search with no results and offers to clear it', async () => {
    start(null, { catalogue: [card(1)] });
    renderAt('/marketplace?q=zzz');
    expect(await screen.findByText('No products match your search')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(await screen.findByText('Product 1')).toBeInTheDocument();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  });

  it('filters by platform, type, category, price and availability, and combines them', async () => {
    const s = start(null, { catalogue: [
      card(1, { name: 'A', platform: 'mt4' }), paid(2, 1000, { name: 'B', platform: 'mt5', kind: 'trading_bot', category: 'grid', availability: 'coming_soon' }), paid(3, 2000, { name: 'C', platform: 'mt5' }),
    ] });
    renderAt('/marketplace');
    await screen.findByText('A');
    await userEvent.selectOptions(screen.getByLabelText('Platform'), 'mt5');
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(lastQuery(s).get('platform')).toBe('mt5');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'trading_bot');
    await waitFor(() => expect(cards()).toHaveLength(1));
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'grid');
    await userEvent.selectOptions(screen.getByLabelText('Price'), 'paid');
    await userEvent.selectOptions(screen.getByLabelText('Availability'), 'coming_soon');
    await waitFor(() => expect(Object.fromEntries(lastQuery(s))).toMatchObject({ platform: 'mt5', kind: 'trading_bot', category: 'grid', pricing: 'paid', availability: 'coming_soon' }));
    expect(within(cards()[0]!).getByText('B')).toBeInTheDocument();
  });

  it('sorts by price and name', async () => {
    const s = start(null, { catalogue: [paid(1, 3000, { name: 'Mid' }), paid(2, 1000, { name: 'Cheap' }), paid(3, 9000, { name: 'Dear' })] });
    renderAt('/marketplace');
    await screen.findByText('Mid');
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'price_asc');
    await waitFor(() => expect(within(cards()[0]!).getByText('Cheap')).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'price_desc');
    await waitFor(() => expect(within(cards()[0]!).getByText('Dear')).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText('Sort by'), 'name');
    await waitFor(() => expect(within(cards()[0]!).getByText('Cheap')).toBeInTheDocument());
    expect(lastQuery(s).get('sort')).toBe('name');
  });

  it('starts from the filters in the address, and clears them all at once', async () => {
    const s = start(null, { catalogue: [card(1, { platform: 'mt5' }), card(2, { platform: 'mt4' })] });
    renderAt('/marketplace?platform=mt5&pricing=free&q=product&sort=name');
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect((screen.getByLabelText('Platform') as HTMLSelectElement).value).toBe('mt5');
    expect((screen.getByLabelText('Price') as HTMLSelectElement).value).toBe('free');
    expect((screen.getByLabelText('Sort by') as HTMLSelectElement).value).toBe('name');
    expect(Object.fromEntries(lastQuery(s))).toMatchObject({ platform: 'mt5', pricing: 'free', q: 'product', sort: 'name' });
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument();
  });

  it('loads more products a page at a time, and recovers from a failed page', async () => {
    let failing = false;
    const s = start(null, { catalogue: Array.from({ length: 25 }, (_, i) => card(i + 1)), route: (url) => (url.includes('offset=12') && failing ? fail(500, 'INTERNAL', 'Could not load more') : undefined) });
    renderAt('/marketplace');
    await screen.findByText('Product 1');
    expect(cards()).toHaveLength(12);
    expect(screen.getByRole('status')).toHaveTextContent('Showing 12 of 25 products');
    failing = true;
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Could not load more')).toBeInTheDocument();
    expect(cards()).toHaveLength(12);
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(cards()).toHaveLength(24));
    expect(s.calls.some((c) => c.url.includes('offset=24'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(cards()).toHaveLength(25));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    const names = cards().map((c) => within(c).getByRole('heading').textContent);
    expect(new Set(names).size).toBe(25);
  });

  it('never shows results of an older search as if they were current', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    start(null, { catalogue: [card(1, { name: 'Gold One' }), card(2, { name: 'Trend Two' })] });
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { if (String(url).includes('q=trend')) await gate; return real(url, init); }));
    renderAt('/marketplace');
    await screen.findByText('Gold One');
    await userEvent.type(screen.getByRole('searchbox'), 'trend{Enter}');
    expect(await screen.findByText('Loading products')).toBeInTheDocument(); // not the old list under the new search
    expect(screen.queryByText('Gold One')).not.toBeInTheDocument();
    release();
    expect(await screen.findByText('Trend Two')).toBeInTheDocument();
  });
});

// ------------------------------------------------------------------------------------------------ product page
describe('a product page', () => {
  it('shows everything about a listing, with price and availability, and no way to buy yet', async () => {
    start(null, { details: { 'product-1': detail(1, { name: 'Gold Scalper Pro', publisher: 'AlphaQuant', version: 'v1.2.0', pricing: 'paid', isFree: false, priceMinor: 499900, availability: 'coming_soon', platform: 'ctrader', kind: 'trading_bot', category: 'grid' }) } });
    renderAt('/marketplace/product-1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Gold Scalper Pro' })).toBeInTheDocument();
    expect(screen.getByText(/by AlphaQuant · version 1\.2\.0/)).toBeInTheDocument();
    expect(screen.getByLabelText('Price: KES 4,999')).toBeInTheDocument();
    const avail = screen.getByText('Coming soon.', { selector: 'strong' }).closest('p')!;
    expect(avail).toHaveTextContent('Announced by the publisher, but not ready yet.');
    expect(screen.getByRole('note')).toHaveTextContent('This product is not available to get right now.');
    expect(screen.getByText('First paragraph of product 1.')).toBeInTheDocument();
    expect(screen.getByText('Second paragraph of product 1.')).toBeInTheDocument();
    const facts = within(screen.getByRole('heading', { name: 'Details' }).closest('section, div')!.parentElement as HTMLElement);
    for (const text of ['cTrader', 'Trading bot', 'Grid', 'AlphaQuant']) expect(facts.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /buy|purchase|download|checkout|add to cart/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /buy|purchase|download|checkout/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /edit this listing/i })).not.toBeInTheDocument(); // visitors see no admin controls
  });

  it('shows a free product as Free, and each availability state in plain words', async () => {
    start(null, { details: { 'product-1': detail(1), 'product-2': detail(2, { availability: 'unavailable' }) } });
    const first = renderAt('/marketplace/product-1');
    expect(await screen.findByLabelText('Price: Free')).toBeInTheDocument();
    expect(screen.getByText('Available.', { selector: 'strong' }).closest('p')).toHaveTextContent('The publisher lists this product as ready.');
    first.unmount();
    renderAt('/marketplace/product-2');
    expect((await screen.findByText('Unavailable.', { selector: 'strong' })).closest('p')).toHaveTextContent('Temporarily withdrawn by the publisher.');
  });

  it('lets people flip through screenshots with accessible thumbnails', async () => {
    const images = [1, 2, 3].map((n) => ({ id: `i${n}`, url: `/img/${n}.png`, altText: `Screenshot number ${n}`, position: n - 1 }));
    start(null, { details: { 'product-1': detail(1, { images }) } });
    renderAt('/marketplace/product-1');
    const main = (await screen.findByAltText('Screenshot number 1')) as HTMLImageElement;
    expect(main.src).toContain('/img/1.png');
    const thumbs = within(screen.getByRole('group', { name: 'Screenshots' })).getAllByRole('button');
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]).toHaveAttribute('aria-pressed', 'true');
    expect(thumbs[1]).toHaveAccessibleName('Show screenshot 2 of 3: Screenshot number 2');
    await userEvent.click(thumbs[2]!);
    expect(await screen.findByAltText('Screenshot number 3')).toBeInTheDocument();
    expect(thumbs[2]).toHaveAttribute('aria-pressed', 'true');
    expect(thumbs[0]).toHaveAttribute('aria-pressed', 'false');
  });

  it('has no thumbnail strip for a single image, and says so when there are none', async () => {
    start(null, { details: { 'product-1': detail(1), 'product-2': detail(2, { images: [] }) } });
    const first = renderAt('/marketplace/product-1');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('group', { name: 'Screenshots' })).not.toBeInTheDocument();
    first.unmount();
    renderAt('/marketplace/product-2');
    expect(await screen.findByRole('img', { name: 'No preview images yet' })).toBeInTheDocument();
  });

  it('shows not-found for an unknown or hidden listing, and a retryable error otherwise', async () => {
    start(null);
    const first = renderAt('/marketplace/nothing-here');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    first.unmount();
    let failing = true;
    start(null, { details: { 'product-1': detail(1) }, route: (url) => (url === '/api/marketplace/products/product-1' && failing ? fail(500, 'INTERNAL', 'Boom') : undefined) });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText('We couldn’t load this')).toBeInTheDocument();
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Product 1' })).toBeInTheDocument();
  });

  it('renders descriptions as plain text, never as markup', async () => {
    const evil = '<img src=x onerror=alert(1)> and <script>alert(2)</script>';
    start(null, { details: { 'product-1': detail(1, { description: evil, name: '<b>Bold</b> Name', summary: '<i>sum</i>' }) } });
    const { container } = renderAt('/marketplace/product-1');
    expect(await screen.findByText(evil)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('<b>Bold</b> Name');
    expect(container.querySelector('script, b, i')).toBeNull();
    expect(container.querySelectorAll('img:not(.brand-img)').length).toBe(1); // only the gallery image (the logo is the site's own)
  });

  it('shows administrators a preview banner and an edit link for a draft, and nobody else', async () => {
    start('admin', { details: { 'product-1': detail(1, { status: 'draft' }) } });
    renderAt('/marketplace/product-1');
    expect(await screen.findByText(/Draft preview\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit this listing' })).toHaveAttribute('href', '/admin/marketplace/p1/edit');
  });
});

// ------------------------------------------------------------------------------------------------ navigation
describe('navigation', () => {
  it('links to the marketplace from the header for visitors and members, and to listing management for administrators only', async () => {
    start(null);
    const visitor = renderAt('/');
    expect(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: 'Marketplace' })).toHaveAttribute('href', '/marketplace');
    visitor.unmount();
    start('free', { catalogue: [] });
    const member = renderAt('/dashboard');
    expect(await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: 'Marketplace' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Dashboard' })).getByRole('link', { name: 'Marketplace' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Marketplace listings' })).not.toBeInTheDocument();
    member.unmount();
    start('admin');
    renderAt('/dashboard');
    expect(await screen.findByRole('link', { name: 'Marketplace listings' })).toHaveAttribute('href', '/admin/marketplace');
  });
});
