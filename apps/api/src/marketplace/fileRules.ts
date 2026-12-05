import { createHash } from 'node:crypto';
import { badRequest } from '../errors.js';

/**
 * What an administrator may attach to a listing for buyers to download. This is an ALLOW-list: anything not named here is refused,
 * whatever it is called and whatever type the browser claims. The bytes are inspected as well, never just the name.
 *
 * Deliberately not allowed: Windows/macOS/Linux programs and installers, scripts, web pages and SVG (anything a browser or an
 * operating system would run). MetaTrader and cTrader packages are covered by the extensions below.
 */
export const FILE_TYPES = {
  ex4: { label: 'MetaTrader 4 compiled EA/indicator', kind: 'binary' },
  ex5: { label: 'MetaTrader 5 compiled EA/indicator', kind: 'binary' },
  algo: { label: 'cTrader compiled cBot', kind: 'binary' },
  mq4: { label: 'MetaTrader 4 source', kind: 'text' },
  mq5: { label: 'MetaTrader 5 source', kind: 'text' },
  mqh: { label: 'MetaTrader include file', kind: 'text' },
  set: { label: 'Parameter preset', kind: 'text' },
  cs: { label: 'cTrader (C#) source', kind: 'text' },
  txt: { label: 'Text document', kind: 'text' },
  md: { label: 'Markdown document', kind: 'text' },
  pdf: { label: 'PDF document', kind: 'pdf' },
  zip: { label: 'ZIP archive', kind: 'zip' },
} as const;
export type FileExtension = keyof typeof FILE_TYPES;
export const ALLOWED_EXTENSIONS = Object.keys(FILE_TYPES) as FileExtension[];
export const MAX_FILES_PER_PRODUCT = 5;

const MAX_NAME = 80;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED = 500 * 1024 * 1024;
/** Things inside an archive that an operating system or a browser would run. (.dll is allowed: MetaTrader libraries ship as DLLs.) */
const DANGEROUS_ENTRY = /\.(exe|msi|bat|cmd|com|scr|pif|lnk|hta|cpl|reg|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|sh|bash|jar|apk|app|dmg|pkg|html?|svg|php\d?|py|pl|rb)$/i;

const startsWith = (b: Buffer, bytes: number[]) => b.length >= bytes.length && bytes.every((v, i) => b[i] === v);
/** Windows programs (MZ), Linux programs (ELF), macOS programs (Mach-O, fat) and Java classes, plus shell scripts (#!). */
export function looksExecutable(b: Buffer): boolean {
  return startsWith(b, [0x4d, 0x5a]) || startsWith(b, [0x7f, 0x45, 0x4c, 0x46]) || startsWith(b, [0x23, 0x21]) ||
    startsWith(b, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(b, [0xfe, 0xed, 0xfa, 0xcf]) || startsWith(b, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWith(b, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(b, [0xca, 0xfe, 0xba, 0xbe]);
}

/** Text is allowed to be UTF-8 or UTF-16 (MetaEditor saves UTF-16 with a byte-order mark), and must not be markup or a script. */
function textProblem(b: Buffer): string | null {
  const utf16 = startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff]);
  const sample = b.subarray(0, 4096);
  if (!utf16 && sample.includes(0)) return 'This does not look like a text file';
  const head = (utf16 ? sample.toString(startsWith(b, [0xff, 0xfe]) ? 'utf16le' : 'latin1') : sample.toString('utf8')).replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (/^(<!doctype|<html|<script|<svg|<\?php|<\?xml|#!)/.test(head)) return 'Web pages, scripts and SVG files are not allowed';
  return null;
}

interface ZipScan { problem: string | null }
/** Reads only the archive's table of contents (never extracts anything), so a malicious archive cannot harm the server. */
function scanZip(b: Buffer): ZipScan {
  if (!(startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]))) return { problem: 'This is not a valid ZIP archive' };
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return { problem: 'This is not a valid ZIP archive' };
  const total = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12);
  let pos = b.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || pos === 0xffffffff) return { problem: 'ZIP64 archives are not supported' };
  if (total > MAX_ZIP_ENTRIES) return { problem: 'The archive contains too many files' };
  if (pos + cdSize > b.length) return { problem: 'This is not a valid ZIP archive' };
  let uncompressed = 0;
  for (let n = 0; n < total; n++) {
    if (pos + 46 > b.length || b.readUInt32LE(pos) !== 0x02014b50) return { problem: 'This is not a valid ZIP archive' };
    uncompressed += b.readUInt32LE(pos + 24);
    const nameLen = b.readUInt16LE(pos + 28);
    const extraLen = b.readUInt16LE(pos + 30);
    const commentLen = b.readUInt16LE(pos + 32);
    if (pos + 46 + nameLen > b.length) return { problem: 'This is not a valid ZIP archive' };
    const name = b.toString('utf8', pos + 46, pos + 46 + nameLen);
    // Names that would escape the folder they are unpacked into ("zip slip"), or that are programs/scripts/pages.
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || /^[a-z]:/i.test(name) || name.includes('\0'))
      return { problem: 'The archive contains unsafe file paths' };
    if (DANGEROUS_ENTRY.test(name)) return { problem: 'The archive contains a program, script or web page, which is not allowed' };
    pos += 46 + nameLen + extraLen + commentLen;
  }
  if (uncompressed > MAX_ZIP_UNCOMPRESSED) return { problem: 'The archive would unpack to an unreasonable size' };
  return { problem: null };
}

/** A name that is safe to show, to put in a Content-Disposition header and to hand to a buyer's file system. */
export function sanitizeFileName(raw: string): string {
  const base = raw.normalize('NFKC').split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^A-Za-z0-9._ ()+-]/g, '_').replace(/\s+/g, ' ').replace(/_{2,}/g, '_').replace(/^[.\s_-]+/, '').trim();
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot) : '';
  const stem = (dot > 0 ? cleaned.slice(0, dot) : cleaned).slice(0, Math.max(1, MAX_NAME - ext.length));
  return `${stem}${ext}`;
}

export interface InspectedFile { fileName: string; extension: FileExtension; size: number; sha256: string }

/** Decides whether an uploaded file may be stored. Throws a 400 with a message for the administrator; returns what to record otherwise. */
export function inspectProductFile(originalName: string, data: Buffer): InspectedFile {
  if (data.length === 0) throw badRequest('This file is empty');
  const fileName = sanitizeFileName(originalName);
  const dot = fileName.lastIndexOf('.');
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  if (!(ext in FILE_TYPES)) throw badRequest(`This file type is not allowed. Allowed types: ${ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(', ')}`);
  const kind = FILE_TYPES[ext as FileExtension].kind;
  let problem: string | null = null;
  if (kind === 'text') problem = textProblem(data);
  else if (kind === 'pdf') problem = startsWith(data, [0x25, 0x50, 0x44, 0x46, 0x2d]) ? null : 'This is not a valid PDF';
  else if (kind === 'zip') problem = scanZip(data).problem;
  else if (looksExecutable(data)) problem = 'Programs and installers are not allowed';
  if (problem) throw badRequest(problem);
  return { fileName, extension: ext as FileExtension, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}
