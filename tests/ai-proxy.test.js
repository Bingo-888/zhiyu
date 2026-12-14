import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { POST, GET } from '../apps/web/app/api/ai-proxy/route.ts';

function proxyRequest(body) {
  return new Request('http://127.0.0.1:3000/api/ai-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function withServer(handler, run) {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({
        url: req.url,
        method: req.method,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      handler(req, res);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await run(port, seen);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('AI 代理只接受 POST 且拒绝非本机 HTTP 目标', async () => {
  assert.equal(GET().status, 405);

  const insecure = await POST(proxyRequest({ url: 'http://169.254.169.254/latest/meta-data', body: {} }));
  assert.equal(insecure.status, 400);
  assert.equal((await insecure.json()).code, 'INSECURE_TARGET');

  const credentials = await POST(proxyRequest({ url: 'https://user:secret@api.example.com/v1', body: {} }));
  assert.equal(credentials.status, 400);
  assert.equal((await credentials.json()).code, 'CREDENTIALS');

  const privateTarget = await POST(proxyRequest({ url: 'https://10.0.0.8/v1', body: {} }));
  assert.equal(privateTarget.status, 400);
  assert.equal((await privateTarget.json()).code, 'PRIVATE_TARGET');

  const malformed = await POST(
    new Request('http://127.0.0.1:3000/api/ai-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    }),
  );
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, 'INVALID_JSON');
});

test('AI 代理转发 loopback 请求并过滤非白名单请求头', async () => {
  await withServer(
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
    },
    async (port, seen) => {
      const response = await POST(
        proxyRequest({
          url: `http://127.0.0.1:${port}/v1/chat/completions`,
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-key',
            Cookie: 'session=secret',
          },
          body: { model: 'mock-model', messages: [{ role: 'user', content: '你好' }] },
        }),
      );
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { choices: [{ message: { content: 'OK' } }] });
      assert.equal(seen.length, 1);
      assert.equal(seen[0].url, '/v1/chat/completions');
      assert.equal(seen[0].headers.authorization, 'Bearer test-key');
      assert.equal(seen[0].headers.cookie, undefined);
      assert.equal(seen[0].headers['content-type'], 'application/json');
      assert.deepEqual(JSON.parse(seen[0].body), {
        model: 'mock-model',
        messages: [{ role: 'user', content: '你好' }],
      });
    },
  );
});

test('AI 代理不跟随重定向，上游错误原样返回状态码', async () => {
  await withServer(
    (req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: 'https://example.com/' });
        res.end();
        return;
      }
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'rate limited' } }));
    },
    async (port) => {
      const redirected = await POST(
        proxyRequest({ url: `http://127.0.0.1:${port}/redirect`, body: { model: 'x' } }),
      );
      assert.equal(redirected.status, 502);
      assert.equal((await redirected.json()).code, 'UPSTREAM_UNREACHABLE');

      const limited = await POST(
        proxyRequest({ url: `http://127.0.0.1:${port}/limited`, body: { model: 'x' } }),
      );
      assert.equal(limited.status, 429);
      assert.deepEqual(await limited.json(), { error: { message: 'rate limited' } });
    },
  );
});
