const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../../..');
const runbooks = [
  'backend/RUNBOOK_REFUNDS.md',
  'backend/RUNBOOK_PAYOUTS.md',
  'backend/RUNBOOK_CHARGEBACKS.md',
  'backend/RUNBOOK_LOST_REFUSED_PARCEL.md',
  'backend/RUNBOOK_BACKUP_RESTORE.md',
  'backend/RUNBOOK_INCIDENT_RESPONSE.md',
  'backend/RUNBOOK_MEDIA_WATERMARK.md',
];

const unsafePatterns = [
  /(?:postgres(?:ql)?|redis):\/\/\S+/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
  /\b(?:password|secret|token|api[_-]?key)\b\s*[:=]\s*['"`]?[^\s,;'"`]+/i,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
];

describe('FR-79h: operator runbooks', () => {
  test('FR-79h: all operator runbooks are complete, sourced, and contain no secrets or placeholders', () => {
    for (const relativePath of runbooks) {
      const filePath = path.join(repoRoot, relativePath);
      expect(fs.existsSync(filePath)).toBe(true);
      const content = fs.readFileSync(filePath, 'utf8');

      expect(content).toMatch(/^## Purpose\s*$/m);
      expect(content).toMatch(/^## Verify\s*$/m);
      expect(content).toMatch(/^## Sources\s*$/m);
      if (relativePath.endsWith('RUNBOOK_BACKUP_RESTORE.md') ||
          relativePath.endsWith('RUNBOOK_INCIDENT_RESPONSE.md')) {
        expect(content).toMatch(/^## (?:Owner checklist|Steps)\s*$/m);
      } else {
        expect(content).toMatch(/^## Who\s*$/m);
        expect(content).toMatch(/^## Steps\s*$/m);
      }

      expect(content).not.toMatch(/\b(?:TODO|FIXME)\b/i);
      for (const pattern of unsafePatterns) expect(content).not.toMatch(pattern);

      const sources = content.match(/^## Sources\s*\r?\n([\s\S]*)$/m);
      expect(sources).not.toBeNull();
      const sourceSection = sources[1].split(/^## /m, 1)[0];
      const sourcePaths = [...sourceSection.matchAll(/^\s*-\s+`([^`]+)`/gm)]
        .map((match) => match[1]);
      expect(sourcePaths.length).toBeGreaterThan(0);
      for (const sourcePath of sourcePaths) {
        expect(fs.existsSync(path.join(repoRoot, sourcePath))).toBe(true);
      }
    }
  });
});
