'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Project, SearchArrival } from '@zhiyu/storage';
import { Center } from '../workspace';
import { getWebRepository } from '../lib/storage';
import type { ProjectRoute } from '../lib/project-route';
import { Button } from '../ui/button';
import { ErrorState, LoadingState } from '../ui/states';

type LoadState =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; project: Project };

export function ProjectPage({
  projectId,
  initialRoute,
  initialArrival,
}: {
  projectId: string;
  initialRoute: ProjectRoute | null;
  initialArrival: SearchArrival | null;
}) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ phase: 'loading' });
  const [request, setRequest] = useState(0);
  const missingHeading = useRef<HTMLHeadingElement>(null);
  const announcement = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    setState({ phase: 'loading' });
    void getWebRepository()
      .then((repo) => repo.getProject(projectId))
      .then((project) => {
        if (!active) return;
        setState(project ? { phase: 'ready', project } : { phase: 'missing' });
      })
      .catch((error) => {
        if (!active) return;
        setState({
          phase: 'error',
          message: error instanceof Error ? error.message : '无法读取项目',
        });
      });
    return () => {
      active = false;
    };
  }, [projectId, request]);

  useEffect(() => {
    if (state.phase !== 'missing' && !(state.phase === 'ready' && !initialRoute)) return;
    missingHeading.current?.focus();
    if (announcement.current) {
      announcement.current.textContent = initialRoute
        ? '找不到这个项目，可能已被删除'
        : '项目页面地址无效';
    }
  }, [initialRoute, state.phase]);

  const returnToProjects = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem('zhiyu:project-origin');
    }
    router.push('/');
  }, [router]);

  if (state.phase === 'loading') {
    return <LoadingState label="正在打开项目…" cards={2} />;
  }

  if (state.phase === 'error') {
    return (
      <ErrorState
        title="无法打开项目"
        message={state.message}
        onRetry={() => setRequest((value) => value + 1)}
      />
    );
  }

  if (state.phase === 'missing' || !initialRoute) {
    return (
      <section className="project-unavailable ui-card" aria-labelledby="project-unavailable-title">
        <p className="workspace-eyebrow">项目</p>
        <h1 id="project-unavailable-title" ref={missingHeading} tabIndex={-1}>
          {state.phase === 'missing' ? '找不到这个项目' : '无法识别这个页面'}
        </h1>
        <p>
          {state.phase === 'missing'
            ? '项目可能已被删除或此设备上没有它的数据。请返回项目列表重新选择。'
            : '这个项目页面地址没有对应的内容。请从项目首页继续导航。'}
        </p>
        <div>
          <Button variant="primary" onClick={returnToProjects}>
            返回项目列表
          </Button>
        </div>
        <div ref={announcement} className="sr-only" role="status" aria-live="polite" />
      </section>
    );
  }

  return (
    <Center
      key={state.project.id}
      project={state.project}
      initialRoute={initialRoute}
      initialArrival={initialArrival}
      back={returnToProjects}
    />
  );
}
