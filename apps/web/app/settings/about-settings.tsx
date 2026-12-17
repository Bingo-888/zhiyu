'use client';

import { useEffect, useRef, useState } from 'react';
import { normalizeAppVersion } from '@zhiyu/storage';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { AlertCircleIcon, CheckCircleIcon, InfoIcon } from '../ui/icons';
import { Badge } from '../ui/primitives';

const LICENSE_FILES = [
  {
    id: 'license',
    title: '知屿 MIT 许可证',
    description: '应用源代码的 MIT 许可正文。',
    url: '/api/licenses/license',
    download: 'zhiyu-LICENSE.txt',
  },
  {
    id: 'third-party',
    title: '第三方组件声明',
    description: '随应用分发的主要开源组件与许可证说明。',
    url: '/api/licenses/third-party',
    download: 'zhiyu-THIRD-PARTY.md',
  },
  {
    id: 'bundle',
    title: '依赖许可证汇编',
    description: '汇总主要运行依赖的许可证正文；打开或下载时按需读取。',
    url: '/api/licenses/bundle',
    download: 'zhiyu-OPEN-SOURCE-LICENSES.txt',
  },
] as const;

type LicenseFile = (typeof LICENSE_FILES)[number];

export function AboutSettings({ version }: { version: string }) {
  const [viewer, setViewer] = useState<{ file: LicenseFile; text: string } | null>(null);
  const [loadingId, setLoadingId] = useState('');
  const [failure, setFailure] = useState<{ file: LicenseFile; message: string } | null>(null);
  const requestRef = useRef(0);

  useEffect(() => () => {
    requestRef.current += 1;
  }, []);

  async function loadLicense(file: LicenseFile) {
    const request = ++requestRef.current;
    setLoadingId(file.id);
    setFailure(null);
    try {
      const response = await fetch(file.url, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`无法加载许可证（HTTP ${response.status}）`);
      }
      const text = await response.text();
      if (!text.trim()) throw new Error('许可证正文为空');
      if (request !== requestRef.current) return;
      setViewer({ file, text });
    } catch (cause) {
      if (request !== requestRef.current) return;
      setFailure({
        file,
        message: cause instanceof Error ? cause.message : '无法加载许可证正文',
      });
    } finally {
      if (request === requestRef.current) setLoadingId('');
    }
  }

  const normalizedVersion = normalizeAppVersion(version);

  return (
    <div className="settings-stack about-settings">
      <section className="settings-card about-card" aria-labelledby="about-app-title">
        <div className="about-identity">
          <img
            className="about-mark"
            src="/branding/icon.png"
            width={64}
            height={64}
            alt=""
          />
          <div className="about-identity-copy">
            <div className="about-title-row">
              <h3 id="about-app-title">知屿</h3>
              <Badge tone="accent">v{normalizedVersion}</Badge>
            </div>
            <p className="about-positioning">
              本地离线定位：项目、资料、学习目录、卡片、测验与设置保存在当前设备。
              只有你主动发送 AI 请求时，才访问已配置的模型接口。
            </p>
          </div>
        </div>
        <ul className="about-facts">
          <li>
            <CheckCircleIcon width={18} height={18} />
            <span>版本号直接读取发布包元数据，随发布自动更新。</span>
          </li>
          <li>
            <CheckCircleIcon width={18} height={18} />
            <span>不包含在线账户、更新检查或自动联网入口。</span>
          </li>
          <li>
            <CheckCircleIcon width={18} height={18} />
            <span>许可证正文只在点击查看或下载时读取，不阻塞设置页打开。</span>
          </li>
        </ul>
      </section>

      <section className="settings-card" aria-labelledby="about-licenses-title">
        <div className="settings-card-head">
          <div>
            <h3 id="about-licenses-title">开源许可证</h3>
            <p>应用自身与随包分发的第三方组件均保留其许可证和版权声明。</p>
          </div>
          <InfoIcon width={22} height={22} />
        </div>
        <div className="license-list">
          {LICENSE_FILES.map((file) => {
            const loading = loadingId === file.id;
            const fileFailure = failure?.file.id === file.id ? failure : null;
            return (
              <article key={file.id} className="license-card" aria-label={file.title}>
                <div className="license-copy">
                  <strong>{file.title}</strong>
                  <p>{file.description}</p>
                </div>
                <div className="license-actions">
                  <Button
                    variant="secondary"
                    busy={loading}
                    busyLabel="正在加载…"
                    aria-label={`查看 ${file.title}`}
                    onClick={() => void loadLicense(file)}
                  >
                    查看正文
                  </Button>
                  <a
                    className="ui-button ui-button-secondary"
                    href={file.url}
                    download={file.download}
                    aria-label={`下载 ${file.title}`}
                  >
                    下载
                  </a>
                </div>
                {fileFailure && (
                  <div className="ui-inline-error license-error" role="alert">
                    <span className="ui-inline-error-copy">
                      <AlertCircleIcon width={18} height={18} />
                      <span>{fileFailure.message}</span>
                    </span>
                    <Button
                      variant="secondary"
                      onClick={() => void loadLicense(file)}
                    >
                      重试
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <Dialog
        open={Boolean(viewer)}
        title={viewer?.file.title ?? '开源许可证'}
        onRequestClose={() => setViewer(null)}
        actions={
          <>
            {viewer && (
              <a
                className="ui-button ui-button-secondary"
                href={viewer.file.url}
                download={viewer.file.download}
              >
                下载
              </a>
            )}
            <Button variant="secondary" onClick={() => setViewer(null)}>
              关闭
            </Button>
          </>
        }
      >
        {viewer && (
          <pre className="license-text" tabIndex={0}>
            {viewer.text}
          </pre>
        )}
      </Dialog>
    </div>
  );
}
