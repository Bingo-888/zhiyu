import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  APP_LICENSE_TEXT,
  THIRD_PARTY_LICENSE_TEXT,
} from '../src/license-text.ts';

test('原生内置许可证正文与仓库许可证源文件保持同步', () => {
  const repository = new URL('../../../', import.meta.url);
  const normalize = (value: string) => value.replace(/\r\n/g, '\n').trim();
  assert.equal(
    APP_LICENSE_TEXT,
    normalize(readFileSync(new URL('LICENSE', repository), 'utf8')),
  );
  assert.equal(
    THIRD_PARTY_LICENSE_TEXT,
    normalize(readFileSync(new URL('THIRD-PARTY.md', repository), 'utf8')),
  );
});
