'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  formatProjectDeletionLines,
  MAX_PROJECT_TITLE_LENGTH,
  PERMISSION_MODE_LABELS,
  validateProjectTitle,
  type Project,
  type ProjectDeletionSummary,
} from '@zhiyu/storage';
import { Center } from './workspace';
import { getWebRepository } from './lib/storage';

type DialogState =
  | { kind: 'closed' }
  | { kind: 'create'; title: string; error: string }
  | { kind: 'rename'; project: Project; title: string; error: string }
  | { kind: 'delete'; summary: ProjectDeletionSummary; acknowledged: boolean; error: string };

export function ProjectsPanel() {
  const [activeProject,open]=useState<Project>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'closed' });
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(true);

  const loadProjects = useCallback(async (isActive: () => boolean = () => mountedRef.current) => {
    try {
      const repo = await getWebRepository();
      const list = await repo.listProjects();
      if (!isActive()) return;
      setProjects(list);
      setLoadError('');
    } catch (error) {
      if (!isActive()) return;
      setLoadError(error instanceof Error ? error.message : '无法加载本地项目');
    } finally {
      if (isActive()) setReady(true);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void loadProjects(() => active);
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [loadProjects]);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (dialog.kind === 'closed') {
      if (node.open) node.close();
    } else if (!node.open) {
      node.showModal();
    }
  }, [dialog.kind]);

  function closeDialog() {
    if (busy) return;
    setDialog({ kind: 'closed' });
  }

  function openCreateDialog() {
    setStatusMessage('');
    setDialog({ kind: 'create', title: '', error: '' });
  }

  function openRenameDialog(project: Project) {
    setStatusMessage('');
    setDialog({ kind: 'rename', project, title: project.title, error: '' });
  }

  async function openDeleteDialog(project: Project) {
    setStatusMessage('');
    try {
      const repo = await getWebRepository();
      const summary = await repo.getProjectDeletionSummary(project.id);
      if (!mountedRef.current) return;
      setDialog({ kind: 'delete', summary, acknowledged: false, error: '' });
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadError(error instanceof Error ? error.message : '无法读取项目关联数据');
    }
  }

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (dialog.kind === 'closed' || busy) return;

    if (dialog.kind === 'create' || dialog.kind === 'rename') {
      const checked = validateProjectTitle(dialog.title);
      if (!checked.ok) {
        setDialog({ ...dialog, error: checked.error });
        return;
      }

      setBusy(true);
      try {
        const repo = await getWebRepository();
        if (dialog.kind === 'create') {
          await repo.createProject({ title: checked.title });
          if (!mountedRef.current) return;
          setStatusMessage('已创建项目');
        } else {
          await repo.renameProject(dialog.project.id, checked.title);
          if (!mountedRef.current) return;
          setStatusMessage('已重命名项目');
        }
        const nextProjects = await repo.listProjects();
        if (!mountedRef.current) return;
        setProjects(nextProjects);
        setDialog({ kind: 'closed' });
      } catch (error) {
        if (!mountedRef.current) return;
        setDialog({ ...dialog, error: error instanceof Error ? error.message : '保存项目失败' });
      } finally {
        if (mountedRef.current) setBusy(false);
      }
      return;
    }

    if (dialog.kind === 'delete') {
      if (!dialog.acknowledged) {
        setDialog({ ...dialog, error: '请先勾选「我已知晓，删除后无法恢复」' });
        return;
      }
      setBusy(true);
      try {
        const repo = await getWebRepository();
        await repo.deleteProject(dialog.summary.project.id);
        const nextProjects = await repo.listProjects();
        if (!mountedRef.current) return;
        setProjects(nextProjects);
        setStatusMessage('已删除项目');
        setDialog({ kind: 'closed' });
      } catch (error) {
        if (!mountedRef.current) return;
        setDialog({ ...dialog, error: error instanceof Error ? error.message : '删除项目失败' });
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    }
  }

  if(activeProject) return <Center project={activeProject} back={()=>{open(undefined);void loadProjects();}}/>;
  const deletionLines = dialog.kind === 'delete' ? formatProjectDeletionLines(dialog.summary) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>项目</h1>
          <p className="muted smaller">
            {projects.length > 0
              ? `共 ${projects.length} 个项目，离线存储在本地 Turso 数据库。`
              : '围绕一个学习目标组织资料、学习目录、抽认卡与测验。'}
          </p>
        </div>
        <button type="button" className="button primary" onClick={openCreateDialog} disabled={!ready}>
          新建项目
        </button>
      </div>

      {statusMessage && <p role="status" className="status-banner">{statusMessage}</p>}
      {loadError && <p role="alert" className="danger-text">{loadError}</p>}

      {!ready ? (
        <section className="surface empty" aria-label="项目列表">
          <p className="muted">正在打开本地数据库…</p>
        </section>
      ) : projects.length === 0 ? (
        <section className="surface empty" aria-label="项目列表">
          <div className="empty-inner">
            <p>暂无项目</p>
            <button type="button" className="button soft" onClick={openCreateDialog}>
              新建项目
            </button>
          </div>
        </section>
      ) : (
        <div className="project-grid" role="list" aria-label="项目列表">
          {projects.map((project) => (
            <article key={project.id} className="surface project-card" role="listitem">
              <div className="project-card-body">
                <h2><button className="button soft" onClick={()=>open(project)}>{project.title}</button></h2>
                <p className="muted smaller">AI 权限模式：{PERMISSION_MODE_LABELS[project.permissionMode]}</p>
              </div>
              <div className="card-actions">
                <button
                  type="button"
                  className="button"
                  aria-label={`重命名 ${project.title}`}
                  onClick={() => openRenameDialog(project)}
                >
                  重命名
                </button>
                <button
                  type="button"
                  className="button danger"
                  aria-label={`删除 ${project.title}`}
                  onClick={() => void openDeleteDialog(project)}
                >
                  删除
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <dialog
        ref={dialogRef}
        className="surface modal"
        aria-labelledby="project-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
      >
        {dialog.kind !== 'closed' && (
          <form className="modal-form" onSubmit={(event) => void handleFormSubmit(event)}>
            <h2 id="project-dialog-title">
              {dialog.kind === 'create'
                ? '新建项目'
                : dialog.kind === 'rename'
                  ? '重命名项目'
                  : '删除项目'}
            </h2>

            {dialog.kind === 'create' || dialog.kind === 'rename' ? (
              <label className="field">
                <span>项目名称</span>
                <input
                  type="text"
                  name="title"
                  required
                  maxLength={MAX_PROJECT_TITLE_LENGTH}
                  placeholder="例如：线性代数、英语精读"
                  value={dialog.title}
                  onChange={(event) => setDialog({ ...dialog, title: event.target.value, error: '' })}
                  autoFocus
                />
              </label>
            ) : (
              <div className="delete-confirm-body">
                <p>
                  确定删除项目 <strong>{dialog.summary.project.title}</strong> 吗？
                  该项目下的全部数据会一起从本机删除，且无法恢复。
                </p>
                {deletionLines.length > 0 ? (
                  <ul className="summary-list">
                    {deletionLines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted smaller">该项目暂无关联学习记录。</p>
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={dialog.acknowledged}
                    onChange={(event) =>
                      setDialog({ ...dialog, acknowledged: event.target.checked, error: '' })
                    }
                  />
                  <span>我已知晓，删除后无法恢复</span>
                </label>
              </div>
            )}

            {dialog.error && (
              <p role="alert" className="danger-text">
                {dialog.error}
              </p>
            )}

            <div className="modal-actions">
              <button type="button" className="button" onClick={closeDialog} disabled={busy}>
                取消
              </button>
              {dialog.kind === 'delete' ? (
                <button
                  type="submit"
                  className="button danger"
                  disabled={!dialog.acknowledged || busy}
                >
                  确认删除
                </button>
              ) : (
                <button type="submit" className="button primary" disabled={busy}>
                  {dialog.kind === 'create' ? '创建' : '保存'}
                </button>
              )}
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
