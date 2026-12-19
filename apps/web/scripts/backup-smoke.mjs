import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

// 独立审计夹具：合法封套与 SHA-256 检查通过，但数据库/台账伪造 0 字节受管来源；必须在 stage 前拒绝。
const ZERO_SOURCE_BACKUP_BASE64 = 'WllCSwEAAACuAgAAeyJmb3JtYXQiOiJ6aGl5dS1iYWNrdXAiLCJ2ZXJzaW9uIjoxLCJjcmVhdGVkQXQiOjE3OTc2NjQwMzMxMjYsImFwcFZlcnNpb24iOiIwLjguMCIsInNjaGVtYVZlcnNpb24iOjUsInNjaGVtYUZpbmdlcnByaW50IjoiMjc1OTY1ZTNkOTE4ZmRkNmQ2OGZmMTIyYzU3ZTgwNjhmZWUyZDY2MzRlZWU1MzhhNWI1ZTUyM2E4MWRjMDEzNSIsInNjb3BlIjoiZnVsbCIsInNldHRpbmdzUG9saWN5IjoiZGV2aWNlLWxvY2FsLWFpLXYxIiwiY2hlY2tzdW0iOnsiYWxnb3JpdGhtIjoic2hhMjU2IiwiZm9vdGVyQnl0ZXMiOjMyfSwiZGF0YWJhc2UiOnsiZW5jb2RpbmciOiJ6aGl5dS1kYi1qc29uLXYxIiwiYnl0ZUxlbmd0aCI6NDczNiwicm93Q291bnRzIjp7InByb2plY3RzIjoxLCJjaGFwdGVycyI6MSwidGFza19wb2ludHMiOjIsInNvdXJjZXMiOjEsImRlY2tzIjoxLCJjYXJkcyI6MSwicXVpenplcyI6MSwicXVpel9xdWVzdGlvbnMiOjEsInF1aXpfc3VibWlzc2lvbnMiOjAsImNvbnZlcnNhdGlvbnMiOjAsIm1lc3NhZ2VzIjowLCJhbm5vdGF0aW9ucyI6MCwic2V0dGluZ3MiOjAsInNjaGVtYV9taWdyYXRpb25zIjo1fX0sImZpbGVzIjpbeyJrZXkiOiJjZDU1Y2E0Mi1mNDJkLTQwZDQtOTEwYS1lNjllMGFiYmM4NDgiLCJzaXplIjowLCJraW5kIjoic291cmNlIn1dLCJmaWxlQnl0ZXMiOjAsIndhcm5pbmdzIjpbXX17InNjaGVtYVZlcnNpb24iOjUsInNjaGVtYUZpbmdlcnByaW50IjoiMjc1OTY1ZTNkOTE4ZmRkNmQ2OGZmMTIyYzU3ZTgwNjhmZWUyZDY2MzRlZWU1MzhhNWI1ZTUyM2E4MWRjMDEzNSIsInRhYmxlcyI6W3sibmFtZSI6InByb2plY3RzIiwiY29sdW1ucyI6WyJpZCIsInRpdGxlIiwicGVybWlzc2lvbl9tb2RlIiwiY3JlYXRlZF9hdCIsInVwZGF0ZWRfYXQiLCJhaV91bmRvX21lc3NhZ2VfaWQiXSwicm93cyI6W1siYWU5Mjc1ZmMtMzIzYy00Y2U1LTkyZTAtZjcyZTgwNzMwNWI0Iiwi5aSH5Lu95oGi5aSN6aqM5pS2IiwiY29uZmlybSIsWyJpbnQiLCIxNzk3NjY0MDI1Nzg0Il0sWyJpbnQiLCIxNzk3NjY0MDI1Nzg0Il0sbnVsbF1dfSx7Im5hbWUiOiJjaGFwdGVycyIsImNvbHVtbnMiOlsiaWQiLCJwcm9qZWN0X2lkIiwicGFyZW50X2lkIiwidGl0bGUiLCJzb3J0X29yZGVyIiwiY3JlYXRlZF9hdCIsInVwZGF0ZWRfYXQiXSwicm93cyI6W1siYjIzYTI1NWEtZTE2NS00ZDFjLWI2ODItYWIzODYyYmIxZDZjIiwiYWU5Mjc1ZmMtMzIzYy00Y2U1LTkyZTAtZjcyZTgwNzMwNWI0IixudWxsLCLnrKzkuIDnq6Ag5aSH5Lu96aqM5pS2IixbImludCIsIjEiXSxbImludCIsIjE3OTc2NjQwMjczNDIiXSxbImludCIsIjE3OTc2NjQwMjczNDIiXV1dfSx7Im5hbWUiOiJ0YXNrX3BvaW50cyIsImNvbHVtbnMiOlsiaWQiLCJwcm9qZWN0X2lkIiwiY2hhcHRlcl9pZCIsInRpdGxlIiwidGFza190eXBlIiwic291cmNlX2lkIiwibWF0ZXJpYWxfanNvbiIsImNvbXBsZXRlZCIsImNvbXBsZXRlZF9hdCIsInNvcnRfb3JkZXIiLCJjcmVhdGVkX2F0IiwidXBkYXRlZF9hdCJdLCJyb3dzIjpbWyI3ZDZjOTA1YS1kNDk4LTQyZTktYTcyMi0zYThmMjg1MDNkNzMiLCJhZTkyNzVmYy0zMjNjLTRjZTUtOTJlMC1mNzJlODA3MzA1YjQiLCJiMjNhMjU1YS1lMTY1LTRkMWMtYjY4Mi1hYjM4NjJiYjFkNmMiLCLlpIfku73lsI/mtYsiLCJxdWl6IixudWxsLG51bGwsWyJpbnQiLCIwIl0sbnVsbCxbImludCIsIjIiXSxbImludCIsIjE3OTc2NjQwMjg0OTUiXSxbImludCIsIjE3OTc2NjQwMjg0OTUiXV0sWyJhNjExMjM0Mi1jNGI0LTQ4MGYtYWI0MS01ODM2MDdkMWY1ZTkiLCJhZTkyNzVmYy0zMjNjLTRjZTUtOTJlMC1mNzJlODA3MzA1YjQiLCJiMjNhMjU1YS1lMTY1LTRkMWMtYjY4Mi1hYjM4NjJiYjFkNmMiLCLlpIfku73niYznu4QiLCJkZWNrIixudWxsLG51bGwsWyJpbnQiLCIwIl0sbnVsbCxbImludCIsIjEiXSxbImludCIsIjE3OTc2NjQwMjc5ODUiXSxbImludCIsIjE3OTc2NjQwMjc5ODUiXV1dfSx7Im5hbWUiOiJzb3VyY2VzIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJ0aXRsZSIsImtpbmQiLCJmaWxlbmFtZSIsInNpemVfYnl0ZXMiLCJ0aHVtYl9zdGF0ZSIsInRodW1iX2J5dGVzIiwicG9zaXRpb24iLCJwZXJjZW50IiwibWV0YV9qc29uIiwiY3JlYXRlZF9hdCIsInVwZGF0ZWRfYXQiLCJzdWJ0aXRsZXNfanNvbiJdLCJyb3dzIjpbWyJjZDU1Y2E0Mi1mNDJkLTQwZDQtOTEwYS1lNjllMGFiYmM4NDgiLCJhZTkyNzVmYy0zMjNjLTRjZTUtOTJlMC1mNzJlODA3MzA1YjQiLCLlpIfku73pqozmlLYucGRmIiwicGRmIiwi5aSH5Lu96aqM5pS2LnBkZiIsWyJpbnQiLCIwIl0sbnVsbCxbImludCIsIjAiXSxudWxsLFsicmVhbCIsMF0sIntcInBhZ2VzXCI6MyxcImF1dGhvclwiOlwiXCIsXCJkZXNjcmlwdGlvblwiOlwiXCJ9IixbImludCIsIjE3OTc2NjQwMjY0MjMiXSxbImludCIsIjE3OTc2NjQwMjY0MjMiXSxudWxsXV19LHsibmFtZSI6ImRlY2tzIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJ0YXNrX3BvaW50X2lkIiwidGl0bGUiLCJjcmVhdGVkX2F0IiwidXBkYXRlZF9hdCJdLCJyb3dzIjpbWyIxMWRkOTBiMy0yYzdmLTRiOTUtYTI2MC05OGQ5MDI5OGM4N2IiLCJhZTkyNzVmYy0zMjNjLTRjZTUtOTJlMC1mNzJlODA3MzA1YjQiLCJhNjExMjM0Mi1jNGI0LTQ4MGYtYWI0MS01ODM2MDdkMWY1ZTkiLCLlpIfku73niYznu4QiLFsiaW50IiwiMTc5NzY2NDAyNzk4NSJdLFsiaW50IiwiMTc5NzY2NDAyOTQxMiJdXV19LHsibmFtZSI6ImNhcmRzIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJkZWNrX2lkIiwiZnJvbnQiLCJiYWNrIiwiYmFzaXMiLCJzdXNwZW5kZWQiLCJkdWVfYXQiLCJyZXBzIiwibGFwc2VzIiwic3RhdGVfanNvbiIsImxvZ3NfanNvbiIsImNyZWF0ZWRfYXQiLCJ1cGRhdGVkX2F0IiwiYW5raV9rZXkiLCJ0YWdzX2pzb24iLCJzb3VyY2VfYW5ub3RhdGlvbl9pZCJdLCJyb3dzIjpbWyJlOWVlNmIyOS0xZGE1LTQwZTYtYWU4Yi1iZDU3YzE0MzQzNDEiLCJhZTkyNzVmYy0zMjNjLTRjZTUtOTJlMC1mNzJlODA3MzA1YjQiLCIxMWRkOTBiMy0yYzdmLTRiOTUtYTI2MC05OGQ5MDI5OGM4N2IiLCLlr7zlh7rnmoTpl67popjmraPpnaLvvJrlk6rkuKrlpIfku73ljIXlkKvlj5fnrqHmlofku7bvvJ8iLCLlr7zlh7rnmoTpl67popjog4zpnaLvvJrmlbTlupPlpIfku73lkIzml7bljIXlkKvmlbDmja7lupPkuI7lj5fnrqHotYTmlpnjgIHlsIHpnaLjgIIiLG51bGwsWyJpbnQiLCIwIl0sWyJpbnQiLCIxNzk3NjY0MDI5NDEyIl0sWyJpbnQiLCIwIl0sWyJpbnQiLCIwIl0sIntcImR1ZVwiOlwiMjAyNi0xMi0xOVQwNzowNzowOS40MTJaXCIsXCJzdGFiaWxpdHlcIjowLFwiZGlmZmljdWx0eVwiOjAsXCJlbGFwc2VkX2RheXNcIjowLFwic2NoZWR1bGVkX2RheXNcIjowLFwicmVwc1wiOjAsXCJsYXBzZXNcIjowLFwibGVhcm5pbmdfc3RlcHNcIjowLFwic3RhdGVcIjowfSIsIltdIixbImludCIsIjE3OTc2NjQwMjk0MTIiXSxbImludCIsIjE3OTc2NjQwMjk0MTIiXSxudWxsLG51bGwsbnVsbF1dfSx7Im5hbWUiOiJxdWl6emVzIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJ0YXNrX3BvaW50X2lkIiwidGl0bGUiLCJhdHRlbXB0X2NvdW50IiwiY3JlYXRlZF9hdCIsInVwZGF0ZWRfYXQiXSwicm93cyI6W1siN2M2MWY2ZjMtNzI3MC00NzJjLWFlM2ItMzVjNDE4MzhmNDFlIiwiYWU5Mjc1ZmMtMzIzYy00Y2U1LTkyZTAtZjcyZTgwNzMwNWI0IiwiN2Q2YzkwNWEtZDQ5OC00MmU5LWE3MjItM2E4ZjI4NTAzZDczIiwi5aSH5Lu95bCP5rWLIixbImludCIsIjAiXSxbImludCIsIjE3OTc2NjQwMjg0OTUiXSxbImludCIsIjE3OTc2NjQwMjg0OTUiXV1dfSx7Im5hbWUiOiJxdWl6X3F1ZXN0aW9ucyIsImNvbHVtbnMiOlsiaWQiLCJwcm9qZWN0X2lkIiwicXVpel9pZCIsInNvcnRfb3JkZXIiLCJxdWVzdGlvbl90eXBlIiwicHJvbXB0Iiwib3B0aW9uc19qc29uIiwiYW5zd2VyX2pzb24iLCJleHBsYW5hdGlvbiIsImNyZWF0ZWRfYXQiLCJ1cGRhdGVkX2F0Il0sInJvd3MiOltbIjhlZWE4OWRlLWIzNmQtNDQxOS04MjlmLWE4MjQ0ZmNlNzEwZCIsImFlOTI3NWZjLTMyM2MtNGNlNS05MmUwLWY3MmU4MDczMDViNCIsIjdjNjFmNmYzLTcyNzAtNDcyYy1hZTNiLTM1YzQxODM4ZjQxZSIsWyJpbnQiLCIxIl0sInNpbmdsZSIsIuaBouWkjeWJjeW/hemhu+WFiOWujOaIkOWTquS4gOatpe+8nyIsIltcIuebtOaOpeimhueblu+8jOS4jeagoemqjOW9kuaho1wiLFwi5YWI5a6M5pW05qCh6aqM5bm25pqC5a2Y77yM5YaN55Sx55So5oi356Gu6K6k6KaG55uWXCJdIiwiWzFdIiwi5a+85YWl6Zi25q615Y+q5qCh6aqM5ZKM5pqC5a2Y77yM56Gu6K6k5ZCO5omN5o+Q5Lqk5bm25a6J6KOF5Y+X566h5paH5Lu244CCIixbImludCIsIjE3OTc2NjQwMzAzOTIiXSxbImludCIsIjE3OTc2NjQwMzAzOTIiXV1dfSx7Im5hbWUiOiJxdWl6X3N1Ym1pc3Npb25zIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJxdWl6X2lkIiwic3VibWl0dGVkX2F0Iiwic2NvcmUiLCJ0b3RhbF9xdWVzdGlvbnMiLCJhbnN3ZXJzX2pzb24iXSwicm93cyI6W119LHsibmFtZSI6ImNvbnZlcnNhdGlvbnMiLCJjb2x1bW5zIjpbImlkIiwicHJvamVjdF9pZCIsInRpdGxlIiwiY3JlYXRlZF9hdCIsInVwZGF0ZWRfYXQiXSwicm93cyI6W119LHsibmFtZSI6Im1lc3NhZ2VzIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJjb252ZXJzYXRpb25faWQiLCJzZXEiLCJyb2xlIiwiY29udGVudCIsIm1ldGFfanNvbiIsImNyZWF0ZWRfYXQiXSwicm93cyI6W119LHsibmFtZSI6ImFubm90YXRpb25zIiwiY29sdW1ucyI6WyJpZCIsInByb2plY3RfaWQiLCJzb3VyY2VfaWQiLCJraW5kIiwibG9jYXRvciIsInF1b3RlIiwibm90ZSIsImNvbG9yIiwiY3JlYXRlZF9hdCIsInVwZGF0ZWRfYXQiXSwicm93cyI6W119LHsibmFtZSI6InNldHRpbmdzIiwiY29sdW1ucyI6WyJrZXkiLCJ2YWx1ZV9qc29uIiwidXBkYXRlZF9hdCJdLCJyb3dzIjpbXX0seyJuYW1lIjoic2NoZW1hX21pZ3JhdGlvbnMiLCJjb2x1bW5zIjpbInZlcnNpb24iLCJuYW1lIiwiYXBwbGllZF9hdCJdLCJyb3dzIjpbW1siaW50IiwiMSJdLCJpbml0aWFsX3Byb2plY3Rfc2NoZW1hIixbImludCIsIjE3OTc2NjQwMjQ4NDciXV0sW1siaW50IiwiMiJdLCJhZGRfY2FyZF9hbmtpX2ZpZWxkcyIsWyJpbnQiLCIxNzk3NjY0MDI0ODk4Il1dLFtbImludCIsIjMiXSwiYWRkX3NvdXJjZV9zdWJ0aXRsZXMiLFsiaW50IiwiMTc5NzY2NDAyNDkwMyJdXSxbWyJpbnQiLCI0Il0sImFkZF9sYXRlc3RfYWlfdW5kb19tZXNzYWdlIixbImludCIsIjE3OTc2NjQwMjQ5MDgiXV0sW1siaW50IiwiNSJdLCJsaW5rX2NhcmRzX3RvX3NvdXJjZV9hbm5vdGF0aW9ucyIsWyJpbnQiLCIxNzk3NjY0MDI0OTEzIl1dXX1dfXTT5eBERudImQH4DkCYzWig+IPgFHFERO671UOdxlav';

const rootDir = fileURLToPath(new URL('../../../', import.meta.url));
const artifactsDir = join(rootDir, '.artifacts');
const origin = (
  process.env.ZHIYU_WEB_ORIGIN
  ?? process.env.ZHIYU_URL
  ?? 'http://127.0.0.1:3217'
).replace(/\/+$/, '');
const rootPackage = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8'));
const appVersion = rootPackage.version;
const SECRET_SENTINEL = 'zhiyu-smoke-secret-key-SENTINEL-94731';
const CARD_FRONT = '导出的问题正面：哪个备份包含受管文件？';
const CARD_BACK = '导出的问题背面：整库备份同时包含数据库与受管资料、封面。';
const QUIZ_PROMPT = '恢复前必须先完成哪一步？';
const INITIAL_APPEARANCE = JSON.stringify({ version: 2, style: 'winui', theme: 'dark', motion: 'standard' });
const TEXT_ZOOM_CSS =
  ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;'
  + '--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;'
  + '--font-size-section:40px;--line-height-section:56px;--font-size-page-title:48px;--line-height-page-title:64px;}';

await mkdir(artifactsDir, { recursive: true });

function installHooks() {
  const hooks = {
    counts: {},
    delayOnce: null,
    failOnce: null,
    failMessage: '',
    lastAiSettings: null,
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.delayOnce && hooks.delayOnce.operation === operation) {
        const ms = hooks.delayOnce.ms;
        hooks.delayOnce = null;
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage || 'simulated repository failure');
      }
      return undefined;
    },
    after(operation, _args, result) {
      if (operation === 'getAiSettings') hooks.lastAiSettings = result;
    },
  };
  window.__zhiyuRepositoryHooks = hooks;
  window.__zhiyuBackupTestHooks = {
    exportCleanupDelayMs: 1500,
    exportStaleAgeMs: 500,
    beforeInstall() {
      let fail = false;
      try {
        const pending = sessionStorage.getItem('zhiyu:backup-smoke-install-fail');
        if (pending) {
          fail = true;
          const remaining = Number(pending);
          if (Number.isFinite(remaining) && remaining > 1) {
            sessionStorage.setItem('zhiyu:backup-smoke-install-fail', String(remaining - 1));
          } else {
            sessionStorage.removeItem('zhiyu:backup-smoke-install-fail');
          }
        }
      } catch {
        // Session storage is available in the secure loopback test origin.
      }
      if (fail) throw new Error('simulated one-shot install failure');
    },
  };
}

function buildPdf(pages) {
  const escape = (value) => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((text, index) => {
    const contentId = 5 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const stream = `BT /F1 12 Tf 72 720 Td (${escape(text)}) Tj ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseArchive(buffer, label) {
  assert.ok(buffer.length >= 12 + 2 + 32, `${label}: archive is too short`);
  assert.equal(buffer.subarray(0, 4).toString('ascii'), 'ZYBK', `${label}: magic prefix`);
  assert.equal(buffer.readUInt16LE(4), 1, `${label}: container version`);
  assert.equal(buffer.readUInt16LE(6), 0, `${label}: flags`);
  const manifestLength = buffer.readUInt32LE(8);
  const manifestEnd = 12 + manifestLength;
  assert.ok(manifestEnd + 32 <= buffer.length, `${label}: manifest boundary`);
  const manifest = JSON.parse(buffer.subarray(12, manifestEnd).toString('utf8'));
  const dbLength = manifest.database.byteLength;
  const dbEnd = manifestEnd + dbLength;
  assert.ok(dbEnd + 32 <= buffer.length, `${label}: database boundary`);
  const database = JSON.parse(buffer.subarray(manifestEnd, dbEnd).toString('utf8'));
  assert.equal(
    dbEnd + manifest.fileBytes + 32,
    buffer.length,
    `${label}: no trailing bytes and exact declared lengths`,
  );
  const footer = buffer.subarray(buffer.length - 32);
  const computed = createHash('sha256').update(buffer.subarray(0, buffer.length - 32)).digest();
  assert.deepEqual(footer, computed, `${label}: independently recomputed SHA-256 footer`);

  assert.equal(manifest.format, 'zhiyu-backup');
  assert.equal(manifest.version, 1);
  assert.equal(manifest.scope, 'full');
  assert.equal(manifest.schemaVersion, 5);
  assert.equal(manifest.settingsPolicy, 'device-local-ai-v1');
  assert.equal(manifest.appVersion, appVersion);
  assert.equal(manifest.checksum.algorithm, 'sha256');
  assert.equal(manifest.checksum.footerBytes, 32);
  assert.equal(manifest.database.encoding, 'zhiyu-db-json-v1');
  assert.equal(manifest.database.byteLength, dbLength);

  const tables = Object.fromEntries(database.tables.map((table) => [table.name, table]));
  assert.equal(Object.keys(tables).length, 14);
  for (const table of database.tables) {
    assert.equal(
      manifest.database.rowCounts[table.name],
      table.rows.length,
      `${label}: rowCounts.${table.name}`,
    );
  }
  const files = new Map();
  let cursor = dbEnd;
  let fileTotal = 0;
  for (const entry of manifest.files) {
    const bytes = buffer.subarray(cursor, cursor + entry.size);
    assert.equal(bytes.length, entry.size, `${label}: file ${entry.key} length`);
    files.set(entry.key, bytes);
    cursor += entry.size;
    fileTotal += entry.size;
  }
  assert.equal(fileTotal, manifest.fileBytes);
  assert.equal(cursor, dbEnd + manifest.fileBytes);
  const settingsTable = tables.settings;
  const keyIndex = settingsTable.columns.indexOf('key');
  const settingKeys = settingsTable.rows.map((row) => row[keyIndex]);
  assert.equal(settingKeys.includes('ai-providers'), false, `${label}: local AI row excluded`);
  assert.equal(settingKeys.includes('__zhiyu_restore__'), false, `${label}: marker excluded`);
  return { manifest, database, tables, files, archiveSize: buffer.length };
}

async function workState(page) {
  return page.evaluate(async () => {
    const tokens = [];
    const exports = [];
    let work;
    try {
      const root = await navigator.storage.getDirectory();
      work = await root.getDirectoryHandle('zhiyu-backup-work');
    } catch {
      return { tokens, exports };
    }
    for await (const [name, handle] of work) {
      if (handle.kind !== 'directory') continue;
      if (name === 'exports') {
        for await (const [fileName, fileHandle] of handle) {
          if (fileHandle.kind === 'file') exports.push(fileName);
        }
        continue;
      }
      let sealed = false;
      try {
        await handle.getFileHandle('sealed.json');
        sealed = true;
      } catch {
        // Not every draft staging directory is sealed.
      }
      tokens.push({ name, sealed });
    }
    return { tokens, exports };
  });
}

async function liveManagedSnapshot(page) {
  return page.evaluate(async () => {
    const out = {};
    const root = await navigator.storage.getDirectory();
    let filesRoot;
    try {
      filesRoot = await root.getDirectoryHandle('zhiyu-files');
    } catch {
      return out;
    }
    for (const [dirName, prefix] of [['sources', ''], ['covers', 'thumb:']]) {
      let dir;
      try {
        dir = await filesRoot.getDirectoryHandle(dirName);
      } catch {
        continue;
      }
      for await (const [name, handle] of dir) {
        if (handle.kind !== 'file') continue;
        const buffer = await (await handle.getFile()).arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', buffer);
        const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        out[`${prefix}${name}`] = { size: buffer.byteLength, sha256: hex };
      }
    }
    return out;
  });
}

async function writeOpfsFile(page, parts, content) {
  await page.evaluate(async ({ segments, text }) => {
    let dir = await navigator.storage.getDirectory();
    for (const segment of segments.slice(0, -1)) {
      dir = await dir.getDirectoryHandle(segment, { create: true });
    }
    const handle = await dir.getFileHandle(segments[segments.length - 1], { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
  }, { segments: parts, text: content });
}

async function readOpfsFile(page, parts) {
  return page.evaluate(async (segments) => {
    try {
      let dir = await navigator.storage.getDirectory();
      for (const segment of segments.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(segment);
      }
      const handle = await dir.getFileHandle(segments[segments.length - 1]);
      return await (await handle.getFile()).text();
    } catch {
      return null;
    }
  }, parts);
}

async function waitForNoTokens(page) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const state = await workState(page);
    if (state.tokens.length === 0) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`staging tokens were not cleaned: ${JSON.stringify(await workState(page))}`);
}

async function waitForNoExports(page) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const state = await workState(page);
    if (state.exports.length === 0) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`export temp files were not cleaned: ${JSON.stringify(await workState(page))}`);
}

async function assertRestoredNoticeInViewport(page, label) {
  const notice = page.locator('[data-backup-restored-notice]');
  await notice.waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-backup-restored-notice]');
    if (!node) return false;
    const rect = node.getBoundingClientRect();
    return rect.top >= 0
      && rect.bottom <= window.innerHeight
      && rect.left >= 0
      && rect.right <= window.innerWidth
      && document.activeElement === node;
  }, null, { timeout: 10000 });
  const measured = await notice.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const x = (rect.left + rect.right) / 2;
    const y = (rect.top + rect.bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scrollY: window.scrollY,
      active: document.activeElement === node,
      hitInside: hit === node || Boolean(hit && node.contains(hit)),
      role: node.getAttribute('role'),
      text: node.textContent?.trim(),
    };
  });
  assert.equal(measured.role, 'status', `${label}: restored notice role`);
  assert.equal(measured.active, true, `${label}: restored notice receives focus`);
  assert.equal(measured.hitInside, true, `${label}: restored notice is topmost at its center`);
  assert.ok(measured.top >= 0 && measured.bottom <= measured.viewportHeight, `${label}: restored notice vertical viewport rect ${JSON.stringify(measured)}`);
  assert.ok(measured.left >= 0 && measured.right <= measured.viewportWidth, `${label}: restored notice horizontal viewport rect ${JSON.stringify(measured)}`);
  assert.equal(measured.text, '已从备份恢复，当前页面已重新加载。');
  return measured;
}

async function agePendingStagingManifest(page, timestamp) {
  await page.evaluate(async (oldTime) => {
    const root = await navigator.storage.getDirectory();
    const work = await root.getDirectoryHandle('zhiyu-backup-work');
    for await (const [name, handle] of work) {
      if (handle.kind !== 'directory' || name === 'exports') continue;
      let sealedHandle;
      try {
        sealedHandle = await handle.getFileHandle('sealed.json');
      } catch {
        continue;
      }
      const parsed = JSON.parse(await (await sealedHandle.getFile()).text());
      if (parsed?.format !== 'zhiyu-backup-staging' || !Array.isArray(parsed.entries)) continue;
      const aged = {
        format: 'zhiyu-backup-staging',
        version: 2,
        createdAt: oldTime,
        sealedAt: oldTime,
        entries: parsed.entries,
      };
      const writable = await sealedHandle.createWritable();
      await writable.write(JSON.stringify(aged));
      await writable.close();
    }
  }, timestamp);
}

async function installSyntheticWorkItems(page, items) {
  await page.evaluate(async (specs) => {
    const root = await navigator.storage.getDirectory();
    const work = await root.getDirectoryHandle('zhiyu-backup-work', { create: true });
    for (const spec of specs) {
      let dir = work;
      for (const segment of spec.path.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(segment, { create: true });
      }
      if (spec.directory) {
        await dir.getDirectoryHandle(spec.path[spec.path.length - 1], { create: true });
        continue;
      }
      const handle = await dir.getFileHandle(spec.path[spec.path.length - 1], { create: true });
      const writable = await handle.createWritable();
      await writable.write(spec.content);
      await writable.close();
    }
  }, items);
}

async function removeWorkEntries(page, names) {
  await page.evaluate(async (targets) => {
    const root = await navigator.storage.getDirectory();
    const work = await root.getDirectoryHandle('zhiyu-backup-work');
    for (const name of targets) {
      try {
        await work.removeEntry(name, { recursive: true });
      } catch {
        // Already swept.
      }
    }
  }, names);
}

const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    acceptDownloads: true,
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  const errors = [];
  const downloads = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('download', (download) => downloads.push(download));

  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const storageHeading = () => heading('本地存储概览');
  const backupCard = () => page.locator('[data-backup-card]');
  const backupInput = () => page.locator('#storage-backup-import-input');
  const restoreDialog = () => page.getByRole('dialog', { name: '从备份恢复' });
  const acknowledge = () => restoreDialog().getByLabel('我已知晓，将用此备份覆盖当前数据');

  async function createProject(title) {
    await button('新建项目').click();
    const dialog = page.getByRole('dialog', { name: '新建项目' });
    await dialog.getByLabel('项目名称').fill(title);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await heading(title).waitFor();
  }

  async function expectRootTitles(active, absent = []) {
    await page.goto(origin);
    await heading(active).waitFor();
    for (const title of absent) {
      assert.equal(await heading(title).count(), 0, `root should not contain project ${title}`);
    }
  }

  // -------------------------------------------------------------------
  // 1. Clean isolated context: seed real project/source/cover/card/quiz/AI.
  // -------------------------------------------------------------------
  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await page.evaluate((value) => localStorage.setItem('zhiyu:appearance', value), INITIAL_APPEARANCE);
  await page.reload();
  await page.getByText('暂无项目', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'winui');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');

  await createProject('备份恢复验收');
  await button('备份恢复验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const originalProjectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);

  // Real PDF import -> real cover generation.
  await button('导入资料').click();
  await page.waitForURL(new RegExp(`/project/${originalProjectId}/sources$`));
  const pdfBuffer = buildPdf([
    'Zhiyu backup smoke source page one.',
    'The archive contains managed source bytes and cover bytes.',
    'This third page also proves the imported source is a real PDF.',
  ]);
  await page.locator('#source-import-input').setInputFiles({
    name: '备份验收.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuffer,
  });
  const sourceRow = page.locator('.source-row').filter({ has: page.getByText('备份验收.pdf', { exact: true }) });
  await sourceRow.waitFor({ timeout: 25000 });
  await sourceRow.locator('.source-cover-ready img').waitFor({ timeout: 30000 });

  // Chapter, deck task, quiz task, real card and real quiz question.
  await tab('目录').click();
  await button('新建章节').click();
  let dialog = page.getByRole('dialog', { name: '新建章节' });
  await dialog.getByLabel('章节名称').fill('第一章 备份验收');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  async function addTask(kind, title) {
    await button('添加任务点').click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    await taskDialog
      .getByRole('radio', { name: kind === 'deck' ? /牌组任务点/ : /测验任务点/ })
      .check();
    await taskDialog.getByLabel(kind === 'deck' ? '牌组名称' : '测验名称').fill(title);
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
  }
  await addTask('deck', '备份牌组');
  await addTask('quiz', '备份小测');

  await tab('更多').click();
  await page.locator('[data-entry="cards"]').click();
  await page.waitForURL(/\/cards$/);
  await button('新增卡片').click();
  dialog = page.getByRole('dialog', { name: '新增卡片' });
  await dialog.getByLabel('正面', { exact: true }).fill(CARD_FRONT);
  await dialog.getByLabel('背面', { exact: true }).fill(CARD_BACK);
  await dialog.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText(CARD_FRONT, { exact: true }).waitFor();

  await tab('更多').click();
  await page.locator('[data-entry="quizzes"]').click();
  await page.waitForURL(/\/quizzes$/);
  const quizCard = page.locator('.quiz-card').filter({ has: heading('备份小测') });
  await quizCard.waitFor();
  await quizCard.getByRole('button', { name: '添加题目', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '新增题目' });
  await dialog.getByLabel('题型', { exact: true }).selectOption('single');
  await dialog.getByLabel('题干', { exact: true }).fill(QUIZ_PROMPT);
  await dialog.getByLabel('选项 A', { exact: true }).fill('直接覆盖，不校验归档');
  await dialog.getByLabel('选项 B', { exact: true }).fill('先完整校验并暂存，再由用户确认覆盖');
  await dialog.getByRole('radio', { name: '正确答案 B', exact: true }).check();
  await dialog.getByLabel('解析', { exact: true }).fill('导入阶段只校验和暂存，确认后才提交并安装受管文件。');
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await quizCard.getByText('1 道题 · 单选 1', { exact: true }).waitFor();

  // Local device AI config with a secret that must never enter the archive.
  await page.goto(`${origin}/settings/models`);
  await heading('模型接口').waitFor();
  await button('添加接口').click();
  const providerDialog = page.getByRole('dialog', { name: '添加模型接口' });
  await providerDialog.getByLabel('接口名称').fill('本机验收模型');
  await providerDialog.getByLabel('厂商类型').selectOption('openai');
  await providerDialog.getByLabel('基础地址').fill('http://127.0.0.1:9/v1');
  await providerDialog.getByLabel('模型名称').fill('smoke-model');
  await providerDialog.getByLabel('API 密钥').fill(SECRET_SENTINEL);
  await providerDialog.getByRole('button', { name: '添加接口', exact: true }).click();
  await providerDialog.waitFor({ state: 'hidden' });
  const providerItem = page.getByRole('listitem', { name: '模型接口「本机验收模型」' });
  await providerItem.waitFor();
  assert.match(await providerItem.innerText(), /密钥已保存/);
  assert.equal((await page.locator('body').innerText()).includes(SECRET_SENTINEL), false);

  // Top-level extra file must survive restore untouched and is not part of the ledger.
  await writeOpfsFile(page, ['zhiyu-files', 'keep-me.txt'], 'top-level-extra-preserved');

  // -------------------------------------------------------------------
  // 2. Export through the real UI + real browser download; independent
  //    Node SHA-256/container/ledger verification and no-secret scan.
  // -------------------------------------------------------------------
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  await heading('整库备份与恢复').waitFor();
  const scopeText = await backupCard().innerText();
  assert.match(scopeText, /已保存的学习数据/);
  assert.match(scopeText, /受管资料与封面/);
  assert.match(scopeText, /摘录/);
  assert.match(scopeText, /AI 对话文本/);
  assert.match(scopeText, /未加密、未压缩/);
  assert.match(scopeText, /不包含模型接口或密钥与本机外观/);
  assert.match(scopeText, /不备份来源之外顶层 extra 文件/);
  assert.match(scopeText, /应用不知道最终保存位置/);
  assert.equal(await backupInput().getAttribute('type'), 'file');
  assert.ok((await backupInput().getAttribute('accept')).includes('.zybk'));
  assert.equal(await backupInput().isVisible(), false, 'native file input is hidden behind a real labeled button');
  const exportButton = button('导出整库备份');
  const pickerButton = button('选择备份文件');
  const refreshButton = button('刷新统计');
  const cleanupButton = button('清理残留');
  for (const control of [exportButton, pickerButton]) {
    const box = await control.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, 'backup control hit target >= 44px');
  }
  assert.equal(await backupCard().locator('.ui-button-primary').count(), 0);

  await page.evaluate(() => {
    window.__zhiyuRepositoryHooks.delayOnce = { operation: 'exportBackup', ms: 700 };
  });
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await exportButton.click();
  await page.waitForFunction(() =>
    document.querySelector('[data-backup-card] .ui-button.is-busy')
      ?.textContent?.includes('正在生成备份'));
  assert.equal(await exportButton.isDisabled(), true, 'export busy disables export button');
  assert.equal(await pickerButton.isDisabled(), true, 'export busy disables import picker');
  assert.equal(await refreshButton.isDisabled(), true, 'export busy disables refresh');
  if (await cleanupButton.count()) {
    assert.equal(await cleanupButton.isDisabled(), true, 'export busy disables cleanup');
  }
  await page.evaluate(() => {
    const busy = document.querySelector('[data-backup-card] .ui-button.is-busy');
    busy?.click();
    busy?.click();
  });
  const download = await downloadPromise;
  const exportFilename = download.suggestedFilename();
  assert.match(exportFilename, /^zhiyu-backup-\d{8}-\d{6}\.zybk$/);
  const archivePath = join(artifactsDir, 'backup-smoke-export.zybk');
  const selectedArchiveName = basename(archivePath);
  await download.saveAs(archivePath);
  await page.locator('[data-backup-export-status]').waitFor();
  const exportStatus = await page.locator('[data-backup-export-status]').innerText();
  assert.match(exportStatus, /已发起下载/);
  assert.ok(exportStatus.includes(exportFilename));
  assert.match(exportStatus, /个受管文件/);
  assert.equal(await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.exportBackup), 1);
  assert.equal(downloads.length, 1, 'busy ref prevented a duplicate download');
  await waitForNoExports(page);
  const exportWork = await workState(page);
  assert.deepEqual(exportWork.exports, [], 'export temp archive discarded after download starts');
  assert.deepEqual(exportWork.tokens, []);

  const archiveBuffer = await readFile(archivePath);
  assert.equal(archiveBuffer.includes(Buffer.from(SECRET_SENTINEL)), false, 'secret key literal never in archive');
  assert.equal(archiveBuffer.includes(Buffer.from('ai-providers')), false, 'AI settings row absent from archive');
  const parsed = parseArchive(archiveBuffer, 'exported archive');
  assert.ok(archiveBuffer.length > parsed.manifest.fileBytes + parsed.manifest.database.byteLength);
  const sourceEntries = parsed.manifest.files.filter((entry) => entry.kind === 'source');
  const coverEntries = parsed.manifest.files.filter((entry) => entry.kind === 'cover');
  assert.equal(sourceEntries.length, 1, 'one managed source in archive');
  assert.ok(coverEntries.length >= 1, 'one ready cover in archive');
  assert.ok(sourceEntries[0].size > 0);
  assert.ok(coverEntries.every((entry) => entry.size > 0 && entry.key.startsWith('thumb:')));
  assert.deepEqual(
    Buffer.from(parsed.files.get(sourceEntries[0].key)),
    pdfBuffer,
    'archived source bytes equal the real imported PDF bytes',
  );
  assert.equal(parsed.manifest.database.rowCounts.projects, 1);
  assert.equal(parsed.manifest.database.rowCounts.chapters, 1);
  assert.equal(parsed.manifest.database.rowCounts.sources, 1);
  assert.equal(parsed.manifest.database.rowCounts.decks, 1);
  assert.equal(parsed.manifest.database.rowCounts.cards, 1);
  assert.equal(parsed.manifest.database.rowCounts.quizzes, 1);
  assert.equal(parsed.manifest.database.rowCounts.quiz_questions, 1);
  const projectsTable = parsed.tables.projects;
  const titleAt = projectsTable.columns.indexOf('title');
  assert.ok(projectsTable.rows.some((row) => row[titleAt] === '备份恢复验收'));
  const cardsTable = parsed.tables.cards;
  const frontAt = cardsTable.columns.indexOf('front');
  assert.ok(cardsTable.rows.some((row) => row[frontAt] === CARD_FRONT));

  const originalLive = await liveManagedSnapshot(page);
  for (const entry of parsed.manifest.files) {
    const actual = originalLive[entry.key];
    assert.ok(actual, `live managed file ${entry.key} exists`);
    assert.equal(actual.size, entry.size);
    assert.equal(actual.sha256, sha256(parsed.files.get(entry.key)), `archive bytes match live ${entry.key}`);
  }

  // -------------------------------------------------------------------
  // 3. Mutate real data after export (create project, delete original)
  //    and add stray live files; invalid archives must leave live untouched.
  // -------------------------------------------------------------------
  await page.goto(origin);
  await heading('备份恢复验收').waitFor();
  await createProject('导出后的改动');
  await page.getByRole('button', { name: '删除 备份恢复验收', exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: '删除项目' });
  await deleteDialog.waitFor();
  await deleteDialog.getByLabel('我已知晓，删除后无法恢复').check();
  await deleteDialog.getByRole('button', { name: '确认删除', exact: true }).click();
  await deleteDialog.waitFor({ state: 'hidden' });
  await heading('导出后的改动').waitFor();
  assert.equal(await heading('备份恢复验收').count(), 0);
  const modifiedLive = await liveManagedSnapshot(page);
  assert.equal(Boolean(modifiedLive[sourceEntries[0].key]), false, 'deleting original project removed its live source');
  await writeOpfsFile(page, ['zhiyu-files', 'sources', 'stray-live-source'], 'stale-source');
  await writeOpfsFile(page, ['zhiyu-files', 'covers', 'stray-live-cover'], 'stale-cover');

  const badMagic = join(artifactsDir, 'backup-smoke-bad-magic.zybk');
  const badChecksum = join(artifactsDir, 'backup-smoke-bad-checksum.zybk');
  const badFooter = join(artifactsDir, 'backup-smoke-bad-footer.zybk');
  const badTruncated = join(artifactsDir, 'backup-smoke-bad-truncated.zybk');
  await writeFile(badMagic, Buffer.alloc(160, 0x78));
  const flipped = Buffer.from(archiveBuffer);
  flipped[Math.floor(flipped.length / 2)] ^= 0xff;
  await writeFile(badChecksum, flipped);
  const wrongFooter = Buffer.from(archiveBuffer);
  wrongFooter[wrongFooter.length - 1] ^= 0x5a;
  await writeFile(badFooter, wrongFooter);
  await writeFile(badTruncated, archiveBuffer.subarray(0, archiveBuffer.length - 17));

  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  const liveBeforeInvalid = await liveManagedSnapshot(page);
  for (const badPath of [badMagic, badChecksum, badFooter, badTruncated]) {
    const beforeCount = await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.stageBackupArchive || 0);
    await backupInput().setInputFiles(badPath);
    await page.waitForFunction(
      (before) => (window.__zhiyuRepositoryHooks.counts.stageBackupArchive || 0) > before
        && !document.querySelector('[data-backup-card] .ui-button.is-busy'),
      beforeCount,
    );
    const stageAlert = page.locator('[data-backup-stage-error]');
    await stageAlert.waitFor();
    const alertText = await stageAlert.innerText();
    assert.match(alertText, /无法读取|无法导入|无法恢复/);
    assert.equal(/CHECKSUM|INVALID_|TRUNCATED|Error:/.test(alertText), false, 'raw internal cause not leaked');
    assert.equal(await page.locator('[data-backup-preview]').count(), 0);
    assert.equal(await page.locator('dialog.ui-dialog[open]').count(), 0, 'invalid archive never opens confirm');
    assert.equal(await backupInput().evaluate((node) => node.value), '', 'input resets to allow same-file reselect');
    assert.deepEqual(await liveManagedSnapshot(page), liveBeforeInvalid, 'invalid archive leaves live files unchanged');
    await waitForNoTokens(page);
  }

  // BWA-01: the audit's valid-footer zero-byte-source archive must be rejected at stage time.
  const zeroSourcePath = join(artifactsDir, 'backup-smoke-bad-zero-source.zybk');
  await writeFile(zeroSourcePath, Buffer.from(ZERO_SOURCE_BACKUP_BASE64, 'base64'));
  const beforeZeroStage = await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.stageBackupArchive || 0);
  await backupInput().setInputFiles(zeroSourcePath);
  await page.waitForFunction(
    (before) => (window.__zhiyuRepositoryHooks.counts.stageBackupArchive || 0) > before
      && !document.querySelector('[data-backup-card] .ui-button.is-busy'),
    beforeZeroStage,
  );
  const zeroAlert = page.locator('[data-backup-stage-error]');
  await zeroAlert.waitFor();
  await page.waitForFunction(() =>
    document.querySelector('[data-backup-stage-error]')?.textContent?.includes('0 字节'));
  assert.match(await zeroAlert.innerText(), /0 字节的受管文件.*不支持恢复|当前数据未改动/);
  assert.equal(await page.locator('[data-backup-preview]').count(), 0, 'zero-byte archive never reaches preview');
  assert.equal(await page.locator('dialog.ui-dialog[open]').count(), 0);
  assert.equal(await page.locator('[data-backup-restored-notice]').count(), 0);
  assert.deepEqual(await liveManagedSnapshot(page), liveBeforeInvalid, 'zero-byte archive cannot alter live files');
  await waitForNoTokens(page);

  // -------------------------------------------------------------------
  // 4. Valid import: staging busy, honest preview, dialog a11y/Tab,
  //    required acknowledgement, Escape cancel discards staging only.
  // -------------------------------------------------------------------
  await page.evaluate(() => {
    window.__zhiyuRepositoryHooks.delayOnce = { operation: 'stageBackupArchive', ms: 900 };
  });
  const beforeStage = await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.stageBackupArchive || 0);
  await backupInput().setInputFiles(archivePath);
  await page.waitForFunction(
    (before) => (window.__zhiyuRepositoryHooks.counts.stageBackupArchive || 0) > before
      && document.querySelector('[data-backup-card] .ui-button.is-busy')
        ?.textContent?.includes('正在校验备份'),
    beforeStage,
  );
  assert.equal(await exportButton.isDisabled(), true, 'staging busy disables export');
  assert.equal(await pickerButton.isDisabled(), true, 'staging busy disables picker');
  assert.equal(await backupInput().isDisabled(), true, 'staging busy disables file input');
  assert.equal(await refreshButton.isDisabled(), true, 'staging busy disables refresh');
  if (await cleanupButton.count()) assert.equal(await cleanupButton.isDisabled(), true);
  await page.locator('[data-backup-preview="card"]').waitFor({ timeout: 20000 });
  assert.equal(await backupInput().evaluate((node) => node.value), '');
  assert.equal(await page.locator('dialog.ui-dialog[open]').count(), 0, 'successful staging shows preview, not modal');

  const preview = page.locator('[data-backup-preview="card"]');
  assert.equal(await preview.locator('[data-backup-preview-filename]').innerText(), selectedArchiveName);
  const createdLabel = await preview.locator('[data-backup-preview-created]').innerText();
  assert.ok(createdLabel.trim().length > 0 && !createdLabel.includes('时间未知'));
  assert.match(await preview.locator('[data-backup-preview-version]').innerText(), new RegExp(`知屿 ${appVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · schema v5`));
  const previewCounts = await preview.locator('[data-backup-row-count]').evaluateAll((nodes) =>
    Object.fromEntries(nodes.map((node) => [node.getAttribute('data-backup-row-count'), Number(node.textContent)])));
  for (const key of ['projects', 'chapters', 'task_points', 'sources', 'decks', 'cards', 'annotations', 'quizzes', 'quiz_questions', 'quiz_submissions', 'conversations', 'messages', 'settings']) {
    assert.equal(previewCounts[key], parsed.manifest.database.rowCounts[key], `preview rowCount ${key}`);
  }
  assert.equal(previewCounts.projects, 1);
  assert.equal(previewCounts.cards, 1);
  assert.equal(previewCounts.sources, 1);
  assert.equal(previewCounts.quizzes, 1);
  assert.equal(previewCounts.quiz_questions, 1);
  assert.equal(Number(await preview.locator('[data-backup-preview-file-count]').innerText()), parsed.manifest.files.length);
  const previewText = await preview.innerText();
  assert.match(previewText, /未加密、未压缩/);
  assert.match(previewText, /不会合并/);
  assert.match(previewText, /模型接口、密钥和本机外观保留/);
  const stagedWork = await workState(page);
  assert.equal(stagedWork.tokens.length, 1);
  assert.equal(stagedWork.tokens[0].sealed, true);
  assert.deepEqual(await liveManagedSnapshot(page), liveBeforeInvalid, 'staging never changes live files');
  await page.screenshot({ path: join(artifactsDir, 'backup-smoke-preview-1280.png'), fullPage: true });

  await page.getByRole('button', { name: '恢复此备份…', exact: true }).click();
  await restoreDialog().waitFor();
  const dialogA11y = await restoreDialog().evaluate((node) => ({
    modal: node.getAttribute('aria-modal'),
    labelled: node.getAttribute('aria-labelledby'),
    described: node.getAttribute('aria-describedby'),
  }));
  assert.equal(dialogA11y.modal, 'true');
  assert.ok(dialogA11y.labelled && dialogA11y.described);
  assert.ok((await restoreDialog().innerText()).includes('不受信任'));
  assert.ok((await restoreDialog().innerText()).includes('校验只防损坏'));
  assert.ok((await restoreDialog().innerText()).includes('模型接口、密钥与外观会保留在本机'));
  const confirmButton = restoreDialog().getByRole('button', { name: '覆盖并恢复', exact: true });
  assert.equal(await confirmButton.isDisabled(), true, 'confirmation disabled before required checkbox');
  assert.equal(await acknowledge().isChecked(), false);
  await page.waitForFunction(() => {
    const dialog = document.querySelector('dialog[open]');
    return Boolean(
      dialog
      && dialog.contains(document.activeElement)
      && document.activeElement?.hasAttribute('data-autofocus'),
    );
  });
  const tabVisited = [];
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    const active = await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]');
      const element = document.activeElement;
      return {
        inside: Boolean(dialog && element && dialog.contains(element)),
        tag: element?.tagName,
        text: element?.textContent?.trim().slice(0, 24),
        type: element?.getAttribute('type'),
      };
    });
    assert.equal(active.inside, true, 'Tab stays trapped inside restore dialog');
    tabVisited.push(`${active.tag}:${active.type || active.text}`);
  }
  assert.ok(tabVisited.some((item) => item.includes('checkbox')), 'checkbox participates in active focus cycle');
  assert.ok(tabVisited.some((item) => item.includes('BUTTON')), 'buttons participate in active focus cycle');
  await page.keyboard.press('Escape');
  await restoreDialog().waitFor({ state: 'hidden' });
  await waitForNoTokens(page);
  assert.equal(await page.locator('[data-backup-preview]').count(), 0, 'cancel clears preview');
  assert.deepEqual(await liveManagedSnapshot(page), liveBeforeInvalid, 'Escape cancel leaves modified live untouched');
  await expectRootTitles('导出后的改动', ['备份恢复验收']);

  // -------------------------------------------------------------------
  // 5. Real overwrite restore: required ack, busy lock, reload, one-shot
  //    notice, restored bytes/relations, retained local AI key/appearance.
  // -------------------------------------------------------------------
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  await backupInput().setInputFiles(archivePath);
  await page.locator('[data-backup-preview="card"]').waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: '恢复此备份…', exact: true }).click();
  await restoreDialog().waitFor();
  await acknowledge().check();
  assert.equal(await confirmButton.isEnabled(), true);
  await page.evaluate(() => {
    window.__zhiyuRepositoryHooks.delayOnce = { operation: 'restoreBackup', ms: 1200 };
  });
  await confirmButton.click();
  await page.waitForFunction(() =>
    document.querySelector('dialog[open] .ui-button.is-busy')?.getAttribute('aria-busy') === 'true');
  assert.equal(await confirmButton.isDisabled(), true);
  assert.equal(await restoreDialog().getByRole('button', { name: '取消', exact: true }).isDisabled(), true);
  assert.equal(await restoreDialog().getByRole('button', { name: '关闭从备份恢复', exact: true }).isDisabled(), true);
  assert.equal(await acknowledge().isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  assert.equal(await restoreDialog().isVisible(), true, 'Escape is ignored while restore is busy');
  assert.equal(await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.restoreBackup), 1);

  const noticeMetrics1280 = await assertRestoredNoticeInViewport(page, '1280');
  await page.screenshot({ path: join(artifactsDir, 'backup-smoke-restored-1280.png') });
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zhiyu:backup-restore-complete')), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('zhiyu:appearance')), INITIAL_APPEARANCE);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'winui');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await page.locator('dialog.ui-dialog[open]').count(), 0);
  await waitForNoTokens(page);
  assert.deepEqual(await workState(page), { tokens: [], exports: [] });
  assert.deepEqual(await liveManagedSnapshot(page), originalLive, 'live managed files exactly rebuilt from sealed backup');
  assert.equal(await readOpfsFile(page, ['zhiyu-files', 'keep-me.txt']), 'top-level-extra-preserved');
  assert.equal(await readOpfsFile(page, ['zhiyu-files', 'sources', 'stray-live-source']), null);
  assert.equal(await readOpfsFile(page, ['zhiyu-files', 'covers', 'stray-live-cover']), null);

  await page.goto(`${origin}/settings/models`);
  await heading('模型接口').waitFor();
  await page.getByRole('listitem', { name: '模型接口「本机验收模型」' }).waitFor();
  await page.waitForFunction((secret) =>
    window.__zhiyuRepositoryHooks.lastAiSettings?.providers?.some(
      (provider) => provider.name === '本机验收模型' && provider.apiKey === secret,
    ), SECRET_SENTINEL);
  assert.equal((await page.locator('body').innerText()).includes(SECRET_SENTINEL), false);

  await page.goto(origin);
  await heading('备份恢复验收').waitFor();
  assert.equal(await heading('导出后的改动').count(), 0, 'restore replaced post-export project instead of merging');
  await button('备份恢复验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const restoredProjectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);

  await page.goto(`${origin}/project/${restoredProjectId}/sources`);
  const restoredSourceRow = page.locator('.source-row').filter({ has: page.getByText('备份验收.pdf', { exact: true }) });
  await restoredSourceRow.waitFor();
  await restoredSourceRow.locator('.source-cover-ready img').waitFor({ timeout: 25000 });

  await page.goto(`${origin}/project/${restoredProjectId}/cards`);
  await page.getByText(CARD_FRONT, { exact: true }).waitFor();
  assert.match(await page.locator('.cards-panel').innerText(), /备份牌组/);

  await page.goto(`${origin}/project/${restoredProjectId}/quizzes`);
  const restoredQuiz = page.locator('.quiz-card').filter({ has: heading('备份小测') });
  await restoredQuiz.waitFor();
  await restoredQuiz.getByText('1 道题 · 单选 1', { exact: true }).waitFor();

  // Refresh persistence: restored data remains, one-shot notice is consumed.
  await page.reload();
  await restoredQuiz.waitFor();
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  assert.equal(await page.locator('[data-backup-restored-notice]').count(), 0, 'success notice is one-shot');

  // BWA-05: an export interrupted by SPA navigation settles and discards its sink; no download starts.
  await page.evaluate(() => {
    window.__zhiyuRepositoryHooks.delayOnce = { operation: 'exportBackup', ms: 800 };
  });
  await exportButton.click();
  await page.getByRole('link', { name: '项目', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await heading('备份恢复验收').waitFor();
  await page.waitForTimeout(1200);
  await waitForNoExports(page);
  assert.deepEqual(await workState(page), { tokens: [], exports: [] }, 'navigated-away export leaves no .zybk or .crswap files');
  assert.equal(await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.exportBackup), 1);
  assert.equal(downloads.length, 1, 'SPA navigation prevents the abandoned export from downloading');

  // -------------------------------------------------------------------
  // 6. Pre-commit failure via repository hook: old live DB remains, dialog
  //    keeps preview, error is generic, direct retry succeeds and reloads.
  // -------------------------------------------------------------------
  await page.goto(origin);
  await heading('备份恢复验收').waitFor();
  await createProject('失败注入保留');
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  await backupInput().setInputFiles(archivePath);
  await page.locator('[data-backup-preview="card"]').waitFor();
  await page.getByRole('button', { name: '恢复此备份…', exact: true }).click();
  await restoreDialog().waitFor();
  await acknowledge().check();
  await page.evaluate(() => {
    const hooks = window.__zhiyuRepositoryHooks;
    hooks.failOnce = 'restoreBackup';
    hooks.failMessage = 'INTERNAL_PRE_COMMIT_SENTINEL_DO_NOT_SHOW';
  });
  await confirmButton.click();
  const restoreError = page.locator('[data-backup-restore-error]');
  await restoreError.waitFor();
  const restoreErrorText = await restoreError.innerText();
  assert.match(restoreErrorText, /恢复未完成，当前数据未被替换/);
  assert.equal(restoreErrorText.includes('INTERNAL_PRE_COMMIT_SENTINEL'), false, 'raw failure cause is not shown');
  assert.equal(await restoreDialog().isVisible(), true, 'pre-commit failure retains preview and dialog');
  assert.equal(await confirmButton.isEnabled(), true, 'pre-commit failure resets busy for retry');
  assert.equal(await confirmButton.getAttribute('aria-busy'), null);
  assert.equal(await acknowledge().isChecked(), true);
  assert.equal(await restoreDialog().locator('[data-backup-preview="dialog"]').count(), 1);
  assert.equal(await page.locator('[data-backup-restored-notice]').count(), 0);
  assert.equal(await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.restoreBackup), 1);
  await page.setViewportSize({ width: 390, height: 844 });
  await confirmButton.click();
  const noticeMetrics390 = await assertRestoredNoticeInViewport(page, '390');
  await page.screenshot({ path: join(artifactsDir, 'backup-smoke-restored-390.png') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expectRootTitles('备份恢复验收', ['失败注入保留', '导出后的改动']);
  assert.deepEqual(await liveManagedSnapshot(page), originalLive);

  // -------------------------------------------------------------------
  // 7. Post-commit install failure: never pretend success or discard the
  //    journal. Blocking alert -> reload -> startup forward recovery.
  // -------------------------------------------------------------------
  await page.goto(origin);
  await heading('备份恢复验收').waitFor();
  await createProject('向前恢复测试');
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  await backupInput().setInputFiles(archivePath);
  await page.locator('[data-backup-preview="card"]').waitFor();
  await page.getByRole('button', { name: '恢复此备份…', exact: true }).click();
  await restoreDialog().waitFor();
  await acknowledge().check();
  await page.evaluate(() => sessionStorage.setItem('zhiyu:backup-smoke-install-fail', '1'));
  await confirmButton.click();
  const blocked = page.locator('[data-backup-recovery-blocked]');
  await blocked.waitFor({ timeout: 20000 });
  const blockedText = await blocked.innerText();
  assert.ok(blockedText.includes('恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。'));
  assert.equal(await page.locator('[data-backup-restored-notice]').count(), 0, 'post-commit failure is never announced as success');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zhiyu:backup-restore-complete')), null);
  await restoreDialog().waitFor({ state: 'hidden' });
  const blockedWork = await workState(page);
  assert.equal(blockedWork.tokens.length, 1, 'staging journal retained after install failure');
  assert.equal(blockedWork.tokens[0].sealed, true);
  assert.equal(await blocked.getByRole('button', { name: /重新加载页面/ }).count(), 1);
  // Age the pending token beyond the orphan TTL: startup must recover the marker's token before any sweep.
  await agePendingStagingManifest(page, Date.now() - 25 * 60 * 60 * 1000);

  // BWA-02: SPA navigation off the storage card must not expose the half-restored database.
  await page.getByRole('link', { name: '项目', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/');
  const projectsBlocked = page.locator('.ui-error-state[role="alert"]');
  await projectsBlocked.waitFor({ timeout: 15000 });
  assert.match(await projectsBlocked.innerText(), /恢复尚未完成/);
  assert.ok(
    (await projectsBlocked.innerText()).includes('恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。'),
    'SPA projects route is blocked by the module recovery gate',
  );
  assert.equal(await projectsBlocked.getByRole('button', { name: '重新加载页面', exact: true }).count(), 1);
  assert.equal(await projectsBlocked.getByRole('button', { name: '重试', exact: true }).count(), 0);
  assert.equal(await heading('备份恢复验收').count(), 0, 'half-restored project must not be rendered after SPA navigation');
  assert.equal(await button('新建项目').count(), 0, 'blocked projects route exposes no write controls');

  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/settings');
  await page.getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '本地存储', exact: true })
    .click();
  await page.waitForURL(/\/settings\/storage$/);
  const blockedStorage = page.locator('.settings-center .ui-error-state[role="alert"]');
  await blockedStorage.waitFor({ timeout: 15000 });
  assert.match(await blockedStorage.innerText(), /恢复尚未完成/);
  assert.ok((await blockedStorage.innerText()).includes('恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。'));
  assert.equal(await backupCard().count(), 0, 'SPA return to storage keeps the normal backup controls unmounted');
  assert.equal(await blockedStorage.getByRole('button', { name: '重新加载页面', exact: true }).count(), 1);
  assert.equal(await blockedStorage.getByRole('button', { name: '重试统计', exact: true }).count(), 0);
  assert.equal((await workState(page)).tokens.length, 1, 'pending token survives SPA navigation while blocked');

  await blockedStorage.getByRole('button', { name: '重新加载页面', exact: true }).click();
  await storageHeading().waitFor({ timeout: 25000 });
  await exportButton.waitFor({ timeout: 25000 });
  assert.equal(await page.locator('[data-backup-recovery-blocked]').count(), 0);
  assert.equal(await page.locator('[data-backup-restored-notice]').count(), 0);
  await waitForNoTokens(page);
  assert.deepEqual(await workState(page), { tokens: [], exports: [] });
  assert.deepEqual(await liveManagedSnapshot(page), originalLive, 'startup forward recovery installed exact live files');
  assert.equal(await readOpfsFile(page, ['zhiyu-files', 'keep-me.txt']), 'top-level-extra-preserved');
  await expectRootTitles('备份恢复验收', ['向前恢复测试']);
  assert.deepEqual(await liveManagedSnapshot(page), originalLive);
  await page.reload();
  await heading('备份恢复验收').waitFor();

  // -------------------------------------------------------------------
  // 7b. A second failure during startup recovery blocks this whole document
  //     until a full reload; SPA navigation cannot retry or bypass the gate.
  // -------------------------------------------------------------------
  await createProject('启动阻塞保留');
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  await backupInput().setInputFiles(archivePath);
  await page.locator('[data-backup-preview="card"]').waitFor();
  await page.getByRole('button', { name: '恢复此备份…', exact: true }).click();
  await restoreDialog().waitFor();
  await acknowledge().check();
  await page.evaluate(() => sessionStorage.setItem('zhiyu:backup-smoke-install-fail', '2'));
  await confirmButton.click();
  await page.locator('[data-backup-recovery-blocked]').waitFor({ timeout: 20000 });
  await page.locator('[data-backup-recovery-blocked]').getByRole('button', { name: /重新加载页面/ }).click();
  const blockedStartup = page.locator('.settings-center .ui-error-state[role="alert"]');
  await blockedStartup.waitFor({ timeout: 25000 });
  const blockedStartupText = await blockedStartup.innerText();
  assert.match(blockedStartupText, /恢复尚未完成/);
  assert.ok(blockedStartupText.includes('恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。'));
  assert.equal(await backupCard().count(), 0, 'blocked startup does not expose normal storage controls');
  const pendingStartupWork = await workState(page);
  assert.equal(pendingStartupWork.tokens.length, 1, 'blocked startup retains its sealed journal');
  assert.equal(pendingStartupWork.tokens[0].sealed, true);
  assert.equal(await blockedStartup.getByRole('button', { name: '重新加载页面', exact: true }).count(), 1);
  assert.equal(await blockedStartup.getByRole('button', { name: '重试统计', exact: true }).count(), 0);

  await page.getByRole('link', { name: '项目', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/');
  const startupProjectsBlocked = page.locator('.ui-error-state[role="alert"]');
  await startupProjectsBlocked.waitFor({ timeout: 15000 });
  assert.match(await startupProjectsBlocked.innerText(), /恢复尚未完成/);
  assert.ok((await startupProjectsBlocked.innerText()).includes('恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。'));
  assert.equal(await startupProjectsBlocked.getByRole('button', { name: '重新加载页面', exact: true }).count(), 1);
  assert.equal(await startupProjectsBlocked.getByRole('button', { name: '重试', exact: true }).count(), 0);
  assert.equal(await heading('备份恢复验收').count(), 0);
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/settings');
  await page.getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '本地存储', exact: true })
    .click();
  await page.waitForURL(/\/settings\/storage$/);
  const blockedStartupAgain = page.locator('.settings-center .ui-error-state[role="alert"]');
  await blockedStartupAgain.waitFor({ timeout: 15000 });
  assert.match(await blockedStartupAgain.innerText(), /恢复尚未完成/);
  assert.ok((await blockedStartupAgain.innerText()).includes('恢复数据已提交，但本地文件尚未安装完成。请重新加载页面继续恢复，不要继续使用当前数据。'));
  assert.equal((await workState(page)).tokens.length, 1, 'gate blocks recovery retry without touching the pending token');
  await blockedStartupAgain.getByRole('button', { name: '重新加载页面', exact: true }).click();
  await storageHeading().waitFor({ timeout: 25000 });
  await exportButton.waitFor({ timeout: 25000 });
  await waitForNoTokens(page);
  assert.deepEqual(await workState(page), { tokens: [], exports: [] });
  assert.deepEqual(await liveManagedSnapshot(page), originalLive, 'full reload finishes forward recovery');
  await expectRootTitles('备份恢复验收', ['启动阻塞保留', '向前恢复测试']);

  // -------------------------------------------------------------------
  // 7c. Startup sweep: stale orphan staging and stale exports are removed;
  //     a fresh sealed preview and a recently begun draft are protected.
  // -------------------------------------------------------------------
  const expiredOrphanToken = 'expired_orphan_token_1234567890';
  const freshPreviewToken = 'fresh_preview_token_1234567890';
  const freshBegunToken = 'fresh_begun_token_1234567890';
  const oldTimestamp = Date.now() - 25 * 60 * 60 * 1000;
  await installSyntheticWorkItems(page, [
    {
      path: [expiredOrphanToken, 'sealed.json'],
      content: JSON.stringify({
        format: 'zhiyu-backup-staging',
        version: 2,
        createdAt: oldTimestamp,
        sealedAt: oldTimestamp,
        entries: [],
      }),
    },
    { path: [expiredOrphanToken, 'sources', 'stale'], content: 'old-orphan' },
    {
      path: [freshPreviewToken, 'sealed.json'],
      content: JSON.stringify({
        format: 'zhiyu-backup-staging',
        version: 2,
        createdAt: Date.now(),
        sealedAt: Date.now(),
        entries: [],
      }),
    },
    {
      path: [freshBegunToken, 'begun.json'],
      content: JSON.stringify({
        format: 'zhiyu-backup-staging-begun',
        version: 1,
        createdAt: Date.now(),
      }),
    },
    { path: [freshBegunToken, 'sources'], directory: true },
    { path: ['exports', 'abandoned-old.zybk'], content: 'abandoned' },
    { path: ['exports', 'abandoned-old.zybk.crswap'], content: 'abandoned-swap' },
  ]);
  await page.waitForTimeout(650);
  await page.reload();
  await heading('备份恢复验收').waitFor({ timeout: 25000 });
  await page.waitForTimeout(150);
  const sweptWork = await workState(page);
  const survivingTokens = sweptWork.tokens.map((token) => token.name);
  assert.equal(survivingTokens.includes(expiredOrphanToken), false, 'stale orphan staging is swept on startup');
  assert.equal(survivingTokens.includes(freshPreviewToken), true, 'fresh sealed preview is never swept');
  assert.equal(survivingTokens.includes(freshBegunToken), true, 'recently begun draft in another tab is never swept');
  assert.deepEqual(sweptWork.exports, [], 'stale export files are swept on startup');
  await removeWorkEntries(page, [freshPreviewToken, freshBegunToken]);
  await waitForNoTokens(page);

  // -------------------------------------------------------------------
  // 8. 390/1280 x md3/winui x light/dark x standard/reduced + 390 200%
  //    matrix: no overflow, >=44px controls, no primary competition, no
  //    automatic animations on the new surface.
  // -------------------------------------------------------------------
  const matrixResults = [];
  let savedDesktop = false;
  let savedMobile = false;
  let savedDarkReduced = false;
  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        const appearanceValue = JSON.stringify({ version: 2, style, theme, motion });
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.evaluate((value) => localStorage.setItem('zhiyu:appearance', value), appearanceValue);
        await page.goto(`${origin}/settings/storage`);
        await storageHeading().waitFor();
        await backupCard().waitFor();
        await page.waitForFunction(({ expectedStyle, expectedTheme, expectedMotion }) => {
          const root = document.documentElement;
          return root.dataset.style === expectedStyle
            && root.dataset.theme === expectedTheme
            && root.dataset.motion === expectedMotion;
        }, { expectedStyle: style, expectedTheme: theme, expectedMotion: motion });
        for (const [width, height] of [[1280, 900], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await page.waitForFunction((wide) => {
            const nav = document.querySelector('.settings-nav');
            const detail = document.querySelector('.settings-detail');
            return Boolean(nav && nav.getClientRects().length > 0) === wide
              && Boolean(detail && detail.getClientRects().length > 0);
          }, width >= 960);
          await page.waitForTimeout(70);
          const label = `${style}/${theme}/${motion}@${width}`;
          const state = await page.evaluate(() => {
            const card = document.querySelector('[data-backup-card]');
            const detail = document.querySelector('.settings-detail');
            const cardRect = card?.getBoundingClientRect();
            const detailRect = detail?.getBoundingClientRect();
            const controls = [...(card?.querySelectorAll('button, a.ui-button, input:not([type="hidden"])') ?? [])]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => {
                const rect = node.getBoundingClientRect();
                return { tag: node.tagName, text: node.textContent?.trim().slice(0, 18), width: rect.width, height: rect.height };
              });
            const cardAnimations = card?.getAnimations({ subtree: true }) ?? [];
            return {
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              detail: detailRect ? { left: detailRect.left, right: detailRect.right } : null,
              card: cardRect ? { left: cardRect.left, right: cardRect.right, scroll: card.scrollWidth - card.clientWidth } : null,
              controls,
              primary: card?.querySelectorAll('.ui-button-primary').length ?? 0,
              running: cardAnimations.filter((animation) => animation.playState === 'running').length,
            };
          });
          assert.ok(state.overflow <= 1, `${label}: horizontal overflow ${state.overflow}`);
          assert.ok(state.detail && state.detail.left >= -1 && state.detail.right <= width + 1, `${label}: settings detail bounds`);
          assert.ok(state.card && state.card.left >= -1 && state.card.right <= width + 1 && state.card.scroll <= 1, `${label}: backup card bounds`);
          for (const control of state.controls) {
            assert.ok(control.width >= 43.5 && control.height >= 43.5, `${label}: small hit target ${JSON.stringify(control)}`);
          }
          assert.equal(state.primary, 0, `${label}: no primary control competition`);
          if (motion === 'reduced') assert.equal(state.running, 0, `${label}: no running animation on reduced backup surface`);
          matrixResults.push(label);
          if (style === 'md3' && theme === 'light' && motion === 'standard' && width === 1280 && !savedDesktop) {
            await backupCard().screenshot({ path: join(artifactsDir, 'backup-smoke-1280.png') });
            savedDesktop = true;
          }
          if (style === 'md3' && theme === 'light' && motion === 'standard' && width === 390 && !savedMobile) {
            await backupCard().screenshot({ path: join(artifactsDir, 'backup-smoke-390.png') });
            savedMobile = true;
          }
          if (style === 'winui' && theme === 'dark' && motion === 'reduced' && width === 390 && !savedDarkReduced) {
            await backupCard().screenshot({ path: join(artifactsDir, 'backup-smoke-390-dark-reduced.png') });
            savedDarkReduced = true;
          }
        }

        // 390 at 200% text scaling.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate((css) => {
          const styleNode = document.createElement('style');
          styleNode.setAttribute('data-backup-zoom', 'true');
          styleNode.textContent = css;
          document.head.append(styleNode);
        }, TEXT_ZOOM_CSS);
        await page.waitForTimeout(50);
        const zoomLabel = `${style}/${theme}/${motion}/200%@390`;
        const zoomState = await page.evaluate(() => {
          const card = document.querySelector('[data-backup-card]');
          const clipped = [...(card?.querySelectorAll('h3, .ui-button, .ui-badge, strong, dt, dd, li, p') ?? [])]
            .filter((node) => node.getClientRects().length > 0)
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => node.textContent?.trim().slice(0, 30));
          const controls = [...(card?.querySelectorAll('button, a.ui-button') ?? [])]
            .filter((node) => node.getClientRects().length > 0)
            .map((node) => {
              const rect = node.getBoundingClientRect();
              return { width: rect.width, height: rect.height };
            });
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            clipped,
            controls,
          };
        });
        assert.ok(zoomState.overflow <= 1, `${zoomLabel}: horizontal overflow ${zoomState.overflow}`);
        assert.deepEqual(zoomState.clipped, [], `${zoomLabel}: critical text clipped`);
        for (const control of zoomState.controls) {
          assert.ok(control.width >= 43.5 && control.height >= 43.5, `${zoomLabel}: zoomed hit target too small`);
        }
        await page.evaluate(() => document.querySelectorAll('style[data-backup-zoom]').forEach((node) => node.remove()));
      }
    }
  }

  // -------------------------------------------------------------------
  // 9. Confirmation dialog at 390 (winui/dark/reduced): geometry, 44px
  //    targets, zoomed wrapping, no primary conflict; cancel cleans staging.
  // -------------------------------------------------------------------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/settings/storage`);
  await storageHeading().waitFor();
  await backupInput().setInputFiles(archivePath);
  await page.locator('[data-backup-preview="card"]').waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: '恢复此备份…', exact: true }).click();
  await restoreDialog().waitFor();
  async function assertDialogGeometry(label) {
    const state = await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]');
      const rect = dialog?.getBoundingClientRect();
      const controls = [...(dialog?.querySelectorAll('button, input:not([type="hidden"])') ?? [])]
        .filter((node) => node.getClientRects().length > 0)
        .map((node) => {
          const r = node.getBoundingClientRect();
          return { tag: node.tagName, type: node.getAttribute('type'), width: r.width, height: r.height };
        });
      return {
        rect: rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null,
        width: window.innerWidth,
        height: window.innerHeight,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        dialogOverflow: dialog ? dialog.scrollWidth - dialog.clientWidth : null,
        primary: dialog?.querySelectorAll('.ui-button-primary').length ?? 0,
        controls,
        running: dialog?.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length ?? 0,
      };
    });
    assert.ok(state.rect, `${label}: dialog rect`);
    assert.ok(state.overflow <= 1, `${label}: page overflow`);
    assert.ok(state.dialogOverflow <= 1, `${label}: dialog internal overflow`);
    assert.ok(state.rect.left >= -1 && state.rect.right <= state.width + 1, `${label}: dialog left/right`);
    assert.ok(state.rect.top >= -1 && state.rect.bottom <= state.height + 1, `${label}: dialog top/bottom`);
    for (const control of state.controls) {
      assert.ok(control.width >= 43.5 && control.height >= 43.5, `${label}: dialog hit target ${JSON.stringify(control)}`);
    }
    assert.equal(state.primary, 0, `${label}: no primary inside destructive dialog`);
    assert.equal(state.running, 0, `${label}: no animations on reduced dialog`);
  }
  await assertDialogGeometry('dialog-390');
  const dialogPreview = restoreDialog().locator('[data-backup-preview="dialog"]');
  assert.equal(await dialogPreview.locator('[data-backup-preview-filename]').innerText(), selectedArchiveName);
  assert.equal(await restoreDialog().locator('[data-backup-confirm-check]').count(), 1);
  await page.screenshot({ path: join(artifactsDir, 'backup-smoke-dialog-390.png') });

  await page.evaluate((css) => {
    const styleNode = document.createElement('style');
    styleNode.setAttribute('data-backup-zoom', 'true');
    styleNode.textContent = css;
    document.head.append(styleNode);
  }, TEXT_ZOOM_CSS);
  await page.waitForTimeout(50);
  await assertDialogGeometry('dialog-390/200%');
  await page.screenshot({ path: join(artifactsDir, 'backup-smoke-dialog-390-zoom.png') });
  await page.evaluate(() => document.querySelectorAll('style[data-backup-zoom]').forEach((node) => node.remove()));
  await restoreDialog().getByRole('button', { name: '取消', exact: true }).click();
  await restoreDialog().waitFor({ state: 'hidden' });
  await waitForNoTokens(page);

  assert.deepEqual(errors, [], 'no uncaught page errors');
  const summary = {
    origin,
    appVersion,
    archive: {
      filename: exportFilename,
      bytes: archiveBuffer.length,
      files: parsed.manifest.files.length,
      fileBytes: parsed.manifest.fileBytes,
      checksum: parsed.manifest.checksum,
    },
    matrixBaseCells: matrixResults.length,
    matrixZoomCells: matrixResults.length / 2,
    dialogCells: 2,
    restoredNotice: {
      desktop: {
        top: Math.round(noticeMetrics1280.top),
        bottom: Math.round(noticeMetrics1280.bottom),
        viewportHeight: noticeMetrics1280.viewportHeight,
      },
      mobile: {
        top: Math.round(noticeMetrics390.top),
        bottom: Math.round(noticeMetrics390.bottom),
        viewportHeight: noticeMetrics390.viewportHeight,
      },
    },
    screenshots: [
      'backup-smoke-preview-1280.png',
      'backup-smoke-restored-1280.png',
      'backup-smoke-restored-390.png',
      'backup-smoke-1280.png',
      'backup-smoke-390.png',
      'backup-smoke-390-dark-reduced.png',
      'backup-smoke-dialog-390.png',
      'backup-smoke-dialog-390-zoom.png',
    ],
  };
  console.log('backup-smoke passed', JSON.stringify(summary));
} catch (error) {
  failure = error;
  console.error('backup-smoke failed', error);
} finally {
  await browser.close();
}
if (failure) throw failure;
