import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import {
  AVAILABILITIES, CATEGORIES, fromMinor, IMAGE_TYPES, KINDS, labelOf, MAX_FILES_PER_UPLOAD, MAX_IMAGE_MB, MAX_IMAGES, PLATFORMS, PRICINGS, STATUSES,
  toMinor, type AdminProduct, type Pricing, type ProductPage,
} from '../lib/marketplace';
import { Alert, Badge, Button, Card, Field, Spinner } from '../components/ui';
import { ErrorState, NotFoundState } from '../components/ui/states';
import { adminDownloadUrl, downloadFile, FILE_EXTENSIONS, formatBytes, type AdminFile } from '../lib/purchases';
import { AdminVersions } from '../components/marketplace/AdminVersions';

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

function Select({ label, name, value, onChange, defaultValue, options, error }: {
  label: string; name: string; options: { id: string; label: string }[]; error?: string | undefined;
  value?: string; defaultValue?: string; onChange?: (v: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <select id={`f-${name}`} name={name} className="input" {...(value !== undefined ? { value, onChange: (e) => onChange?.(e.target.value) } : { defaultValue })}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  );
}

/** Create and edit form. Prices are typed in major units (4999.50); the server stores integer minor units. */
function ListingForm({ initial, currency, onSaved }: { initial?: AdminProduct; currency: string | null; onSaved: (p: AdminProduct, created: boolean) => void }) {
  const [pricing, setPricing] = useState<Pricing>(initial?.pricing ?? 'free');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const text = (k: string) => String(fd.get(k) ?? '');
    const body: Record<string, unknown> = {
      name: text('name'), summary: text('summary'), description: text('description'), platform: text('platform'), kind: text('kind'),
      category: text('category'), version: text('version'), publisher: text('publisher'), pricing, availability: text('availability'),
    };
    if (pricing === 'paid') {
      const minor = toMinor(text('price'));
      if (minor === null || minor <= 0) { setFields({ price: 'Enter a price greater than zero, such as 4999.00' }); setError('Please fix the highlighted field.'); return; }
      body.priceMinor = minor;
    }
    if (!initial && text('slug').trim()) body.slug = text('slug').trim();
    setBusy(true); setError(''); setFields({}); setSaved(false);
    try {
      const r = await api<{ product: AdminProduct }>(initial ? `/admin/marketplace/products/${initial.id}` : '/admin/marketplace/products', { method: initial ? 'PATCH' : 'POST', body });
      setSaved(true);
      onSaved(r.product, !initial);
    } catch (err) {
      setError(errMsg(err));
      if (err instanceof ApiError && err.details) setFields({ ...err.details, ...(err.details.priceMinor ? { price: err.details.priceMinor } : {}) });
    } finally { setBusy(false); }
  };

  return (
    <form className="stack" onSubmit={submit} noValidate aria-label={initial ? 'Edit listing' : 'New listing'}>
      {error && <Alert>{error}</Alert>}
      {saved && !error && <Alert kind="success">Saved.</Alert>}
      <Card title="Listing details">
        <div className="stack">
          <Field label="Name" name="name" defaultValue={initial?.name} maxLength={100} required error={fields.name} />
          {!initial && <Field label="URL name" name="slug" maxLength={60} hint="Optional. Lowercase letters, numbers and hyphens. Cannot be changed later." error={fields.slug} />}
          <Field label="Summary" name="summary" defaultValue={initial?.summary} maxLength={200} required hint="One or two sentences shown on listing cards and in search." error={fields.summary} />
          <div className="field">
            <label htmlFor="f-description">Description</label>
            <textarea id="f-description" name="description" className="input" rows={8} maxLength={5000} defaultValue={initial?.description} aria-invalid={fields.description ? true : undefined} />
            <span className="field-hint">Separate paragraphs with a blank line.</span>
            {fields.description && <span className="field-error" role="alert">{fields.description}</span>}
          </div>
          <div className="form-grid">
            <Select label="Platform" name="platform" defaultValue={initial?.platform ?? 'mt4'} options={PLATFORMS} error={fields.platform} />
            <Select label="Type" name="kind" defaultValue={initial?.kind ?? 'expert_advisor'} options={KINDS} error={fields.kind} />
            <Select label="Category" name="category" defaultValue={initial?.category ?? 'scalping'} options={CATEGORIES} error={fields.category} />
          </div>
          <div className="form-grid">
            <Field label="Version" name="version" defaultValue={initial?.version} maxLength={20} required hint="For example 1.2 or 2.0.1" error={fields.version} />
            <Field label="Developer or publisher" name="publisher" defaultValue={initial?.publisher} maxLength={80} required error={fields.publisher} />
          </div>
        </div>
      </Card>
      <Card title="Price and availability">
        <div className="stack">
          <div className="form-grid">
            <Select label="Pricing" name="pricing" value={pricing} onChange={(v) => setPricing(v as Pricing)} options={PRICINGS} error={fields.pricing} />
            {pricing === 'paid' && (
              <Field label={currency ? `Price (${currency})` : 'Price'} name="price" inputMode="decimal" defaultValue={initial && initial.pricing === 'paid' ? fromMinor(initial.priceMinor) : ''}
                hint="In the marketplace currency, for example 4999.00" error={fields.price} />
            )}
            <Select label="Availability" name="availability" defaultValue={initial?.availability ?? 'coming_soon'} options={AVAILABILITIES} error={fields.availability} />
          </div>
        </div>
      </Card>
      <div className="row"><Button type="submit" loading={busy}>{initial ? 'Save changes' : 'Create listing'}</Button></div>
    </form>
  );
}

/** Upload, describe, reorder and remove screenshots. The server re-checks every rule; these checks just save a round trip. */
function ImageManager({ product, onChanged }: { product: AdminProduct; onChanged: (p: AdminProduct) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [alts, setAlts] = useState<Record<string, string>>({});
  const [inputKey, setInputKey] = useState(0);
  const base = `/admin/marketplace/products/${product.id}`;
  const room = MAX_IMAGES - product.images.length;

  const clearAlt = (id: string) => setAlts((a) => { const next = { ...a }; delete next[id]; return next; });
  const reload = async () => onChanged((await api<{ product: AdminProduct }>(base)).product);
  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id); setProblem('');
    try { await fn(); } catch (e) { setProblem(errMsg(e)); } finally { setBusy(null); }
  };

  const choose = (list: FileList | null) => {
    const chosen = Array.from(list ?? []);
    setFiles([]);
    if (chosen.length === 0) { setProblem(''); return; }
    if (chosen.length > MAX_FILES_PER_UPLOAD) return setProblem(`Choose at most ${MAX_FILES_PER_UPLOAD} images at a time.`);
    if (chosen.length > room) return setProblem(room <= 0 ? `This listing already has the maximum of ${MAX_IMAGES} images.` : `You can add ${room} more image${room === 1 ? '' : 's'}.`);
    const bad = chosen.find((f) => !IMAGE_TYPES.includes(f.type));
    if (bad) return setProblem(`“${bad.name}” is not a PNG, JPEG or WebP image.`);
    const big = chosen.find((f) => f.size > MAX_IMAGE_MB * 1024 * 1024);
    if (big) return setProblem(`“${big.name}” is larger than ${MAX_IMAGE_MB} MB.`);
    setProblem(''); setFiles(chosen);
  };
  const submitUpload = () => run('upload', async () => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    const r = await api<{ product: AdminProduct }>(`${base}/images`, { method: 'POST', body: form });
    setFiles([]); setInputKey((k) => k + 1); onChanged(r.product);
  });

  return (
    <Card title={`Images (${product.images.length} of ${MAX_IMAGES})`}>
      <div className="stack">
        <p className="muted small">PNG, JPEG or WebP, up to {MAX_IMAGE_MB} MB each. The first image is the cover shown on listing cards. A listing needs at least one image to be published.</p>
        {problem && <Alert>{problem}</Alert>}
        {product.images.length === 0 && <p className="muted">No images yet.</p>}
        <ul className="image-manager" aria-label="Images">
          {product.images.map((img, i) => (
            <li key={img.id} className="image-row">
              <img src={img.url} alt={img.altText} width="160" height="90" />
              <div className="stack image-row-body">
                <div className="row">{i === 0 && <Badge accent>Cover</Badge>}<span className="muted small">Image {i + 1}</span></div>
                <div className="field">
                  <label htmlFor={`alt-${img.id}`}>Description for screen readers</label>
                  <input id={`alt-${img.id}`} className="input" maxLength={150} value={alts[img.id] ?? img.altText} onChange={(e) => setAlts({ ...alts, [img.id]: e.target.value })} />
                </div>
                <div className="row">
                  <Button small variant="secondary" loading={busy === `alt-${img.id}`} aria-label={`Save description for image ${i + 1}`}
                    onClick={() => run(`alt-${img.id}`, async () => { await api(`${base}/images/${img.id}`, { method: 'PATCH', body: { altText: alts[img.id] ?? img.altText } }); clearAlt(img.id); await reload(); })}>Save description</Button>
                  {i > 0 && <Button small variant="ghost" loading={busy === `cover-${img.id}`} aria-label={`Make image ${i + 1} the cover`}
                    onClick={() => run(`cover-${img.id}`, async () => { await api(`${base}/images/${img.id}`, { method: 'PATCH', body: { makeCover: true } }); await reload(); })}>Make cover</Button>}
                  {confirming === img.id ? (
                    <span className="row" role="group" aria-label={`Confirm removing image ${i + 1}`}>
                      <span className="small">Remove this image?</span>
                      <Button small variant="secondary" loading={busy === `del-${img.id}`} onClick={() => run(`del-${img.id}`, async () => { await api(`${base}/images/${img.id}`, { method: 'DELETE' }); setConfirming(null); await reload(); })}>Yes, remove</Button>
                      <Button small variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button>
                    </span>
                  ) : <Button small variant="ghost" aria-label={`Remove image ${i + 1}`} onClick={() => setConfirming(img.id)}>Remove</Button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
        {room > 0 && (
          <div className="field">
            <label htmlFor="img-files">Add images</label>
            <input key={inputKey} id="img-files" type="file" className="input" accept={IMAGE_TYPES.join(',')} multiple onChange={(e) => choose(e.target.files)} />
            {files.length > 0 && <div><Button small loading={busy === 'upload'} onClick={submitUpload}>{`Upload ${files.length} image${files.length === 1 ? '' : 's'}`}</Button></div>}
          </div>
        )}
      </div>
    </Card>
  );
}

function StatusPanel({ product, onChanged }: { product: AdminProduct; onChanged: (p: AdminProduct) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string }>();
  const act = async (action: 'publish' | 'archive') => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await api<{ product: AdminProduct }>(`/admin/marketplace/products/${product.id}/${action}`, { method: 'POST' });
      onChanged(r.product);
      setMsg({ kind: 'success', text: action === 'publish' ? 'Published. It is now visible in the marketplace.' : 'Archived. It is no longer visible in the marketplace.' });
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? (e.details?.images ?? e.message) : errMsg(e) }); } finally { setBusy(false); }
  };
  const noImages = product.images.length === 0;
  return (
    <Card title="Publication">
      <div className="stack">
        <p>Status: <Badge accent={product.status === 'published'}>{labelOf(STATUSES, product.status)}</Badge></p>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <div className="row">
          {product.status !== 'published' && <Button loading={busy} disabled={noImages} onClick={() => act('publish')}>{product.status === 'archived' ? 'Publish again' : 'Publish'}</Button>}
          {product.status !== 'archived' && <Button variant="secondary" loading={busy} onClick={() => act('archive')}>Archive</Button>}
          {product.status === 'published' && <Link className="btn btn-ghost" to={`/marketplace/${product.slug}`}>View in marketplace</Link>}
        </div>
        {noImages && product.status !== 'published' && <p className="muted small">Add at least one image before publishing.</p>}
      </div>
    </Card>
  );
}

/** Files buyers download. Stored privately; there is no public link to any of them. The server inspects every upload; these checks save a round trip. */
function FileManager({ product }: { product: AdminProduct }) {
  const base = `/admin/marketplace/products/${product.id}/files`;
  const list = useAsync(() => api<{ files: AdminFile[]; limits: { maxFiles: number; maxMb: number } }>(base), product.id);
  const [chosen, setChosen] = useState<File[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  if (list.status === 'loading') return <Card title="Download files"><Spinner label="Loading files" /></Card>;
  if (list.status === 'error') return <Card title="Download files"><ErrorState message={list.error.message} onRetry={list.reload} /></Card>;
  const { files, limits } = list.data;
  const room = limits.maxFiles - files.length;

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id); setProblem('');
    try { await fn(); } catch (e) { setProblem(errMsg(e)); } finally { setBusy(null); }
  };
  const choose = (picked: FileList | null) => {
    const f = Array.from(picked ?? []);
    setChosen([]);
    if (f.length === 0) { setProblem(''); return; }
    if (f.length > room) return setProblem(room <= 0 ? `This listing already has the maximum of ${limits.maxFiles} files.` : `You can add ${room} more file${room === 1 ? '' : 's'}.`);
    const bad = f.find((x) => !FILE_EXTENSIONS.includes(x.name.split('.').pop()?.toLowerCase() ?? ''));
    if (bad) return setProblem(`“${bad.name}” is not an allowed file type.`);
    const big = f.find((x) => x.size > limits.maxMb * 1024 * 1024);
    if (big) return setProblem(`“${big.name}” is larger than ${limits.maxMb} MB.`);
    setProblem(''); setChosen(f);
  };
  const upload = () => run('upload', async () => {
    const form = new FormData();
    for (const f of chosen) form.append('files', f);
    await api(base, { method: 'POST', body: form });
    setChosen([]); setInputKey((k) => k + 1); list.reload();
  });

  return (
    <Card title={`Download files (${files.length} of ${limits.maxFiles})`}>
      <div className="stack">
        <p className="muted small">What buyers receive after paying (or getting a free product). Allowed: {FILE_EXTENSIONS.map((e) => `.${e}`).join(', ')}, up to {limits.maxMb} MB each. Programs, scripts and web pages are refused. A listing needs at least one file before anyone can buy it.</p>
        {problem && <Alert>{problem}</Alert>}
        {files.length === 0 && <p className="muted">No files yet. This listing cannot be bought or acquired until you add one.</p>}
        <ul className="file-list" aria-label="Files">
          {files.map((f) => (
            <li key={f.id} className="file-row">
              <div className="file-info"><span className="file-name">{f.name}</span><span className="muted small">{formatBytes(f.sizeBytes)} · SHA-256 {f.sha256.slice(0, 12)}…</span></div>
              <div className="row">
                <Button small variant="secondary" loading={busy === `dl-${f.id}`} aria-label={`Check download of ${f.name}`} onClick={() => run(`dl-${f.id}`, () => downloadFile(adminDownloadUrl(product.id, f.id), f.name))}>Check download</Button>
                {confirming === f.id ? (
                  <span className="row" role="group" aria-label={`Confirm removing ${f.name}`}>
                    <span className="small">Remove this file?</span>
                    <Button small variant="secondary" loading={busy === `del-${f.id}`} onClick={() => run(`del-${f.id}`, async () => { await api(`${base}/${f.id}`, { method: 'DELETE' }); setConfirming(null); list.reload(); })}>Yes, remove</Button>
                    <Button small variant="ghost" onClick={() => setConfirming(null)}>Cancel</Button>
                  </span>
                ) : <Button small variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setConfirming(f.id)}>Remove</Button>}
              </div>
            </li>
          ))}
        </ul>
        {room > 0 && (
          <div className="stack">
            <label htmlFor="product-files">Add files</label>
            <input id="product-files" key={inputKey} type="file" multiple accept={FILE_EXTENSIONS.map((e) => `.${e}`).join(',')} onChange={(e) => choose(e.target.files)} />
            {chosen.length > 0 && <div><Button small loading={busy === 'upload'} onClick={upload}>{`Upload ${chosen.length} file${chosen.length === 1 ? '' : 's'}`}</Button></div>}
          </div>
        )}
      </div>
    </Card>
  );
}

function Editor({ initial }: { initial: AdminProduct }) {
  const location = useLocation();
  const [product, setProduct] = useState(initial);
  return (
    <div className="stack">
      <p className="small"><Link to="/admin/marketplace">← All listings</Link></p>
      <div className="page-head"><h1>{product.name}</h1></div>
      {(location.state as { created?: boolean } | null)?.created && <Alert kind="success">Listing created as a draft. Add images, then publish it.</Alert>}
      <StatusPanel product={product} onChanged={setProduct} />
      {/* The form is uncontrolled and keeps what was typed after saving; only the page's copy of the product is refreshed. */}
      <ListingForm initial={initial} currency={product.currency} onSaved={setProduct} />
      <ImageManager product={product} onChanged={setProduct} />
      <FileManager product={product} />
      <AdminVersions product={product} />
    </div>
  );
}

export default function AdminMarketplaceEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const currency = useAsync(() => (id ? Promise.resolve(null) : api<ProductPage>('/marketplace/products?limit=1')), id ?? 'new');
  const res = useAsync(() => (id ? api<{ product: AdminProduct }>(`/admin/marketplace/products/${id}`) : Promise.resolve(null)), id ?? 'new');

  if (!id) {
    if (currency.status === 'loading') return <Spinner label="Loading" />;
    return (
      <div className="stack">
        <p className="small"><Link to="/admin/marketplace">← All listings</Link></p>
        <div className="page-head"><h1>New listing</h1><p className="muted">It starts as a draft. Add images, then publish it.</p></div>
        <ListingForm currency={currency.status === 'ready' ? currency.data?.currency ?? null : null} onSaved={(p, created) => { if (created) navigate(`/admin/marketplace/${p.id}/edit`, { state: { created: true } }); }} />
      </div>
    );
  }
  if (res.status === 'loading') return <Spinner label="Loading listing" />;
  if (res.status === 'error') return res.error instanceof ApiError && res.error.status === 404 ? <NotFoundState /> : <ErrorState message={res.error.message} onRetry={res.reload} />;
  return <Editor initial={res.data!.product} />;
}
