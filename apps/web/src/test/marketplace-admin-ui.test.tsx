import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductImage } from '../lib/marketplace';
import { admin, fail, posts, renderAt, start, type Server } from './marketplace-harness';

afterEach(() => vi.unstubAllGlobals());

const A = '/api/admin/marketplace/products';
const img = (n: number): ProductImage => ({ id: `img${n}`, url: `/api/marketplace/products/product-1/images/img${n}`, altText: `Image ${n} description`, position: n - 1 });
const listing = (n: number, over: Record<string, unknown> = {}) => admin(n, { images: [img(1)], ...over } as never);
const withList = (...items: ReturnType<typeof listing>[]) => ({ adminList: items, adminById: Object.fromEntries(items.map((p) => [p.id, p])) });
const file = (name = 'shot.png', type = 'image/png', bytes = 10) => new File([new Uint8Array(bytes)], name, { type });
const rows = () => within(screen.getByRole('list', { name: 'Listings' })).getAllByRole('listitem');

// ------------------------------------------------------------------------------------------------ the listing manager
describe('managing listings', () => {
  it('is for administrators only', async () => {
    start('free');
    const member = renderAt('/admin/marketplace');
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    member.unmount();
    start('moderator');
    const mod = renderAt('/admin/marketplace');
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    mod.unmount();
    start(null);
    renderAt('/admin/marketplace');
    expect(await screen.findByRole('heading', { name: /sign in|welcome back|sign in/i })).toBeInTheDocument();
  });

  it.each(['/admin/marketplace/new', '/admin/marketplace/p1/edit'])('keeps %s away from non-administrators', async (path) => {
    const s = start('moderator', withList(listing(1)));
    renderAt(path);
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    expect(s.calls.some((c) => c.url.startsWith('/api/admin/'))).toBe(false); // the admin API is never even asked
  });

  it('lists every listing with its status, price, image count and the actions that make sense for it', async () => {
    start('admin', withList(
      listing(1, { name: 'Live Bot', status: 'published', pricing: 'paid', isFree: false, priceMinor: 250000 }),
      listing(2, { name: 'Draft Bot', status: 'draft', images: [] }),
      listing(3, { name: 'Old Bot', status: 'archived', images: [img(1), img(2)] }),
    ));
    renderAt('/admin/marketplace');
    await screen.findByText('Live Bot');
    const [live, draft, old] = rows() as [HTMLElement, HTMLElement, HTMLElement];
    expect(within(live).getByText('Published')).toBeInTheDocument();
    expect(within(live).getByText(/KES 2,500 · v1\.0\.0 · 1 image$/)).toBeInTheDocument();
    expect(within(live).queryByRole('button', { name: /^Publish/ })).not.toBeInTheDocument(); // already live
    expect(within(live).getByRole('button', { name: 'Archive Live Bot' })).toBeInTheDocument();
    expect(within(live).getByRole('link', { name: 'View Live Bot as visitors see it' })).toHaveAttribute('href', '/marketplace/product-1');
    expect(within(draft).getByText('Draft')).toBeInTheDocument();
    expect(within(draft).getByText(/0 images/)).toBeInTheDocument();
    expect(within(old).getByText('Archived')).toBeInTheDocument();
    expect(within(old).getByText(/2 images/)).toBeInTheDocument();
    expect(within(old).queryByRole('button', { name: /^Archive/ })).not.toBeInTheDocument(); // already archived
    expect(within(old).getByRole('button', { name: 'Publish Old Bot' })).toBeEnabled();
    expect(within(old).getByRole('link', { name: 'Edit Old Bot' })).toHaveAttribute('href', '/admin/marketplace/p3/edit');
  });

  it('will not offer to publish a listing without an image, and says why', async () => {
    start('admin', withList(listing(2, { name: 'Draft Bot', status: 'draft', images: [] })));
    renderAt('/admin/marketplace');
    const publish = await screen.findByRole('button', { name: 'Publish Draft Bot' });
    expect(publish).toBeDisabled();
    expect(publish).toHaveAttribute('title', 'Add at least one image before publishing');
  });

  it('publishes and archives with clear confirmation, and reloads the list', async () => {
    const s = start('admin', { ...withList(listing(1, { name: 'Ready Bot', status: 'draft' }), listing(2, { name: 'Live Bot', status: 'published' })),
      route: (url, method) => (method === 'POST' && /\/(publish|archive)$/.test(url) ? { body: { product: {} } } : undefined) });
    renderAt('/admin/marketplace');
    await userEvent.click(await screen.findByRole('button', { name: 'Publish Ready Bot' }));
    expect(await screen.findByText('Ready Bot was published.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Archive Live Bot' }));
    expect(await screen.findByText('Live Bot was archived.')).toBeInTheDocument();
    expect(posts(s).map((c) => c.url)).toEqual([`${A}/p1/publish`, `${A}/p2/archive`]);
    expect(s.calls.filter((c) => c.method === 'GET' && c.url.startsWith(`${A}?`)).length).toBeGreaterThanOrEqual(3); // initial + one reload per action
  });

  it('shows the server\'s reason when publishing is refused', async () => {
    start('admin', { ...withList(listing(1, { name: 'Odd Bot', status: 'draft' })), route: (url, m) => (m === 'POST' ? fail(400, 'BAD_REQUEST', 'This product is not ready to publish', { images: 'Add at least one image before publishing' }) : undefined) });
    renderAt('/admin/marketplace');
    await userEvent.click(await screen.findByRole('button', { name: 'Publish Odd Bot' }));
    expect(await screen.findByText('Add at least one image before publishing')).toBeInTheDocument();
  });

  it('filters by status and searches', async () => {
    const s = start('admin', withList(listing(1, { name: 'Gold Bot', status: 'draft' }), listing(2, { name: 'Trend Bot', status: 'published' })));
    renderAt('/admin/marketplace');
    await screen.findByText('Gold Bot');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'draft');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(s.calls.some((c) => c.url.includes('status=draft'))).toBe(true);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search listings' }), 'gold{Enter}');
    await waitFor(() => expect(s.calls.some((c) => c.url.includes('q=gold'))).toBe(true));
  });

  it('shows empty and error states, and loads more', async () => {
    start('admin', withList());
    const first = renderAt('/admin/marketplace');
    expect(await screen.findByText('No listings yet')).toBeInTheDocument();
    first.unmount();
    let failing = true;
    start('admin', { ...withList(listing(1)), route: (url) => (url.startsWith(`${A}?`) && failing ? fail(500, 'INTERNAL', 'Boom') : undefined) });
    renderAt('/admin/marketplace');
    expect(await screen.findByText('We couldn’t load this')).toBeInTheDocument();
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Product 1')).toBeInTheDocument();
  });

  it('has a way to start a new listing', async () => {
    start('admin', withList());
    renderAt('/admin/marketplace');
    expect(await screen.findByRole('link', { name: 'New listing' })).toHaveAttribute('href', '/admin/marketplace/new');
  });
});

// ------------------------------------------------------------------------------------------------ creating and editing
describe('the listing form', () => {
  const fillNew = async (name = 'Fresh Robot') => {
    await userEvent.type(await screen.findByLabelText('Name'), name);
    await userEvent.type(screen.getByLabelText('Summary'), 'A short summary for the new robot.');
    await userEvent.type(screen.getByLabelText('Description'), 'A longer description that explains how this robot trades.');
    await userEvent.type(screen.getByLabelText('Version'), '1.0.0');
    await userEvent.type(screen.getByLabelText('Developer or publisher'), 'Studio');
  };

  it('asks for the price only for paid products, and labels it with the marketplace currency', async () => {
    start('admin', withList());
    renderAt('/admin/marketplace/new');
    expect(await screen.findByRole('heading', { name: 'New listing' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Price/)).not.toBeInTheDocument(); // free by default
    expect(screen.getByLabelText('URL name')).toBeInTheDocument(); // chosen once, at creation
    await userEvent.selectOptions(screen.getByLabelText('Pricing'), 'paid');
    expect(await screen.findByLabelText('Price (KES)')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Pricing'), 'free');
    expect(screen.queryByLabelText(/^Price/)).not.toBeInTheDocument();
  });

  it('creates a free listing, sending no price, and goes on to add images', async () => {
    const created = listing(7, { name: 'Fresh Robot', status: 'draft', images: [] });
    const s = start('admin', { ...withList(), adminById: { p7: created }, route: (url, m) => (m === 'POST' && url === A ? { status: 201, body: { product: created } } : undefined) });
    renderAt('/admin/marketplace/new');
    await fillNew();
    await userEvent.selectOptions(screen.getByLabelText('Platform'), 'ctrader');
    await userEvent.click(screen.getByRole('button', { name: 'Create listing' }));
    expect(await screen.findByText('Listing created as a draft. Add images, then publish it.')).toBeInTheDocument();
    expect(posts(s)[0]).toMatchObject({ method: 'POST', url: A });
    expect(posts(s)[0]!.body).toMatchObject({ name: 'Fresh Robot', platform: 'ctrader', kind: 'expert_advisor', pricing: 'free', availability: 'coming_soon', version: '1.0.0', publisher: 'Studio' });
    expect(posts(s)[0]!.body).not.toHaveProperty('priceMinor');
    expect(posts(s)[0]!.body).not.toHaveProperty('slug'); // left to the server unless chosen
    expect(screen.getByRole('heading', { level: 1, name: 'Fresh Robot' })).toBeInTheDocument();
    expect(screen.getByText('No images yet.')).toBeInTheDocument();
  });

  it('converts a typed price to minor units, accepting commas and cents', async () => {
    const s = start('admin', { ...withList(), adminById: { p7: listing(7, { status: 'draft' }) }, route: (url, m) => (m === 'POST' && url === A ? { status: 201, body: { product: listing(7, { status: 'draft' }) } } : undefined) });
    renderAt('/admin/marketplace/new');
    await fillNew();
    await userEvent.selectOptions(screen.getByLabelText('Pricing'), 'paid');
    await userEvent.type(screen.getByLabelText('Price (KES)'), '4,999.50');
    await userEvent.type(screen.getByLabelText('URL name'), 'my-chosen-name');
    await userEvent.click(screen.getByRole('button', { name: 'Create listing' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0]!.body).toMatchObject({ pricing: 'paid', priceMinor: 499950, slug: 'my-chosen-name' });
  });

  it.each([['nothing', ''], ['zero', '0'], ['letters', 'abc'], ['too many decimals', '10.999'], ['negative', '-5']])('rejects a paid price of %s without calling the server', async (_l, value) => {
    const s = start('admin', withList());
    renderAt('/admin/marketplace/new');
    await fillNew();
    await userEvent.selectOptions(screen.getByLabelText('Pricing'), 'paid');
    if (value) await userEvent.type(screen.getByLabelText('Price (KES)'), value);
    await userEvent.click(screen.getByRole('button', { name: 'Create listing' }));
    expect(await screen.findByText('Enter a price greater than zero, such as 4999.00')).toBeInTheDocument();
    expect(posts(s)).toHaveLength(0);
  });

  it('shows the server\'s validation errors beside the fields', async () => {
    start('admin', { ...withList(), route: (url, m) => (m === 'POST' ? fail(400, 'BAD_REQUEST', 'Validation failed', { version: 'Use a version number such as 1.2 or 2.0.1', name: 'At least 3 characters' }) : undefined) });
    renderAt('/admin/marketplace/new');
    await fillNew('ab');
    await userEvent.click(screen.getByRole('button', { name: 'Create listing' }));
    expect(await screen.findByText('Use a version number such as 1.2 or 2.0.1')).toBeInTheDocument();
    expect(screen.getByText('At least 3 characters')).toBeInTheDocument();
    expect(screen.getByText('Validation failed')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('ab'); // nothing the admin typed is lost
  });

  it('loads an existing listing, showing the price in major units, and saves only through the edit endpoint', async () => {
    const p = listing(1, { name: 'Edit Me', pricing: 'paid', isFree: false, priceMinor: 499950, version: 'v2.1.0', publisher: 'Old Pub' });
    const s = start('admin', { ...withList(p), route: (url, m) => (m === 'PATCH' && url === `${A}/p1` ? { body: { product: p } } : undefined) });
    renderAt('/admin/marketplace/p1/edit');
    expect(await screen.findByRole('heading', { level: 1, name: 'Edit Me' })).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Edit Me');
    expect(screen.getByLabelText('Price (KES)')).toHaveValue('4999.50');
    expect(screen.queryByLabelText('URL name')).not.toBeInTheDocument(); // the URL name never changes after creation
    await userEvent.clear(screen.getByLabelText('Developer or publisher'));
    await userEvent.type(screen.getByLabelText('Developer or publisher'), 'New Publisher');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(posts(s)[0]).toMatchObject({ method: 'PATCH', url: `${A}/p1` });
    expect(posts(s)[0]!.body).toMatchObject({ publisher: 'New Publisher', pricing: 'paid', priceMinor: 499950, name: 'Edit Me' });
    expect(posts(s)[0]!.body).not.toHaveProperty('slug');
    expect(posts(s)[0]!.body).not.toHaveProperty('status');
    expect(screen.getByLabelText('Name')).toHaveValue('Edit Me'); // the form keeps what was typed
  });

  it('can switch a paid listing to free, sending no price', async () => {
    const p = listing(1, { pricing: 'paid', isFree: false, priceMinor: 1000 });
    const s = start('admin', { ...withList(p), route: (url, m) => (m === 'PATCH' ? { body: { product: p } } : undefined) });
    renderAt('/admin/marketplace/p1/edit');
    await userEvent.selectOptions(await screen.findByLabelText('Pricing'), 'free');
    expect(screen.queryByLabelText(/^Price/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0]!.body).toMatchObject({ pricing: 'free' });
    expect(posts(s)[0]!.body).not.toHaveProperty('priceMinor');
  });

  it('shows not-found for a listing that does not exist', async () => {
    start('admin', withList());
    renderAt('/admin/marketplace/nope/edit');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});

// ------------------------------------------------------------------------------------------------ publication from the editor
describe('publication', () => {
  it('cannot publish without an image, and says why', async () => {
    start('admin', withList(listing(1, { status: 'draft', images: [] })));
    renderAt('/admin/marketplace/p1/edit');
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeDisabled();
    expect(screen.getByText('Add at least one image before publishing.')).toBeInTheDocument();
  });

  it('publishes and archives, updating the status shown', async () => {
    const live = listing(1, { status: 'published' });
    const s = start('admin', { ...withList(listing(1, { status: 'draft' })), route: (url, m) => {
      if (m === 'POST' && url.endsWith('/publish')) return { body: { product: live } };
      if (m === 'POST' && url.endsWith('/archive')) return { body: { product: listing(1, { status: 'archived' }) } };
    } });
    renderAt('/admin/marketplace/p1/edit');
    const panel = within((await screen.findByRole('heading', { name: 'Publication' })).closest('section, div')!.parentElement as HTMLElement);
    expect(panel.getByText('Draft')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Published. It is now visible in the marketplace.')).toBeInTheDocument();
    expect(panel.getByText('Published')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View in marketplace' })).toHaveAttribute('href', '/marketplace/product-1');
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Archived. It is no longer visible in the marketplace.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish again' })).toBeEnabled();
    expect(posts(s).map((c) => c.url)).toEqual([`${A}/p1/publish`, `${A}/p1/archive`]);
  });
});

// ------------------------------------------------------------------------------------------------ images
describe('the image manager', () => {
  const setup = (p: ReturnType<typeof listing>, route?: Server['route']) => start('admin', { ...withList(p), ...(route ? { route } : {}) });
  const picker = () => screen.getByLabelText('Add images') as HTMLInputElement;
  const ui = () => userEvent.setup({ applyAccept: false }); // so that unsupported files reach OUR check instead of being dropped by the browser dialog filter

  it('lists images with the cover marked, and a description field for each', async () => {
    setup(listing(1, { images: [img(1), img(2)] }));
    renderAt('/admin/marketplace/p1/edit');
    expect(await screen.findByText('Images (2 of 8)')).toBeInTheDocument();
    const [first, second] = within(screen.getByRole('list', { name: 'Images' })).getAllByRole('listitem') as [HTMLElement, HTMLElement];
    expect(within(first).getByText('Cover')).toBeInTheDocument();
    expect(within(second).queryByText('Cover')).not.toBeInTheDocument();
    expect(within(first).getByLabelText('Description for screen readers')).toHaveValue('Image 1 description');
    expect(within(first).queryByRole('button', { name: /Make image 1 the cover/ })).not.toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Make image 2 the cover' })).toBeInTheDocument();
    expect(picker()).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
  });

  it('uploads chosen images as form data and shows the result', async () => {
    const after = listing(1, { images: [img(1), img(2), img(3)] });
    const s = setup(listing(1, { images: [img(1)] }), (url, m) => (m === 'POST' && url === `${A}/p1/images` ? { status: 201, body: { product: after } } : undefined));
    renderAt('/admin/marketplace/p1/edit');
    await screen.findByText('Images (1 of 8)');
    await ui().upload(picker(), [file('one.png'), file('two.jpg', 'image/jpeg')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 2 images' }));
    expect(await screen.findByText('Images (3 of 8)')).toBeInTheDocument();
    expect(posts(s)[0]).toMatchObject({ method: 'POST', url: `${A}/p1/images`, files: ['one.png', 'two.jpg'] });
    expect(screen.queryByRole('button', { name: /^Upload/ })).not.toBeInTheDocument(); // the chooser is reset
  });

  it.each([
    ['a GIF', [file('anim.gif', 'image/gif')], /“anim\.gif” is not a PNG, JPEG or WebP image\./],
    ['an SVG', [file('logo.svg', 'image/svg+xml')], /“logo\.svg” is not a PNG, JPEG or WebP image\./],
    ['a PDF', [file('doc.pdf', 'application/pdf')], /“doc\.pdf” is not a PNG, JPEG or WebP image\./],
    ['a file over 5 MB', [file('huge.png', 'image/png', 6 * 1024 * 1024)], /“huge\.png” is larger than 5 MB\./],
    ['more than 5 files at once', Array.from({ length: 6 }, (_, i) => file(`f${i}.png`)), /at most 5 images at a time/],
  ])('refuses %s before anything is sent', async (_l, files, message) => {
    const s = setup(listing(1, { images: [img(1)] }));
    renderAt('/admin/marketplace/p1/edit');
    await screen.findByText('Images (1 of 8)');
    await ui().upload(picker(), files);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Upload/ })).not.toBeInTheDocument();
    expect(posts(s)).toHaveLength(0);
  });

  it('counts how many more images fit, and refuses a selection that would go over 8', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => img(i + 1));
    const s = setup(listing(1, { images: seven }));
    renderAt('/admin/marketplace/p1/edit');
    await screen.findByText('Images (7 of 8)');
    await ui().upload(picker(), [file('a.png'), file('b.png')]);
    expect(await screen.findByText('You can add 1 more image.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Upload/ })).not.toBeInTheDocument();
    expect(posts(s)).toHaveLength(0);
  });

  it('hides the file chooser once a listing has 8 images', async () => {
    setup(listing(1, { images: Array.from({ length: 8 }, (_, i) => img(i + 1)) }));
    renderAt('/admin/marketplace/p1/edit');
    expect(await screen.findByText('Images (8 of 8)')).toBeInTheDocument();
    expect(screen.queryByLabelText('Add images')).not.toBeInTheDocument();
  });

  it('shows the server\'s reason when an upload is refused', async () => {
    setup(listing(1, { images: [img(1)] }), (url, m) => (m === 'POST' && url.endsWith('/images') ? fail(400, 'BAD_REQUEST', 'Only PNG, JPEG or WebP images are allowed') : undefined));
    renderAt('/admin/marketplace/p1/edit');
    await screen.findByText('Images (1 of 8)');
    await ui().upload(picker(), [file('fake.png')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 1 image' }));
    expect(await screen.findByText('Only PNG, JPEG or WebP images are allowed')).toBeInTheDocument();
  });

  it('removes an image only after confirmation', async () => {
    const two = listing(1, { images: [img(1), img(2)] }); const one = listing(1, { images: [img(2)] });
    let removed = false;
    const s = start('admin', { ...withList(two), route: (url, m) => {
      if (m === 'DELETE') { removed = true; return { status: 204, body: undefined }; }
      if (m === 'GET' && url === `${A}/p1` && removed) return { body: { product: one } };
    } });
    renderAt('/admin/marketplace/p1/edit');
    await screen.findByText('Images (2 of 8)');
    await userEvent.click(screen.getByRole('button', { name: 'Remove image 1' }));
    expect(screen.getByText('Remove this image?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(posts(s)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Remove image 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByText('Images (1 of 8)')).toBeInTheDocument();
    expect(posts(s)[0]).toMatchObject({ method: 'DELETE', url: `${A}/p1/images/img1` });
  });

  it('shows the server\'s refusal to remove the last image of a published listing', async () => {
    setup(listing(1, { status: 'published', images: [img(1)] }), (url, m) => (m === 'DELETE' ? fail(409, 'PRODUCT_NEEDS_IMAGE', 'A published product needs at least one image. Upload another first, or archive the product.') : undefined));
    renderAt('/admin/marketplace/p1/edit');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove image 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByText(/A published product needs at least one image/)).toBeInTheDocument();
    expect(screen.getByText('Images (1 of 8)')).toBeInTheDocument();
  });

  it('saves a description for screen readers, and makes another image the cover', async () => {
    const s = setup(listing(1, { images: [img(1), img(2)] }), (url, m) => (m === 'PATCH' ? { body: { product: {} } } : undefined));
    renderAt('/admin/marketplace/p1/edit');
    await screen.findByText('Images (2 of 8)');
    const second = within(within(screen.getByRole('list', { name: 'Images' })).getAllByRole('listitem')[1]!);
    await userEvent.clear(second.getByLabelText('Description for screen readers'));
    await userEvent.type(second.getByLabelText('Description for screen readers'), 'Equity curve chart');
    await userEvent.click(second.getByRole('button', { name: 'Save description for image 2' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0]).toMatchObject({ method: 'PATCH', url: `${A}/p1/images/img2`, body: { altText: 'Equity curve chart' } });
    await userEvent.click(second.getByRole('button', { name: 'Make image 2 the cover' }));
    await waitFor(() => expect(posts(s)).toHaveLength(2));
    expect(posts(s)[1]).toMatchObject({ method: 'PATCH', url: `${A}/p1/images/img2`, body: { makeCover: true } });
  });
});

// ------------------------------------------------------------------------------------------------ responsive layout and motion
// jsdom does not lay anything out, so the responsive behaviour is checked where it lives: the stylesheet.
describe('marketplace layout and motion', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8');
  const block = css.slice(css.indexOf('/* Marketplace */'));
  const body = (open: string) => {
    const start = css.indexOf(open);
    if (start < 0) return '';
    let depth = 0; let i = css.indexOf('{', start);
    const from = i;
    for (; i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) break; }
    return css.slice(from, i);
  };
  const rule = (selector: string) => block.match(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[2] ?? '';

  it('flows the product grid to any width without a fixed column count or sideways scrolling', () => {
    expect(rule('.product-grid')).toMatch(/repeat\(auto-fill,\s*minmax\(min\(100%,\s*260px\),\s*1fr\)\)/);
    expect(rule('.market-filters')).toMatch(/auto-fit,\s*minmax\(min\(100%/);
    expect(rule('.facts')).toMatch(/auto-fit,\s*minmax\(min\(100%/);
  });

  it('keeps images the right shape and inside their frames', () => {
    for (const sel of ['.product-cover', '.gallery-main']) expect(rule(sel)).toMatch(/aspect-ratio:\s*16\s*\/\s*9/);
    expect(rule('.product-cover img')).toMatch(/object-fit:\s*cover/);
    expect(rule('.product-cover img')).toMatch(/width:\s*100%/);
    expect(rule('.gallery-main img')).toMatch(/object-fit:\s*contain/);
  });

  it('puts the product page in one column below 900px, and the header menu collapses no later than that', () => {
    expect(block).toMatch(/@media \(max-width: 899px\) \{\s*\.product-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/);
    expect(rule('.product-layout')).toMatch(/minmax\(0,\s*3fr\)\s*minmax\(0,\s*2fr\)/);
    expect(body('@media (max-width: 1099px) {\n  .menu-toggle')).toBeTruthy(); // the header collapses earlier (1100px: Markets made the signed-in menu wider), so it never overflows
  });

  it('gives phones 44px touch targets and stacks the admin rows', () => {
    const phone = body('@media (max-width: 640px) {\n  .market-search');
    expect(phone).toMatch(/\.market-search \.btn \{ min-height: 44px; \}/);
    expect(phone).toMatch(/\.admin-market-actions \.btn[^}]*min-height:\s*44px/);
    expect(phone).toMatch(/\.admin-market-row, \.image-row \{ flex-direction: column/);
  });

  it('scrolls the thumbnail strip inside itself and wraps long names and text', () => {
    expect(rule('.gallery-thumbs')).toMatch(/overflow-x:\s*auto/);
    for (const sel of ['.product-name', '.product-summary', '.facts dd']) expect(rule(sel)).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.gallery')).toMatch(/min-width:\s*0/);
  });

  it('uses only existing design tokens for colour, and adds no animation or transition', () => {
    expect(block.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(block).not.toMatch(/animation|transition|@keyframes/);
  });
});

