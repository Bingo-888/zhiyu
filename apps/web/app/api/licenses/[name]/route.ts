import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LICENSE_DOCUMENTS = {
  license: 'LICENSE',
  'third-party': 'THIRD-PARTY.md',
} as const;

function locateRepositoryRoot(): string | null {
  const candidates = [
    process.cwd(),
    resolve(/* turbopackIgnore: true */ process.cwd(), '..'),
    resolve(/* turbopackIgnore: true */ process.cwd(), '../..'),
    resolve(/* turbopackIgnore: true */ process.cwd(), '../../..'),
  ];
  return candidates.find(
    (directory) =>
      existsSync(join(directory, 'LICENSE'))
      && existsSync(join(directory, 'THIRD-PARTY.md')),
  ) ?? null;
}

async function runtimeDependencies(root: string): Promise<string[]> {
  const names = new Set<string>();
  for (const manifestPath of [
    join(/* turbopackIgnore: true */ root, 'package.json'),
    join(/* turbopackIgnore: true */ root, 'apps/web/package.json'),
  ]) {
    try {
      const manifest = JSON.parse(
        await readFile(/* turbopackIgnore: true */ manifestPath, 'utf8'),
      ) as { dependencies?: Record<string, string> };
      for (const name of Object.keys(manifest.dependencies ?? {})) {
        if (!name.startsWith('@zhiyu/')) names.add(name);
      }
    } catch {
      // The root manifest remains authoritative if an app manifest is unavailable.
    }
  }
  return [...names].sort();
}

async function dependencyLicense(root: string, name: string): Promise<string> {
  const packageDir = join(root, 'node_modules', name);
  try {
    const manifest = JSON.parse(
      await readFile(/* turbopackIgnore: true */ join(packageDir, 'package.json'), 'utf8'),
    ) as { version?: string; license?: string };
    for (const filename of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license']) {
      try {
        const body = await readFile(/* turbopackIgnore: true */ join(packageDir, filename), 'utf8');
        if (body.trim()) {
          return [
            `===== ${name}@${manifest.version ?? 'unknown'} · ${manifest.license ?? 'see package.json'} =====`,
            body.trim(),
          ].join('\n');
        }
      } catch {
        // Continue to the next common license filename.
      }
    }
    return `===== ${name}@${manifest.version ?? 'unknown'} · ${manifest.license ?? 'see package.json'} =====\n许可证原文见该依赖包。`;
  } catch {
    return '';
  }
}

async function buildLicenseBundle(root: string): Promise<string> {
  const [license, thirdParty, names] = await Promise.all([
    readFile(/* turbopackIgnore: true */ join(root, 'LICENSE'), 'utf8'),
    readFile(/* turbopackIgnore: true */ join(root, 'THIRD-PARTY.md'), 'utf8'),
    runtimeDependencies(root),
  ]);
  const dependencies = await Promise.all(
    names.map((name) => dependencyLicense(root, name)),
  );
  return [
    '知屿开源许可证汇编',
    '==================',
    '',
    '【应用许可证】',
    license.trim(),
    '',
    '【第三方组件声明】',
    thirdParty.trim(),
    '',
    '【主要依赖许可证正文】',
    ...dependencies.filter(Boolean),
    '',
  ].join('\n');
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const { name } = await context.params;
  const root = locateRepositoryRoot();
  if (!root) {
    return NextResponse.json({ error: '找不到本地许可证文件' }, { status: 404 });
  }
  try {
    let body: string;
    if (name === 'bundle') {
      body = await buildLicenseBundle(root);
    } else {
      const filename = LICENSE_DOCUMENTS[name as keyof typeof LICENSE_DOCUMENTS];
      if (!filename) {
        return NextResponse.json({ error: '未知的许可证文件' }, { status: 404 });
      }
      body = await readFile(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ root, filename), 'utf8');
    }
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '无法读取许可证文件' },
      { status: 500 },
    );
  }
}
