// about-me-page#168 — every kit tool runs its main when started by a path that
// passes through a symlink. Node resolves symlinks in import.meta.url and keeps
// argv[1] as typed; a plain comparison of the two skipped main and exited 0
// without checking anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = fileURLToPath(new URL('../kit', import.meta.url));
// ds-sync has had the realpath check since v4.21.2; the other four since #168.
const TOOLS = ['ds-sync', 'ds-lint', 'chrome-check', 'locale-pages', 'shots'];

test('kit tools run main when started through a symlinked path', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kit-entry-'));
  const linked = path.join(dir, 'kit');
  symlinkSync(KIT, linked);
  for (const tool of TOOLS) {
    // An unknown argument in an empty folder: main must run and say something.
    // Skipping main would end with status 0 and no output.
    const res = spawnSync(process.execPath, [path.join(linked, 'v1', `${tool}.mjs`), '--no-such-option'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 30_000,
    });
    const said = `${res.stdout}${res.stderr}`.trim();
    assert.ok(said.length > 0, `${tool}: ran by a linked path, printed nothing (main skipped)`);
  }
});
