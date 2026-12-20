import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';

export const MAX_IMAGES = 5;
/** Mirrors the server's default upload limit (MAX_UPLOAD_MB=5). The server checks again and its message is shown if it is stricter. */
export const MAX_IMAGE_MB = 5;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Returns why a file cannot be used, or null. The server still verifies the real file content. */
export function imageProblem(f: File): string | null {
  if (!TYPES.includes(f.type)) return `${f.name || 'This file'} is not a PNG, JPEG or WebP image`;
  if (f.size > MAX_IMAGE_MB * 1024 * 1024) return `${f.name || 'This image'} is larger than ${MAX_IMAGE_MB} MB`;
  if (f.size === 0) return `${f.name || 'This file'} is empty`;
  return null;
}

/**
 * The selected chart images, with a preview URL for each. A preview URL is created once per file and released as soon as the file is removed,
 * replaced or the form goes away, so nothing leaks however many times the admin changes their mind.
 */
export function useImageFiles(max = MAX_IMAGES) {
  const [files, setFiles] = useState<File[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const urls = useRef(new Map<File, string>());

  const urlFor = (f: File) => {
    let u = urls.current.get(f);
    if (!u) { u = URL.createObjectURL(f); urls.current.set(f, u); }
    return u;
  };
  useEffect(() => {
    for (const [f, u] of urls.current) if (!files.includes(f)) { URL.revokeObjectURL(u); urls.current.delete(f); }
  }, [files]);
  useEffect(() => { const m = urls.current; return () => { for (const u of m.values()) URL.revokeObjectURL(u); m.clear(); }; }, []);

  const add = useCallback((list: File[]) => {
    const msgs: string[] = [];
    const good: File[] = [];
    for (const f of list) { const p = imageProblem(f); if (p) msgs.push(p); else good.push(f); }
    setFiles((cur) => {
      const room = Math.max(0, max - cur.length);
      if (good.length > room) msgs.push(`You can attach up to ${max} images`);
      return [...cur, ...good.slice(0, room)];
    });
    setProblems(msgs);
  }, [max]);
  const remove = useCallback((i: number) => { setFiles((cur) => cur.filter((_, j) => j !== i)); setProblems([]); }, []);
  const replace = useCallback((i: number, f: File) => {
    const p = imageProblem(f);
    if (p) { setProblems([p]); return; }
    setFiles((cur) => cur.map((x, j) => (j === i ? f : x)));
    setProblems([]);
  }, []);
  return { files, problems, urlFor, add, remove, replace, clearProblems: () => setProblems([]) };
}
export type ImageFiles = ReturnType<typeof useImageFiles>;

/** Drop zone + previews. Each preview can be replaced or removed; problems are announced next to the zone. */
export function ImageUpload({ state, required, invalid }: { state: ImageFiles; required?: boolean; invalid?: boolean }) {
  const { files, problems, urlFor, add, remove, replace } = state;
  const [over, setOver] = useState(false);
  return (
    <div className="field">
      <span id="chart-label" className="label-like">Chart image{required && <span aria-hidden="true"> *</span>}</span>
      <div
        className={`dropzone${over ? ' dropzone-over' : ''}`}
        data-invalid={invalid || problems.length > 0 || undefined}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(Array.from(e.dataTransfer.files)); }}
      >
        <p style={{ margin: 0 }}>
          Paste a screenshot (Ctrl/⌘+V), drop images here, or{' '}
          <label className="btn btn-secondary btn-sm" style={{ marginLeft: 4 }}>
            Choose files
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden aria-labelledby="chart-label" onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
          </label>
        </p>
        <p className="muted small" style={{ margin: 0 }}>PNG, JPEG or WebP, up to {MAX_IMAGE_MB} MB each, at most {MAX_IMAGES} images.{required && ' At least one image is required to publish.'}</p>
        {files.length > 0 && (
          <ul className="previews" aria-label="Selected chart images">
            {files.map((f, i) => (
              <li className="preview" key={`${f.name}-${f.size}-${f.lastModified}-${i}`}>
                <img src={urlFor(f)} alt={`Selected chart ${i + 1}`} />
                <div className="preview-actions">
                  <label className="icon-btn" title={`Replace chart ${i + 1}`}>
                    <Icon name="arrow" size={16} /><span className="sr-only">Replace chart {i + 1}</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const nf = e.target.files?.[0]; if (nf) replace(i, nf); e.target.value = ''; }} />
                  </label>
                  <button type="button" className="icon-btn" aria-label={`Remove chart ${i + 1}`} onClick={() => remove(i)}><Icon name="close" size={16} /></button>
                </div>
                <span className="preview-name small muted">{f.name || `Image ${i + 1}`}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {problems.length > 0 && <div role="alert" className="field-error">{problems.map((p) => <div key={p}>{p}</div>)}</div>}
    </div>
  );
}
