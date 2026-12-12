import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '@tursodatabase/database';
import { adaptTursoDatabase } from '../dist/index.js';
import { storageContract } from './contract.ts';

storageContract(test, assert, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-storage-'));
  const reopen = async () => adaptTursoDatabase(await connect(join(dir, 'test.db')));
  const db = await reopen();
  return {
    db,
    reopen,
    cleanup: async () => {
      await db.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
});
