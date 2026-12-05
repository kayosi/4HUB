import { beforeAll, describe, expect, it } from 'vitest';
import { countRows, get, row, send, setup, type Ctx } from './helpers.js';
import { createProduct } from './marketplace-helpers.js';
import { sanitizeFileName } from '../src/marketplace/fileRules.js';
import { EX4, EX4_B, forSale, uploadFiles, zip } from './marketplace-purchase-helpers.js';

let ctx: Ctx & { storedFiles: () => string[] };
let productId: string;
beforeAll(async () => {
  ctx = (await setup({ MARKETPLACE_FILE_MAX_MB: '0.01' })) as typeof ctx; // 10 KB, so "too big" is easy to test
  productId = (await createProduct(ctx)).id;
});

const stored = () => ctx.storedFiles().length;
const fileRows = () => countRows(ctx, 'marketplace_product_files', 'product_id = $1', [productId]);

describe('who may manage product files', () => {
  it('only administrators', async () => {
    expect((await uploadFiles(ctx, productId, [{ name: 'a.ex4', data: EX4 }], null)).statusCode).toBe(401);
    for (const role of ['free', 'premium', 'moderator'] as const) expect((await uploadFiles(ctx, productId, [{ name: 'a.ex4', data: EX4 }], ctx.cookies[role])).statusCode, role).toBe(403);
    expect((await get(ctx, `/api/admin/marketplace/products/${productId}/files`, ctx.cookies.free)).statusCode).toBe(403);
    expect(await fileRows()).toBe(0);
    expect(stored()).toBe(0);
  });
});

describe('invalid uploads are refused and leave nothing behind', () => {
  const bad: [string, string, Buffer][] = [
    ['a Windows program', 'setup.exe', Buffer.from('MZ\x90\x00 pretend program')],
    ['a DLL', 'lib.dll', EX4],
    ['a batch script', 'run.bat', Buffer.from('@echo off')],
    ['an HTML page', 'page.html', Buffer.from('<html></html>')],
    ['an SVG image', 'logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a JavaScript file', 'a.js', Buffer.from('alert(1)')],
    ['a file with no extension', 'README', Buffer.from('hello')],
    ['a double extension that ends in a program type', 'ea.ex4.exe', EX4],
    ['an .ex4 that is really a Windows program', 'ea.ex4', Buffer.from('MZ\x90\x00 pretend program')],
    ['an .ex4 that is really a Linux program', 'ea.ex4', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0])],
    ['an .ex5 that is really a shell script', 'ea.ex5', Buffer.from('#!/bin/sh\nrm -rf /')],
    ['a text file that is really a web page', 'notes.txt', Buffer.from('  <script>alert(1)</script>')],
    ['a text file with binary content', 'notes.txt', Buffer.from([0x41, 0x00, 0x42, 0x00, 0x00, 0x00])],
    ['a .mq4 that is a script', 'ea.mq4', Buffer.from('#!/usr/bin/env python\nprint(1)')],
    ['a PDF that is not a PDF', 'manual.pdf', Buffer.from('not a pdf')],
    ['a ZIP that is not a ZIP', 'pack.zip', Buffer.from('not a zip at all, just text')],
    ['a ZIP containing a program', 'pack.zip', zip([{ name: 'EA/readme.txt' }, { name: 'installer.exe' }])],
    ['a ZIP containing a script', 'pack.zip', zip([{ name: 'run.ps1' }])],
    ['a ZIP containing a web page', 'pack.zip', zip([{ name: 'docs/index.html' }])],
    ['a ZIP with a path that escapes its folder', 'pack.zip', zip([{ name: '../../etc/cron.d/job' }])],
    ['a ZIP with an absolute path', 'pack.zip', zip([{ name: '/etc/passwd' }])],
    ['an empty file', 'empty.ex4', Buffer.alloc(0)],
  ];
  it.each(bad)('%s', async (_label, name, data) => {
    const res = await uploadFiles(ctx, productId, [{ name, data }]);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBeTruthy();
    expect(await fileRows()).toBe(0);
    expect(stored()).toBe(0);
  });

  it('a file over the size limit', async () => {
    const res = await uploadFiles(ctx, productId, [{ name: 'big.ex4', data: Buffer.concat([Buffer.from([0x40]), Buffer.alloc(20_000, 1)]) }]);
    expect(res.statusCode).toBe(413);
    expect(await fileRows()).toBe(0);
    expect(stored()).toBe(0);
  });

  it('is all-or-nothing: one bad file in a batch stores none of them', async () => {
    const res = await uploadFiles(ctx, productId, [{ name: 'good.ex4', data: EX4 }, { name: 'bad.exe', data: EX4_B }]);
    expect(res.statusCode).toBe(400);
    expect(await fileRows()).toBe(0);
    expect(stored()).toBe(0);
  });
});

describe('valid uploads', () => {
  it('accepts MetaTrader, cTrader, document and archive files and keeps them in private storage under random keys', async () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('//+ expert source', 'utf16le')]); // how MetaEditor saves files
    const res = await uploadFiles(ctx, productId, [
      { name: 'Expert.ex4', data: EX4 }, { name: 'Expert.mq5', data: utf16 }, { name: 'Bot.algo', data: EX4_B },
      { name: 'Guide.pdf', data: Buffer.from('%PDF-1.7\n%…') }, { name: 'Pack.zip', data: zip([{ name: 'Presets/a.set' }, { name: 'MQL4/Libraries/helper.dll' }]) },
    ]);
    expect(res.statusCode).toBe(201);
    const { files, limits } = res.json();
    expect(files.map((f: { name: string }) => f.name).sort()).toEqual(['Bot.algo', 'Expert.ex4', 'Expert.mq5', 'Guide.pdf', 'Pack.zip']);
    expect(files.find((f: { name: string }) => f.name === 'Expert.ex4')).toMatchObject({ extension: 'ex4', sizeBytes: EX4.length, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(limits.maxFiles).toBe(5);
    // Stored by random key only: no extension, no original name.
    expect(ctx.storedFiles()).toHaveLength(5);
    expect(ctx.storedFiles().every((f) => /^[a-f0-9]{48}$/.test(f))).toBe(true);
    // The sixth file is refused.
    expect((await uploadFiles(ctx, productId, [{ name: 'Sixth.ex4', data: EX4 }])).statusCode).toBe(400);
    expect(await fileRows()).toBe(5);
  });

  it('turns a hostile file name into a safe one', async () => {
    const p = (await createProduct(ctx)).id;
    const res = await uploadFiles(ctx, p, [{ name: '../../..\\Windows/My Robot; X-Evil 1?.ex4', data: EX4 }]);
    expect(res.statusCode).toBe(201);
    const name = res.json().files[0].name as string;
    expect(name).toMatch(/^[A-Za-z0-9._ ()+-]+$/);
    expect(name.endsWith('.ex4')).toBe(true);
    expect(name).not.toMatch(/[\\/";]/);
    // Names that cannot be sent in a multipart header by a normal client are still neutralised.
    for (const raw of ['a"b\r\nSet-Cookie: x=1.ex4', '..\\..\\evil.ex4', '.htaccess.ex4', 'x'.repeat(300) + '.ex4']) {
      const clean = sanitizeFileName(raw);
      expect(clean, raw).toMatch(/^[A-Za-z0-9._ ()+-]+$/);
      expect(clean.length).toBeLessThanOrEqual(80);
      expect(clean.startsWith('.')).toBe(false);
    }
  });

  it('removing a file deletes the row and the stored bytes, and only through its own product', async () => {
    const other = await createProduct(ctx);
    const [first] = (await get(ctx, `/api/admin/marketplace/products/${productId}/files`, ctx.cookies.admin)).json().files as { id: string }[];
    const before = stored();
    expect((await send(ctx, 'DELETE', `/api/admin/marketplace/products/${other.id}/files/${first!.id}`, ctx.cookies.admin)).statusCode).toBe(404); // wrong product
    expect(stored()).toBe(before);
    expect((await send(ctx, 'DELETE', `/api/admin/marketplace/products/${productId}/files/${first!.id}`, ctx.cookies.admin)).statusCode).toBe(204);
    expect(stored()).toBe(before - 1);
    const log = await row<{ action: string }>(ctx, "select action from audit_log where entity_id = $1 and action like 'marketplace.product.file%'", [productId]);
    expect(log.map((l) => l.action).sort()).toEqual(['marketplace.product.file_removed', 'marketplace.product.files_added']);
  });
});

describe('a product without a file cannot be sold', () => {
  it('is not purchasable until a file is attached', async () => {
    const c = await setup();
    const p = await createProduct(c, { pricing: 'paid', priceMinor: 100000, availability: 'available' });
    expect(p.status).toBe('draft');
    const sale = await forSale(c);
    expect((await get(c, `/api/marketplace/products/${sale.slug}`)).json().product.purchasable).toBe(true);
  });
});
