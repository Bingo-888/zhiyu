import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Platform, Pressable, Text, TextInput, View } from 'react-native';
import {
  deckCards,
  dueCards,
  goalText,
  outlineDeletionMessage,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  quizTaskSummary,
  type PermissionMode,
  type ProjectRepository,
  type ReaderPreferencesStore,
  type Workspace,
  type Project,
} from '@zhiyu/storage';
import { NativeCardsSection } from './cards-section';
import { NativeQuizSession, NativeQuizzesSection } from './quizzes-section';
import { NativeReviewSection } from './review-section';
import { material } from './storage';
import { Reader } from './reader';
import { VideoPlayer } from './video';
import type { NativeReaderAppearance } from './reader-bridge';
import { generate } from './materials';
import type { ThemeColors } from './theme';

const permissionHelp = {
  confirm: '先执行安全操作，删除或跨父移动等危险操作须由你确认。',
  review: '每批操作先由一次独立的模型调用审核，无法获得有效审核时不执行。',
  trust: '无需确认或审核，AI 可直接执行项目操作。',
} satisfies Record<PermissionMode, string>;

function Thumbnail({ id, video }: { id: string; video: boolean }) {
  const [uri, set] = useState('');
  useEffect(() => {
    void material('thumbnail', id)
      .then(set)
      .catch(() => {});
  }, [id]);
  return uri ? (
    <Image source={{ uri }} style={{ width: video ? 160 : 72, height: video ? 90 : 108 }} />
  ) : null;
}

export function Center({
  repo,
  project,
  colors,
  appearance,
  readerPreferences,
  onPreferencesSynced,
  back,
  showReader,
  assistantOpen,
  onToggleAssistant,
  onAssistantExcerpt,
  onProjectChanged,
  refreshToken,
}: {
  repo: ProjectRepository;
  project: Project;
  colors: ThemeColors;
  appearance: NativeReaderAppearance;
  readerPreferences: ReaderPreferencesStore | null;
  onPreferencesSynced: (store: ReaderPreferencesStore) => void;
  back: () => void;
  showReader: (reader?: React.ReactElement) => void;
  assistantOpen: boolean;
  onToggleAssistant: () => void;
  onAssistantExcerpt: (projectId: string, draft: string) => void;
  onProjectChanged: (project: Project) => void;
  refreshToken: number;
}) {
  const [tab, go] = useState('首页');
  const [name, rename] = useState(project.title);
  const [draft, setDraft] = useState(name);
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState('');
  const [confirm, ask] = useState<{ message: string; action: () => Promise<unknown> }>();
  const [editor, edit] = useState<{ task: boolean; taskType?: 'material' | 'deck' | 'quiz'; key?: string }>();
  const [title, label] = useState('');
  const [parent, move] = useState('');
  const [source, choose] = useState('');
  const [range, change] = useState('');
  const [reviewDeckId, setReviewDeckId] = useState<string | undefined>();
  const [quizId, setQuizId] = useState<string>();
  const [savingPermission, setSavingPermission] = useState(false);
  const permissionWrite = useRef(false);
  const readerOpen = useRef(0);
  const id = project.id;
  const ink = { color: colors.ink };
  const panel = {
    backgroundColor: colors.surface,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    padding: 12,
    borderRadius: 12,
    gap: 10,
  };
  const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 6 } as const;
  function button(text: string, press: () => void, active = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        onAccessibilityTap={press}
        accessibilityState={{ selected: active }}
        onPress={press}
        style={{
          padding: 11,
          minHeight: 44,
          borderRadius: 10,
          backgroundColor: active ? colors.selected : colors.surface,
          borderColor: colors.controlBorder,
          borderWidth: 1,
        }}
      >
        <Text style={{ color: colors.accent }}>{text}</Text>
      </Pressable>
    );
  }
  function field(hint: string, value: string, onChangeText: (text: string) => void) {
    return (
      <TextInput
        accessibilityLabel={hint}
        placeholder={hint}
        placeholderTextColor={colors.muted}
        style={[panel, ink]}
        value={value}
        onChangeText={onChangeText}
      />
    );
  }
  const run = useCallback(async (action?: () => Promise<unknown>) => {
    try {
      fail('');
      await action?.();
      const next = await repo.workspace(id);
      set(next);
      repo.scheduleCovers(id, next.sources, (s) => generate(repo, id, s), {
        refresh: () => void run(),
        fail: (e) => fail(e.message),
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败');
    }
  }, [id, repo]);
  useEffect(() => {
    void run();
  }, [run, refreshToken]);
  function open(task: boolean, key?: string, preferredType?: 'quiz') {
    const c = data?.chapters.find((x) => x.id === key);
    const t = data?.tasks.find((x) => x.id === key);
    const s = data?.sources.find((x) => x.id === t?.source_id) ?? data?.sources[0];
    const resolvedTaskType = preferredType ?? (t?.task_type === 'quiz' ? 'quiz'
      : t?.task_type === 'deck' ? 'deck'
      : t || data?.sources.length ? 'material' : 'deck');
    edit({ task, taskType: resolvedTaskType, key });
    label(c?.title || t?.title || '');
    move(c?.parent_id || t?.chapter_id || (task ? data?.chapters[0]?.id : '') || '');
    choose(s?.id || '');
    change(t?.task_type === 'material' ? goalText(t) : '');
  }
  function actions(key: string, task: boolean) {
    return (
      <View style={row}>
        {button('编辑', () => open(task, key))}
        {button('上移', () => run(() => repo.shift(id, key, -1)))}
        {button('下移', () => run(() => repo.shift(id, key, 1)))}
        {button('删除', () =>
          ask({ message: outlineDeletionMessage(data, key), action: () => repo.removeNode(id, key) }),
        )}
      </View>
    );
  }
  const next = data?.sources.find(s => s.id === data.next?.source_id);
  const nextDeck = data?.next?.task_type === 'deck'
    ? data.decks.find((d) => d.taskPointId === data.next?.id)
    : undefined;
  const nextQuiz = data?.next?.task_type === 'quiz'
    ? data.quizzes.find((q) => q.taskPointId === data.next?.id)
    : undefined;
  const activeQuiz = data?.quizzes.find((quiz) => quiz.id === quizId);
  function quizTaskAction(quiz: Workspace['quizzes'][number]) {
    return button(quiz.questions.length ? '开始作答' : '前往测验', () => {
      if (quiz.questions.length) setQuizId(quiz.id);
      else go('测验');
    });
  }
  const dueTotal = data ? dueCards(data.cards).length : 0;
  const syncWorkspace = useCallback(() => { void run(); }, [run]);
  function setReading(source: Workspace['sources'][number]) {
    const readerKey = `${source.id}:${++readerOpen.current}`;
    const videos = data?.sources.filter((s) => s.kind === 'video') ?? [];
    const playlist = videos.map((s) => ({ id: s.id, title: s.title }));
    const openById = (targetId: string) => {
      const target = data?.sources.find((s) => s.id === targetId);
      if (target) setReading(target);
    };
    const close = () => {
      showReader();
      void repo.getProject(id).then(p => p ? run() : back()).catch(() => void run());
    };
    if (source.kind === 'video' && Platform.OS === 'android') {
      showReader(<VideoPlayer key={readerKey} source={source} project={id} repo={repo}
        playlist={videos}
        colors={colors}
        onSync={syncWorkspace}
        onOpenSource={openById}
        close={close} />);
      return;
    }
    showReader(<Reader key={readerKey} source={source} project={id} repo={repo}
      appearance={appearance}
      preferencesStore={readerPreferences}
      playlist={playlist}
      onOpenSource={openById}
      onSync={syncWorkspace}
      onPreferencesSynced={onPreferencesSynced}
      onAssistantExcerpt={(draft) => onAssistantExcerpt(id, draft)}
      close={close} />);
  }
  const kind = data?.sources.find((x) => x.id === source)?.kind;
  async function setPermission(mode: PermissionMode) {
    if (permissionWrite.current || mode === project.permissionMode) return;
    permissionWrite.current = true;
    setSavingPermission(true);
    fail('');
    try {
      onProjectChanged(await repo.setProjectPermissionMode(id, mode));
    } catch (error) {
      fail(error instanceof Error ? error.message : '保存 AI 权限失败');
    } finally {
      permissionWrite.current = false;
      setSavingPermission(false);
    }
  }
  return (
    <View style={{ gap: 12 }}>
      {tab !== '复习' && (
        <>
          <View style={row}>
            {button('返回项目', back)}
            {button('项目设置', () => go('项目设置'))}
            {button('AI 助手', onToggleAssistant, assistantOpen)}
          </View>
          <Text accessibilityRole="header" style={[ink, { fontSize: 22 }]}>
            {name}
          </Text>
          <View style={row}>
            {['首页', '目录', '更多'].map((t) => (
              <View key={t}>
                {button(
                  t,
                  () => {
                    go(t);
                    ask(undefined);
                    edit(undefined);
                  },
                  tab === t,
                )}
              </View>
            ))}
          </View>
        </>
      )}
      {!!error && <Text style={{ color: colors.danger }}>{error}</Text>}
      {confirm && (
        <View style={panel}>
          <Text style={ink}>{confirm.message}</Text>
          {button('确认删除', () => {
            void run(confirm.action);
            ask(undefined);
          })}
          {button('取消', () => ask(undefined))}
        </View>
      )}
      {data && (
        <>
          {tab === '首页' && (
            <View style={panel}>
              <Text style={ink}>
                已完成 {data.done} / {data.tasks.length}
              </Text>
              <Text style={ink}>下一项 · {data.next?.title || '暂无待完成任务'}</Text>
              {next && button(next.kind === 'video' ? '播放' : '阅读', () => setReading(next))}
              {nextQuiz && <><Text style={ink}>{quizTaskSummary(nextQuiz)}</Text>{quizTaskAction(nextQuiz)}</>}
              {nextDeck &&
                button(
                  dueCards(deckCards(data.cards, nextDeck.id)).length > 0 ? '前往复习' : '前往卡片',
                  () => {
                    if (dueCards(deckCards(data.cards, nextDeck.id)).length > 0) {
                      setReviewDeckId(nextDeck.id);
                      go('复习');
                    } else {
                      go('卡片');
                    }
                  },
                )}
              {dueTotal > 0 &&
                button(`开始复习（${dueTotal}）`, () => {
                  setReviewDeckId(undefined);
                  go('复习');
                })}
              <Text style={ink}>最近活动</Text>
              {data.recent.map((x) => (
                <Text key={x.id} style={ink}>
                  {x.title} · {new Date(Number(x.updated_at)).toLocaleString()}
                </Text>
              ))}
            </View>
          )}
          {tab === '项目设置' && (
            <View style={panel}>
               {field('项目名称', draft, setDraft)}
               {button('保存名称', () => run(async () => {
                 const saved = await repo.renameProject(id, draft);
                 rename(saved.title);
                 onProjectChanged(saved);
               }))}
                <Text style={ink}>
                  {data.sources.length} 份资料 · {data.chapters.length} 个章节 · {data.tasks.length} 个任务点 · {data.decks.length} 个牌组 · {data.cards.length} 张卡片
                </Text>
                <Text accessibilityRole="header" style={ink}>AI 权限模式</Text>
                <View style={{ gap: 8 }}>
                 {PERMISSION_MODES.map((mode) => {
                   const checked = project.permissionMode === mode;
                   const chooseMode = () => void setPermission(mode);
                   return (
                     <Pressable
                       key={mode}
                       accessibilityRole="radio"
                        accessibilityLabel={PERMISSION_MODE_LABELS[mode]}
                        accessibilityHint={permissionHelp[mode]}
                       accessibilityState={{ checked, disabled: savingPermission }}
                       disabled={savingPermission}
                       onPress={chooseMode}
                       onAccessibilityTap={chooseMode}
                       style={[panel, { minHeight: 44, backgroundColor: checked ? colors.selected : colors.surface }]}
                     >
                        <Text style={{ color: checked ? colors.accent : colors.ink }}>{PERMISSION_MODE_LABELS[mode]}</Text>
                        <Text style={{ color: colors.muted }}>{permissionHelp[mode]}</Text>
                     </Pressable>
                   );
                 })}
               </View>
            </View>
          )}
          {['更多', '资料', '卡片', '测验'].includes(tab) && (
            <View style={row}>
              {['资料', '卡片', '测验'].map((t) => (
                <View key={t}>{button(t, () => go(t), tab === t)}</View>
              ))}
            </View>
          )}
          {tab === '卡片' && (
            <NativeCardsSection
              project={project}
              data={data}
              colors={colors}
              repo={repo}
              run={run}
              onGoOutline={() => go('目录')}
              onStartReview={(deckId) => {
                setReviewDeckId(deckId);
                go('复习');
              }}
            />
          )}
          {tab === '复习' && (
            <NativeReviewSection
              project={project}
              data={data}
              deckId={reviewDeckId}
              colors={colors}
              repo={repo}
              run={run}
              onBackToCards={() => go('卡片')}
            />
          )}
          {tab === '测验' && (
            <NativeQuizzesSection
              projectId={id}
              data={data}
              colors={colors}
              repo={repo}
              refresh={run}
              onGoOutline={() => {
                go('目录');
                if (data.chapters.length > 0) open(true, undefined, 'quiz');
                else open(false);
              }}
              onStart={setQuizId}
            />
          )}
          {activeQuiz && (
            <NativeQuizSession
              key={activeQuiz.id}
              quiz={activeQuiz}
              projectId={id}
              data={data}
              colors={colors}
              repo={repo}
              refresh={run}
              onClose={() => setQuizId(undefined)}
            />
          )}
          {tab === '资料' && (
            <>
              {button('导入资料', () =>
                run(async () => {
                  try {
                    await repo.importSource(id, async (key) => {
                      const picked = await material('pick', key);
                      if (!picked) throw new Error('已取消选择');
                      return JSON.parse(picked);
                    });
                  } catch (e) {
                    if (!(e instanceof Error && e.message === '已取消选择')) throw e;
                  }
                }),
              )}
              {data.sources.map((s) => {
                const meta = JSON.parse(s.meta_json || '{}');
                const refs = data.tasks.filter((t) => t.source_id === s.id).map((t) => t.title);
                return (
                  <View key={s.id} style={panel}>
                    {s.thumb_state === 'deleting' && <Text style={ink}>请重试移除</Text>}
                    {s.thumb_state === 'ready' && <Thumbnail id={s.id} video={s.kind === 'video'} />}
                    <Text style={ink}>
                      {s.title}{' '}
                      {meta.pages
                        ? meta.pages + ' 页'
                        : meta.duration
                          ? Number(meta.duration.toFixed(2)) + ' 秒'
                          : meta.author}
                    </Text>
                    {s.thumb_state === 'pending' && <Text style={ink}>正在生成封面…</Text>}
                    {s.thumb_state === 'failed' &&
                      button('重试生成封面', () => run(() => generate(repo, id, s)))}
                    {button(s.kind === 'video' ? '播放' : '阅读', () => setReading(s))}
                    {button('移除', () =>
                      ask({
                        message:
                          '移除「' +
                          s.title +
                          '」、文件、封面、标注和引用任务点？' +
                          (refs.join('、') || '无引用'),
                        action: () => repo.removeSource(id, s.id),
                      }),
                    )}
                  </View>
                );
              })}
            </>
          )}
          {tab === '目录' && (
            <>
              <View style={row}>
                {button('添加章节', () => open(false))}
                {button('添加任务', () => open(true))}
              </View>
              {editor && (
                <View style={panel}>
                  {editor.task && !editor.key && (
                    <View style={row}>
                      {data.sources.length > 0 &&
                        button(
                          '资料任务点',
                          () => edit({ ...editor, taskType: 'material' }),
                          editor.taskType === 'material',
                        )}
                      {button(
                        '牌组任务点',
                        () => edit({ ...editor, taskType: 'deck' }),
                        editor.taskType === 'deck',
                      )}
                      {button(
                        '测验任务点',
                        () => edit({ ...editor, taskType: 'quiz' }),
                        editor.taskType === 'quiz',
                      )}
                    </View>
                  )}
                  {field(!editor.task ? '章节名称'
                    : editor.taskType === 'quiz' ? '测验名称'
                    : editor.taskType === 'deck' ? '牌组名称' : '任务名称', title, label)}
                  <Text style={ink}>所属章节</Text>
                  <View style={row}>
                    {!editor.task && button('顶级章节', () => move(''), !parent)}
                    {data.chapters.map((c) => (
                      <View key={c.id}>
                        {button('　'.repeat(c.depth - 1) + c.title, () => move(c.id), parent === c.id)}
                      </View>
                    ))}
                  </View>
                  {editor.task && editor.taskType === 'material' && (
                    <>
                      <Text style={ink}>引用资料</Text>
                      {data.sources.map((s) => (
                        <View key={s.id}>{button(s.title, () => choose(s.id), s.id === source)}</View>
                      ))}
                      {field(
                        kind === 'video'
                          ? '秒数 0-60 或 90%'
                          : kind === 'book'
                            ? '章节序号，例如 2'
                            : '页码，例如 1-5',
                        range,
                        change,
                      )}
                    </>
                  )}
                  {button('保存', () =>
                    run(async () => {
                      if (editor.task) {
                         if (editor.taskType === 'deck') {
                           await repo.saveDeckTask(id, { chapter: parent, title, id: editor.key });
                         } else if (editor.taskType === 'quiz') {
                           if (editor.key) {
                             const quiz = data.quizzes.find((q) => q.taskPointId === editor.key);
                             if (!quiz) throw new Error('找不到此任务点关联的测验');
                             await repo.updateQuizTask(id, quiz.id, title, parent);
                           } else {
                             await repo.createQuizTask(id, parent, title);
                           }
                         } else {
                          await repo.saveTask(id, { chapter: parent, title, source, range, id: editor.key });
                        }
                      } else {
                        await repo.chapter(id, title, parent || null, editor.key);
                      }
                      edit(undefined);
                    }),
                  )}
                  {button('取消', () => edit(undefined))}
                </View>
              )}
              {data.chapters.map((c) => (
                <View key={c.id} style={[panel, { marginLeft: (c.depth - 1) * 12 }]}>
                  <Text style={ink}>{c.title} · 已完成 {c.done} / {c.total}</Text>
                  {actions(c.id, false)}
                  {data.tasks
                    .filter((t) => t.chapter_id === c.id)
                    .map((t) => {
                      const linkedDeck =
                        t.task_type === 'deck' ? data.decks.find((d) => d.taskPointId === t.id) : undefined;
                      const linkedQuiz =
                        t.task_type === 'quiz' ? data.quizzes.find((q) => q.taskPointId === t.id) : undefined;
                      return (
                        <View key={t.id}>
                          <Text style={ink}>
                            {t.title} ·{' '}
                            {t.task_type === 'deck'
                              ? `牌组 · ${linkedDeck ? deckCards(data.cards, linkedDeck.id).length : 0} 张卡片`
                              : t.task_type === 'quiz'
                                ? linkedQuiz ? quizTaskSummary(linkedQuiz) : '测验'
                                : `${data.sources.find((s) => s.id === t.source_id)?.title ?? ''} · ${goalText(t)}`}
                            {Number(t.completed) ? ' · 已完成' : ''}
                          </Text>
                          {linkedQuiz && quizTaskAction(linkedQuiz)}
                          {actions(t.id, true)}
                        </View>
                      );
                    })}
                </View>
              ))}
            </>
          )}
        </>
      )}
    </View>
  );
}
