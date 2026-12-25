import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { Alert, Button, Field } from '../ui';
import { ApiError } from '../../lib/api';
import { TIMEFRAMES, type FullSignal } from '../../lib/signals';
import { ImageUpload, useImageFiles } from './ImageUpload';

export interface SignalDraft {
  asset: string; direction: 'buy' | 'sell'; timeframe: string; entry: number; stopLoss: number;
  takeProfit1: number; takeProfit2: number | null; takeProfit3: number | null;
  riskLevel: 'low' | 'medium' | 'high'; analysis: string; teaser: string; visibility: 'free' | 'premium';
  publishKey?: string;
}

const num = (v: string): number | null => {
  const t = v.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

interface Props {
  initial?: FullSignal;
  submitLabel: string;
  /** Only used when creating: lets the admin attach screenshots in the same step. */
  allowFiles?: boolean;
  onSubmit: (draft: SignalDraft, note: string, files: File[]) => Promise<void>;
}

/** One-screen form designed for speed: paste or drop charts, tab through the numbers, publish. */
export function SignalForm({ initial, submitLabel, allowFiles, onSubmit }: Props) {
  const [direction, setDirection] = useState<'buy' | 'sell'>(initial?.direction ?? 'buy');
  const [visibility, setVisibility] = useState<'free' | 'premium'>(initial?.visibility ?? 'premium');
  const images = useImageFiles();
  const [error, setError] = useState<string>();
  const [imageMissing, setImageMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  // One key per new signal, kept across retries, so publishing twice cannot create two signals.
  const [publishKey] = useState(() => (initial ? undefined : globalThis.crypto?.randomUUID?.()));
  const zone = useRef<HTMLDivElement>(null);
  const needsImage = !!allowFiles && !initial;
  const onPaste = (e: ClipboardEvent) => {
    const pasted = Array.from(e.clipboardData.files);
    if (pasted.length) { e.preventDefault(); images.add(pasted); setImageMissing(false); }
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '');
    const draft = {
      asset: g('asset').trim().toUpperCase(), direction, timeframe: g('timeframe'),
      entry: num(g('entry')), stopLoss: num(g('stopLoss')), takeProfit1: num(g('takeProfit1')),
      takeProfit2: num(g('takeProfit2')), takeProfit3: num(g('takeProfit3')),
      riskLevel: g('riskLevel') as SignalDraft['riskLevel'], analysis: g('analysis').trim(),
      teaser: visibility === 'premium' ? g('teaser').trim() : '', visibility,
      ...(publishKey ? { publishKey } : {}),
    };
    if (!draft.asset) return setError('Enter the asset, e.g. XAUUSD');
    for (const [label, v] of [['Entry', draft.entry], ['Stop loss', draft.stopLoss], ['Take profit 1', draft.takeProfit1]] as const)
      if (v === null || Number.isNaN(v)) return setError(`${label} must be a number`);
    if ([draft.takeProfit2, draft.takeProfit3].some((v) => v !== null && Number.isNaN(v))) return setError('Take profits must be numbers');
    // A signal cannot be published without a chart image (the server enforces this too).
    if (needsImage && images.files.length === 0) {
      setImageMissing(true);
      setError('Add a chart image before publishing this signal');
      zone.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      return;
    }
    setError(undefined);
    setFields({});
    setBusy(true);
    try {
      await onSubmit(draft as SignalDraft, g('note').trim(), images.files);
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      setFields(details ?? {});
      setError(details ? [...new Set(Object.values(details))].join(' · ') : err instanceof Error ? err.message : 'We couldn’t save this signal. Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <form className="stack" onSubmit={submit} onPaste={onPaste} noValidate>
      {error && <Alert>{error}</Alert>}
      <div className="form-grid">
        <Field label="Asset" name="asset" error={fields.asset} defaultValue={initial?.asset} placeholder="XAUUSD" autoCapitalize="characters" autoComplete="off" autoFocus={!initial} />
        <div className="field">
          <label htmlFor="tf">Timeframe</label>
          <select id="tf" name="timeframe" className="input" defaultValue={initial?.timeframe ?? 'H1'}>{TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}</select>
        </div>
        <div className="field">
          <label htmlFor="risk">Risk</label>
          <select id="risk" name="riskLevel" className="input" defaultValue={initial?.riskLevel ?? 'medium'}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
          </select>
        </div>
      </div>

      <div className="seg" role="group" aria-label="Direction">
        <button type="button" className="buy" aria-pressed={direction === 'buy'} onClick={() => setDirection('buy')}>▲ Buy</button>
        <button type="button" className="sell" aria-pressed={direction === 'sell'} onClick={() => setDirection('sell')}>▼ Sell</button>
      </div>

      <div className="form-grid">
        <Field label="Entry" name="entry" error={fields.entry} inputMode="decimal" defaultValue={str(initial?.entry)} autoComplete="off" />
        <Field label="Stop loss" name="stopLoss" error={fields.stopLoss} inputMode="decimal" defaultValue={str(initial?.stopLoss)} autoComplete="off" />
        <Field label="TP1" name="takeProfit1" error={fields.takeProfit1} inputMode="decimal" defaultValue={str(initial?.takeProfits[0])} autoComplete="off" />
        <Field label="TP2 (optional)" name="takeProfit2" error={fields.takeProfit2} inputMode="decimal" defaultValue={str(initial?.takeProfits[1])} autoComplete="off" />
        <Field label="TP3 (optional)" name="takeProfit3" error={fields.takeProfit3} inputMode="decimal" defaultValue={str(initial?.takeProfits[2])} autoComplete="off" />
      </div>

      <div className="seg" role="group" aria-label="Visibility">
        <button type="button" className="free" aria-pressed={visibility === 'free'} onClick={() => setVisibility('free')}>Free</button>
        <button type="button" className="premium" aria-pressed={visibility === 'premium'} onClick={() => setVisibility('premium')}>Premium</button>
      </div>

      <div className="field">
        <label htmlFor="analysis">Analysis</label>
        <textarea id="analysis" name="analysis" className="input" defaultValue={initial?.analysis} maxLength={5000} />
      </div>
      {visibility === 'premium' && (
        <Field label="Teaser (shown to free members)" name="teaser" error={fields.teaser} maxLength={280} hint="Leave blank for a generic teaser. Do not include levels." autoComplete="off" />
      )}

      {allowFiles && (
        <div ref={zone}><ImageUpload state={{ ...images, add: (l) => { images.add(l); setImageMissing(false); } }} required={needsImage} invalid={imageMissing} /></div>
      )}

      {initial && <Field label="Update note (optional)" name="note" maxLength={300} hint="Shown in the history, e.g. “Moved SL to protect profit”." autoComplete="off" />}
      <div className="sticky-submit"><Button type="submit" block loading={busy}>{submitLabel}</Button></div>
    </form>
  );
}
