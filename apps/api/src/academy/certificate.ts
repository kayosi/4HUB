import { randomBytes, randomUUID } from 'node:crypto';
import { audit } from '../billing/repo.js';
import { gates, type Ctx } from './course.js';

export const ISSUER = '4Hub Trading Lab';
export interface CertificateRow {
  id: string; user_id: string; course_id: string; challenge_id: string; number: string; code: string; display_name: string;
  program_name: string; awarded_at: Date; revoked_at: Date | null; revoke_reason: string | null;
}
export const certificateFor = async (db: Ctx['db'], userId: string) =>
  (await db.query<CertificateRow>('select * from certificates where user_id = $1 order by awarded_at desc limit 1', [userId])).rows[0];

/** The whitelist used by both the student page and public verification: no ids, email, account or challenge data. */
export const certificateView = (c: CertificateRow) => ({
  number: c.number, code: c.code, name: c.display_name, program: c.program_name, title: 'Certificate of Completion',
  awardedAt: c.awarded_at, issuer: ISSUER, status: c.revoked_at ? 'revoked' as const : 'valid' as const,
});

/** Issues once, only from verified passing records. Safe to call repeatedly. */
export async function issueIfEligible(ctx: Ctx, userId: string): Promise<CertificateRow | undefined> {
  const existing = await certificateFor(ctx.db, userId);
  const g = await gates(ctx.db, userId);
  if (existing && (!g.course || existing.course_id === g.course.id)) return existing;
  if (!g.certificateUnlocked) return existing;
  const user = (await ctx.db.query<{ display_name: string }>('select display_name from users where id = $1', [userId])).rows[0]!;
  const passedAt = g.challenge!.ended_at!;
  const number = `4HUB-${passedAt.getUTCFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
  const { rows } = await ctx.db.query<CertificateRow>(
    `insert into certificates (id, user_id, course_id, challenge_id, number, code, display_name, program_name, awarded_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (user_id, course_id) do nothing returning *`,
    [randomUUID(), userId, g.course!.id, g.challenge!.id, number, randomBytes(16).toString('hex'), user.display_name, g.course!.title, passedAt]);
  if (!rows[0]) return certificateFor(ctx.db, userId);
  await audit(ctx.db, { actorId: userId, action: 'certificate.issued', entityType: 'certificate', entityId: rows[0].id, data: { number } });
  await ctx.events.emit('academy.notice', { userId, kind: 'certificate_ready', key: `certificate:${rows[0].id}` });
  return rows[0];
}

/** A one-page A4 landscape PDF using the built-in fonts (Latin-1 text), so no extra dependency is needed. */
export function certificatePdf(c: CertificateRow, verifyUrl: string): Buffer {
  const clean = (s: string) => s.normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, '\\$&');
  // Average Helvetica glyph is about half the font size; good enough to centre one line, and long lines are shrunk to fit.
  const line = (text: string, y: number, size: number, bold = false) => {
    const s = Math.min(size, 720 / (text.length * 0.56 || 1));
    return `BT /F${bold ? 2 : 1} ${s.toFixed(1)} Tf ${(421 - (text.length * s * (bold ? 0.55 : 0.5)) / 2).toFixed(1)} ${y} Td (${clean(text)}) Tj ET\n`;
  };
  const body = '0.04 0.06 0.14 RG 3 w 30 30 782 535 re S 1 0.48 0.11 RG 1 w 40 40 762 515 re S 0.04 0.06 0.14 rg\n'
    + line(ISSUER, 490, 22, true) + line('Certificate of Completion', 430, 34, true) + line('This certifies that', 385, 14)
    + line(c.display_name, 340, 30, true) + line('has passed the lessons, final examination and MT5 demo trading challenge of', 298, 13)
    + line(c.program_name, 265, 20, true) + line(`Awarded ${c.awarded_at.toISOString().slice(0, 10)}`, 205, 13)
    + line(`Certificate number ${c.number}`, 185, 12) + line(`Issued by ${ISSUER}`, 165, 12)
    + line(`Verify: ${verifyUrl}`, 105, 10) + line('A course completion certificate. It is not a government or regulated professional qualification.', 75, 9)
    + (c.revoked_at ? '1 0 0 rg\n' + line('REVOKED', 130, 28, true) : '');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => { const at = Buffer.byteLength(pdf, 'latin1'); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
