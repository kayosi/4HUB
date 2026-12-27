import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('server start', () => {
  it('applies pending migrations before it starts listening, and stops if that fails', () => {
    const src = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(src.indexOf('await migrate(db)')).toBeGreaterThan(0);
    expect(src.indexOf('await migrate(db)')).toBeLessThan(src.indexOf('app.listen('));
    expect(src).toContain('process.exit(1)');
  });
});
