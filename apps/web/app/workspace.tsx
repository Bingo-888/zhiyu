'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  deckCards,
  dueCards,
  goalText,
  outlineDeletionMessage,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  quizTaskSummary,
  type AnnotationInput,
  type PermissionMode,
  type Project,
  type ProjectRepository,
  type SubtitleCue,
  type VideoPlaylistItem,
  type Workspace,
} from '@zhiyu/storage';
import { AssistantPanel } from './assistant-panel';
import { CardsSection } from './cards-section';
import { QuizSession, QuizzesSection } from './quizzes-section';
import { ReviewSection } from './review-section';
import { getWebRepository } from './lib/storage';
import { generate, save, thumbnail, original } from './lib/materials';
import {
  applyReaderPrefPatch,
  resolveReaderStateForSource,
  resolveWebAppearance,
  subscribeReaderPreferences,
  type ReaderPrefPatch,
} from './lib/reader-preferences';

type Source = Workspace['sources'][number];
type TaskKind = 'material' | 'deck' | 'quiz';
type ReaderExcerpt = { text: string; locator: string };

function Reader({
  source,
  project,
  close,
  playlist,
  onOpenSource,
  onAssistantExcerpt,
}: {
  source: Source;
  project: string;
  close: () => void;
  playlist?: VideoPlaylistItem[];
  onOpenSource?: (id: string) => void;
  onAssistantExcerpt: (source: Source, excerpt: ReaderExcerpt) => void;
}) {
  const [error, fail] = useState('');
  useEffect(() => {
    const root = document.createElement('dialog');
    document.body.append(root);
    root.showModal();
    root.style.cssText = 'margin:0;border:0;padding:0;width:100%;height:100%;max-width:none;max-height:none';
    let active = true;
    let controller: ReturnType<typeof import('../../../reader/core.js').mount> | undefined;
    let writes = Promise.resolve();
    const exit = () => { void writes.then(close); };
    root.oncancel = (e) => { e.preventDefault(); exit(); };

    const observer = new MutationObserver(() => {
      controller?.setAppearance(resolveWebAppearance());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-style', 'data-theme', 'data-motion'],
    });
    const stopPrefs = subscribeReaderPreferences((store) => {
      controller?.setPreferences(resolveReaderStateForSource(store, source.id));
    });

    Promise.all([import('../../../reader/core.js'), original(source), getWebRepository()])
      .then(async ([reader, file, repo]) => {
        if (!active) return;
        const [annotations, prefsStore] = await Promise.all([
          repo.listAnnotations(project, source.id),
          repo.getReaderPreferences(),
        ]);
        if (!active) return;
        const resolved = resolveReaderStateForSource(prefsStore, source.id);
        controller = reader.mount(root, file, source, {
          annotations,
          preferences: resolved.preferences,
          customized: resolved.customized,
          pdfSettings: resolved.pdfSettings,
          ui: resolved.ui,
          appearance: resolveWebAppearance(),
          playlist,
          onOpenSource,
          onAssistantExcerpt: (excerpt: ReaderExcerpt) => {
            void writes.then(() => {
              if (active) onAssistantExcerpt(source, excerpt);
            });
          },
          onProgress: (page: number, percent: number, location?: { cfi: string; starts: number[]; titles?: string[] }) => {
            writes = writes.then(() => repo.progress(project, source.id, page, percent, location))
              .catch(() => { root.close(); fail('阅读进度保存失败'); });
          },
          onExit: exit,
          onSaveAnnotation: (input: AnnotationInput) => {
            const p = writes.then(() => repo.saveAnnotation(project, { ...input, sourceId: source.id }));
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
          onDeleteAnnotation: (id: string) => {
            const p = writes.then(() => repo.deleteAnnotation(project, id));
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
          onSubtitles: (cues: readonly SubtitleCue[]) => {
            const p = writes.then(() => repo.saveSourceSubtitles(project, source.id, cues));
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
          onSavePreferences: (patch: ReaderPrefPatch) => {
            const p = writes.then(async () => {
              const saved = await applyReaderPrefPatch(repo, patch);
              return resolveReaderStateForSource(saved, source.id);
            });
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
        });
      })
      .catch(() => { root.close(); fail('无法打开资料'); });

    return () => {
      active = false;
      observer.disconnect();
      stopPrefs();
      controller?.();
      root.remove();
    };
  }, [source, project, close, onAssistantExcerpt]);
  return error ? <button onClick={close}>{error}，返回项目</button> : null;
}

function Cover({ id, video }: { id: string; video: boolean }) {
  const [url, set] = useState('');
  useEffect(() => {
    let active = true,
      src = '';
    thumbnail(id)
      .then((value) => {
        if (active) set((src = value));
        else URL.revokeObjectURL(value);
      })
      .catch(() => {});
    return () => {
      active = false;
      URL.revokeObjectURL(src);
    };
  }, [id]);
  return url ? <img width={video ? 144 : 72} src={url} alt="" /> : null;
}

const PERMISSION_MODE_HELP: Record<PermissionMode, string> = {
  confirm: '删除或跨父章节移动需要确认；其他操作直接执行。',
  review: '由模型独立审核，未通过时不执行。',
  trust: '通过校验的操作直接执行，不再确认或审核。',
};

export function Center({ project, back }: { project: Project; back: () => void }) {
  const [tab, go] = useState('首页');
  const [name, rename] = useState(project.title);
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState('');
  const [edit, select] = useState('');
  const [source, choose] = useState('');
  const [taskKind, setTaskKind] = useState<TaskKind>('material');
  const [reviewDeckId, setReviewDeckId] = useState<string | undefined>();
  const [quizId, setQuizId] = useState('');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState('');
  const [permissionMode, setPermissionMode] = useState(project.permissionMode);
  const [savingPermission, setSavingPermission] = useState(false);
  const [permissionSaved, setPermissionSaved] = useState(false);
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const id = project.id;
  async function changePermission(mode: PermissionMode) {
    setSavingPermission(true);
    setPermissionSaved(false);
    fail('');
    try {
      const repo = await getWebRepository();
      const saved = await repo.setProjectPermissionMode(id, mode);
      setPermissionMode(saved.permissionMode);
      setPermissionSaved(true);
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : '无法保存 AI 权限模式');
    } finally {
      setSavingPermission(false);
    }
  }
  async function run(action?: (repo: ProjectRepository) => Promise<unknown>, onError: (message: string) => void = fail) {
    try {
      fail('');
      const repo = await getWebRepository();
      await action?.(repo);
      const view = await repo.workspace(id);
      set(view);
      repo.scheduleCovers(id, view.sources, (s) => generate(repo, id, s), {
        refresh: () => void run(),
        fail: (e) => fail(e.message),
      });
    } catch (e) {
      onError(e instanceof Error ? e.message : '操作失败');
    }
  }
  useEffect(() => {
    void run();
  }, [id]);
  const [reading, open] = useState<Source>();
  const dataRef = useRef(data);
  dataRef.current = data;
  const openSourceById = useCallback((id: string) => {
    const target = dataRef.current?.sources.find((s) => s.id === id);
    if (target) open(target);
  }, []);
  const playlist = data?.sources.filter((s) => s.kind === 'video').map((s) => ({ id: s.id, title: s.title }));
  const exit = useCallback(() => {
    open(undefined);
    void getWebRepository().then(repo => repo.getProject(id)).then(p => p ? run() : back()).catch(() => void run());
  }, [id, back]);
  const useExcerpt = useCallback((source: Source, { text, locator }: ReaderExcerpt) => {
    if (!text.trim()) return;
    setAssistantDraft(`请帮我学习下面的摘录。\n\n资料：「${source.title}」${locator ? ` · ${locator}` : ''}\n\n${text}`);
    setAssistantOpen(true);
    if (tab === '复习' || tab === '作答') go('首页');
    exit();
  }, [exit, tab]);
  if (reading) return (
    <Reader
      source={reading}
      project={id}
      close={exit}
      playlist={playlist}
      onOpenSource={openSourceById}
      onAssistantExcerpt={useExcerpt}
    />
  );
  const next = data?.sources.find(s => s.id === data.next?.source_id);
  const nextDeck = data?.next?.task_type === 'deck'
    ? data.decks.find((d) => d.taskPointId === data.next?.id)
    : undefined;
  const nextQuiz = data?.next?.task_type === 'quiz'
    ? data.quizzes.find((q) => q.taskPointId === data.next?.id)
    : undefined;
  const currentQuiz = data?.quizzes.find((q) => q.id === quizId);
  const dueTotal = data ? dueCards(data.cards).length : 0;
  const chapter = data?.chapters.find((c) => c.id === edit);
  const point = data?.tasks.find((t) => t.id === edit);
  const activeTaskKind = point?.task_type === 'deck' || point?.task_type === 'quiz'
    ? point.task_type
    : point ? 'material' : taskKind === 'material' && !data?.sources.length ? 'deck' : taskKind;
  const material = data?.sources.find((s) => s.id === source) ?? data?.sources[0];
  const assistantVisible = assistantOpen && tab !== '复习' && tab !== '作答';
  function openQuiz(id: string) {
    setQuizId(id);
    go('作答');
  }
  function submit(event: FormEvent<HTMLFormElement>, task: boolean) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const get = (key: string) => String(fields.get(key) || '');
    void run(async (repo) => {
      if (task) {
        if (activeTaskKind === 'quiz') {
          if (point) {
            const quiz = data?.quizzes.find((q) => q.taskPointId === point.id);
            if (!quiz) throw new Error('找不到测验');
            await repo.updateQuizTask(id, quiz.id, get('title'), get('parent'));
          } else {
            await repo.createQuizTask(id, get('parent'), get('title'));
          }
        } else if (activeTaskKind === 'deck') {
          await repo.saveDeckTask(id, {
            chapter: get('parent'),
            title: get('title'),
            id: point?.id,
          });
        } else {
          await repo.saveTask(id, {
            chapter: get('parent'),
            title: get('title'),
            source: get('source'),
            range: get('range'),
            id: point?.id,
          });
        }
      } else {
        await repo.chapter(id, get('title'), get('parent') || null, chapter?.id);
      }
      form.reset();
      select('');
    });
  }
  function actions(key: string) {
    return (
      <>
        <button
          onClick={() => {
            select(key);
            const targetPoint = data?.tasks.find((t) => t.id === key);
            choose(targetPoint?.source_id || '');
            if (targetPoint) {
              setTaskKind(targetPoint.task_type === 'deck' || targetPoint.task_type === 'quiz' ? targetPoint.task_type : 'material');
            }
          }}
        >
          编辑
        </button>
        <button onClick={() => run((r) => r.shift(id, key, -1))}>上移</button>
        <button onClick={() => run((r) => r.shift(id, key, 1))}>下移</button>
        <button
          onClick={() => {
            if (confirm(outlineDeletionMessage(data, key))) void run((r) => r.removeNode(id, key));
          }}
        >
          删除
        </button>
      </>
    );
  }
  const options = data?.chapters.map((c) => (
    <option value={c.id} key={c.id}>
      {'　'.repeat(c.depth - 1)}
      {c.title}
    </option>
  ));
  return (
    <section className="workspace">
      {tab !== '复习' && tab !== '作答' && (
        <>
          <div className="bar">
            <button onClick={back}>返回项目</button>
            <h1>{name}</h1>
            <button
              aria-label="AI 助手"
              aria-pressed={assistantOpen}
              aria-controls="project-assistant"
              onClick={() => setAssistantOpen((open) => !open)}
            >
              AI 助手
            </button>
            <button onClick={() => { setPermissionSaved(false); settingsDialog.current?.showModal(); }}>项目设置</button>
          </div>
          <nav className="bar">
            {['首页', '目录', '更多'].map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => go(t)}>
                {t}
              </button>
            ))}
          </nav>
        </>
      )}
      {error && (
        <p role="alert" className="danger-text">
          {error}
        </p>
      )}
      {data && (
        <div className={assistantVisible ? 'assistant-layout' : undefined}>
          <div className="assistant-main">
          {tab === '首页' && (
            <article className="surface">
              <h2>
                已完成 {data.done} / {data.tasks.length}
              </h2>
              <progress value={data.done} max={data.tasks.length || 1} />
              <p>下一项 · {data.next?.title || '暂无待完成任务'}</p>
              {next && <button onClick={() => open(next)}>{next.kind === 'video' ? '播放' : '阅读'}</button>}
              {nextDeck && (
                <button
                  onClick={() => {
                    const deckDue = dueCards(deckCards(data.cards, nextDeck.id)).length;
                    if (deckDue > 0) {
                      setReviewDeckId(nextDeck.id);
                      go('复习');
                    } else {
                      go('卡片');
                    }
                  }}
                >
                  {dueCards(deckCards(data.cards, nextDeck.id)).length > 0 ? '前往复习' : '前往卡片'}
                </button>
              )}
              {nextQuiz && (
                <>
                  <p>{quizTaskSummary(nextQuiz)}</p>
                  <button onClick={() => nextQuiz.questions.length ? openQuiz(nextQuiz.id) : go('测验')}>
                    {nextQuiz.questions.length ? '开始作答' : '前往测验'}
                  </button>
                </>
              )}
              {dueTotal > 0 && (
                <p>
                  待复习抽认卡：{dueTotal} 张{' '}
                  <button
                    onClick={() => {
                      setReviewDeckId(undefined);
                      go('复习');
                    }}
                  >
                    开始复习
                  </button>
                </p>
              )}
              <h3>最近活动</h3>
              {data.recent.map((row) => (
                <p key={row.id}>
                  {row.title} · {new Date(Number(row.updated_at)).toLocaleString()}
                </p>
              ))}
            </article>
          )}
          <dialog ref={settingsDialog} className="surface project-settings-dialog" aria-labelledby="project-settings-title">
              <h2 id="project-settings-title">项目设置</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const value = String(new FormData(e.currentTarget).get('name'));
                  void run(async (r) => rename((await r.renameProject(id, value)).title));
                }}
              >
                <input aria-label="项目名称" name="name" defaultValue={name} />
                <button>保存名称</button>
              </form>
              <p>
                {data.sources.length} 份资料 · {data.chapters.length} 个章节 · {data.tasks.length} 个任务点 · {data.decks.length} 个牌组 · {data.cards.length} 张卡片
              </p>
              <fieldset disabled={savingPermission}>
                <legend>AI 权限模式</legend>
                {PERMISSION_MODES.map((mode) => (
                  <div key={mode}>
                    <label>
                      <input type="radio" name="permission-mode" checked={permissionMode === mode}
                        aria-describedby={`permission-${mode}-help`} onChange={() => void changePermission(mode)} />
                      {PERMISSION_MODE_LABELS[mode]}
                    </label>
                    <p id={`permission-${mode}-help`} className="muted smaller">{PERMISSION_MODE_HELP[mode]}</p>
                  </div>
                ))}
              </fieldset>
              {permissionSaved && <p role="status">AI 权限模式已保存</p>}
              {error && <p role="alert" className="danger-text">{error}</p>}
              <button type="button" disabled={savingPermission} onClick={() => settingsDialog.current?.close()}>完成</button>
          </dialog>
          {['更多', '资料', '卡片', '测验'].includes(tab) && (
            <div className="bar">
              {['资料', '卡片', '测验'].map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => go(t)}>
                  {t}
                </button>
              ))}
            </div>
          )}
          {tab === '卡片' && (
            <CardsSection
              project={project}
              data={data}
              run={run}
              onGoOutline={() => go('目录')}
              onStartReview={(deckId) => {
                setReviewDeckId(deckId);
                go('复习');
              }}
            />
          )}
          {tab === '复习' && (
            <ReviewSection
              project={project}
              data={data}
              deckId={reviewDeckId}
              run={run}
              onBackToCards={() => go('卡片')}
            />
          )}
          {tab === '测验' && (
            <QuizzesSection
              projectId={id}
              data={data}
              run={run}
              onStart={openQuiz}
              onGoOutline={() => {
                select('');
                setTaskKind('quiz');
                go('目录');
              }}
            />
          )}
          {tab === '作答' && (
            <QuizSession
              key={quizId}
              projectId={id}
              quiz={currentQuiz}
              decks={data.decks}
              run={run}
              onBack={() => go('测验')}
            />
          )}
          {tab === '资料' && (
            <>
              <label>
                导入资料{' '}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.epub,.azw,.azw3,.mobi,.mp4,.webm,.mov,.mkv,.avi,.m4v"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    for (const file of files) await run((r) => r.importSource(id, (key) => save(key, file)));
                  }}
                />
              </label>
              {!data.sources.length && <p>暂无资料</p>}
              {data.sources.map((s) => {
                const meta = JSON.parse(s.meta_json || '{}');
                const refs = data.tasks.filter((t) => t.source_id === s.id);
                return (
                  <article className="surface bar" key={s.id}>
                    {s.thumb_state === 'deleting' && <span>请重试移除</span>}
                    {s.thumb_state === 'ready' && <Cover id={s.id} video={s.kind === 'video'} />}
                    <strong>{s.title}</strong>
                    <button onClick={() => open(s)}>{s.kind === 'video' ? '播放' : '阅读'}</button>
                    <span>
                      {meta.pages
                        ? meta.pages + ' 页'
                        : meta.duration
                          ? Number(meta.duration.toFixed(2)) + ' 秒'
                          : meta.author}
                    </span>
                    {s.thumb_state === 'pending' && '正在生成封面…'}
                    {s.thumb_state === 'failed' && (
                      <button onClick={() => run((r) => generate(r, id, s))}>重试生成封面</button>
                    )}
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            '移除「' +
                              s.title +
                              '」并删除本地文件、封面、标注与以下任务点？\n' +
                              (refs.map((t) => t.title).join('、') || '无引用'),
                          )
                        )
                          void run((r) => r.removeSource(id, s.id));
                      }}
                    >
                      移除
                    </button>
                  </article>
                );
              })}
            </>
          )}
          {tab === '目录' && (
            <>
              <article className="surface" key={edit}>
                <form onSubmit={(e) => submit(e, false)}>
                  <input
                    name="title"
                    aria-label="章节名称"
                    placeholder="章节名称"
                    defaultValue={chapter?.title}
                    required
                  />
                  <select aria-label="父章节" name="parent" defaultValue={chapter?.parent_id || ''}>
                    <option value="">顶级章节</option>
                    {options}
                  </select>
                  <button>{chapter ? '保存章节' : '添加章节'}</button>
                </form>
                {data.chapters.length ? (
                  <form onSubmit={(e) => submit(e, true)}>
                    {!point && (
                      <select
                        aria-label="任务点类型"
                        value={activeTaskKind}
                        onChange={(e) => {
                          const kind = e.target.value;
                          if (kind === 'material' || kind === 'deck' || kind === 'quiz') setTaskKind(kind);
                        }}
                      >
                        <option value="material" disabled={!material}>
                          资料任务点
                        </option>
                        <option value="deck">牌组任务点</option>
                        <option value="quiz">测验任务点</option>
                      </select>
                    )}
                    <input
                      name="title"
                      aria-label="任务名称"
                      placeholder={activeTaskKind === 'deck' ? '牌组名称' : activeTaskKind === 'quiz' ? '测验名称' : '任务名称'}
                      defaultValue={point?.title}
                      required
                    />
                    <select name="parent" aria-label="所属章节" defaultValue={point?.chapter_id}>
                      {options}
                    </select>
                    {activeTaskKind === 'material' && material && (
                      <>
                        <select
                          name="source"
                          aria-label="引用资料"
                          value={material.id}
                          onChange={(e) => choose(e.target.value)}
                        >
                          {data.sources.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title}
                            </option>
                          ))}
                        </select>
                        <input
                          name="range"
                          aria-label="学习范围"
                          defaultValue={point ? goalText(point) : ''}
                          placeholder={
                            material.kind === 'video'
                              ? '秒数 0-60 或 90%'
                              : material.kind === 'book'
                                ? '章节序号，例如 2'
                                : '页码，例如 1-5'
                          }
                        />
                      </>
                    )}
                    <button>{point ? '保存任务' : '添加任务'}</button>
                  </form>
                ) : (
                  <p>请先添加章节，再创建任务点。</p>
                )}
                {edit && <button onClick={() => select('')}>取消编辑</button>}
              </article>
              {data.chapters.map((c) => (
                <article className="surface" style={{ marginInlineStart: (c.depth - 1) * 16 }} key={c.id}>
                  <div className="bar">
                    <strong>{c.title}</strong><small>已完成 {c.done} / {c.total}</small>
                    {actions(c.id)}
                  </div>
                  {data.tasks
                    .filter((t) => t.chapter_id === c.id)
                    .map((t) => {
                      const linkedDeck =
                        t.task_type === 'deck' ? data.decks.find((d) => d.taskPointId === t.id) : undefined;
                      const linkedSource =
                        t.task_type === 'material' ? data.sources.find((s) => s.id === t.source_id) : undefined;
                      const linkedQuiz =
                        t.task_type === 'quiz' ? data.quizzes.find((q) => q.taskPointId === t.id) : undefined;
                      return (
                        <div className="bar" key={t.id}>
                          <span>{t.title}</span>
                          <small>
                            {t.task_type === 'deck'
                              ? `牌组 · ${linkedDeck ? deckCards(data.cards, linkedDeck.id).length : 0} 张卡片`
                              : t.task_type === 'quiz'
                                ? linkedQuiz ? quizTaskSummary(linkedQuiz) : '测验'
                                : `${linkedSource?.title ?? ''} · ${goalText(t)}`}
                            {Number(t.completed) ? ' · 已完成' : ''}
                          </small>
                          {linkedQuiz && (
                            <button onClick={() => linkedQuiz.questions.length ? openQuiz(linkedQuiz.id) : go('测验')}>
                              {linkedQuiz.questions.length ? '开始作答' : '前往测验'}
                            </button>
                          )}
                          {actions(t.id)}
                        </div>
                      );
                    })}
                </article>
              ))}
            </>
          )}
          </div>
          {assistantVisible && (
            <AssistantPanel
              project={{ ...project, permissionMode }}
              workspace={data}
              draft={assistantDraft}
              onDraftChange={setAssistantDraft}
              onClose={() => setAssistantOpen(false)}
              onChanged={() => void run()}
            />
          )}
        </div>
      )}
    </section>
  );
}
