import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_FIELD_ORDER,
  buildGeneratedFile,
  escapeTableCell,
  formatTextReport,
  renderFrontMatter,
  renderJsonFile,
  renderReport,
  yamlScalar,
} from '../../../src/core/renderer/index.ts';
import { RendererError } from '../../../src/core/errors/index.ts';
import { analyzeFile } from '../../../src/analyzer.ts';
import { CONFIG, workspacePath } from '../../helpers.ts';

test('yamlScalar and renderFrontMatter serialize deterministic field order', () => {
  assert.equal(yamlScalar('a"b'), '"a\\"b"');
  assert.equal(yamlScalar(true), 'true');
  assert.equal(yamlScalar(42), '42');
  assert.equal(yamlScalar(['a', 'b']), '["a", "b"]');
  assert.equal(SCHEMA_FIELD_ORDER[0], 'id');
  const entry = {
    frontMatter: {
      tags: ['archived', 'normalized'],
      defangedLinks: true,
      id: 'fixture-announcement',
      unknown: 'ignored',
      title: '示例公告',
    },
  };
  const front = renderFrontMatter(entry as never);
  assert.equal(front, '---\nid: "fixture-announcement"\ntitle: "示例公告"\ndefangedLinks: true\ntags: ["archived", "normalized"]\n---');
});

test('escapeTableCell removes pipes and collapses whitespace', () => {
  assert.equal(escapeTableCell('  a | b\tc  '), 'a \\| b c');
  assert.equal(escapeTableCell(''), '');
});

test('buildGeneratedFile rejects CR and computes sha256; renderJsonFile serializes JSON', () => {
  const generated = buildGeneratedFile('content/index.json', '{"a":1}\n');
  assert.equal(generated.content, '{"a":1}\n');
  assert.equal(generated.sha256.length, 64);
  assert.throws(() => buildGeneratedFile('bad.md', 'a\r\nb'), RendererError);
  assert.throws(() => renderJsonFile('bad.json', { x: BigInt(1) }), RendererError);
  assert.equal(renderJsonFile('ok.json', { ok: true }).content, '{\n  "ok": true\n}\n');
});

test('formatTextReport and renderReport render the archived baseline report', () => {
  const report = analyzeFile(workspacePath(CONFIG.paths.archive));
  const text = formatTextReport(report);
  assert.match(text, /^File: /);
  assert.match(text, new RegExp(`SHA-256: ${CONFIG.baselineAssertions.archiveSha256}`));
  assert.match(text, /Line endings: CRLF/);
  assert.match(text, /Digest entries: 18 \| Keyword entries: 151/);
  assert.equal(renderReport(report, 'text'), text);
  assert.equal(JSON.parse(renderReport(report, 'json')).inventory.sha256, CONFIG.baselineAssertions.archiveSha256);
});
