import assert from 'node:assert/strict';
import test from 'node:test';
import {
  insightsMarkerActionForPath,
  parseInsightsReturnMarker,
  serializeInsightsReturnMarker,
} from '../app/lib/insights-return.ts';

test('复盘返回标记往返解析并钳制非法或负滚动值', () => {
  const serialized = serializeInsightsReturnMarker({ key: 'quiz:q-1', scrollY: 420.5 });
  assert.deepEqual(parseInsightsReturnMarker(serialized), { key: 'quiz:q-1', scrollY: 420.5 });

  assert.deepEqual(
    parseInsightsReturnMarker(serializeInsightsReturnMarker({ key: 'card:c-1', scrollY: -50 })),
    { key: 'card:c-1', scrollY: 0 },
  );
  assert.deepEqual(
    parseInsightsReturnMarker(serializeInsightsReturnMarker({ key: 'error:e-1', scrollY: Number.NaN })),
    { key: 'error:e-1', scrollY: 0 },
  );

  assert.equal(parseInsightsReturnMarker(null), null);
  assert.equal(parseInsightsReturnMarker(''), null);
  assert.equal(parseInsightsReturnMarker('{bad'), null);
  assert.equal(parseInsightsReturnMarker('[]'), null);
  assert.equal(parseInsightsReturnMarker(JSON.stringify({ key: '', scrollY: 0 })), null);
  assert.equal(parseInsightsReturnMarker(JSON.stringify({ key: 'card:1', scrollY: '12' })), null);
});

test('复盘卸载清理规则区分停留、回根、进入项目与显式离开', () => {
  assert.deepEqual(insightsMarkerActionForPath('/insights'), {
    keepFocusMarker: true,
    keepReturnMarker: true,
    settled: false,
  });
  assert.deepEqual(insightsMarkerActionForPath('/'), {
    keepFocusMarker: true,
    keepReturnMarker: false,
    settled: true,
  });
  assert.deepEqual(insightsMarkerActionForPath('/project/p-1/cards'), {
    keepFocusMarker: false,
    keepReturnMarker: true,
    settled: true,
  });
  assert.deepEqual(insightsMarkerActionForPath('/settings'), {
    keepFocusMarker: false,
    keepReturnMarker: false,
    settled: true,
  });
  assert.deepEqual(insightsMarkerActionForPath('/search'), {
    keepFocusMarker: false,
    keepReturnMarker: false,
    settled: true,
  });
});
