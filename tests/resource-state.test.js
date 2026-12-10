import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findReadingRecord, formatSize, isReaderKind, kindLabel,
} from '../src/resource-state.js';

test('资料类型与阅读器类型判断', () => {
  assert.equal(kindLabel('video'), '视频');
  assert.equal(kindLabel('pdf'), 'PDF');
  assert.equal(kindLabel('book'), '电子书');
  assert.equal(kindLabel('unknown'), '资料');
  assert.equal(isReaderKind('pdf'), true);
  assert.equal(isReaderKind('book'), true);
  assert.equal(isReaderKind('video'), false);
});

test('阅读记录只从项目资料解析', () => {
  const state = {
    sources: [{ id: 's1', projectId: 'p1', kind: 'pdf' }],
    resources: [{ id: 'r1', kind: 'video' }],
  };
  assert.equal(findReadingRecord(state, 's1').kind, 'pdf');
  assert.equal(findReadingRecord(state, 'r1'), null, '旧的全局资料库记录不再可读');
  assert.equal(findReadingRecord(state, 'missing'), null);
  assert.equal(findReadingRecord(null, 's1'), null);
});

test('文件大小格式化为中文常用单位', () => {
  assert.equal(formatSize(0), '—');
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(2048), '2 KB');
  assert.equal(formatSize(15728640), '15 MB');
  assert.equal(formatSize(3221225472), '3 GB');
});
