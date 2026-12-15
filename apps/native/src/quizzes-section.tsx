import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  bestQuizAttempt,
  changeQuizQuestionType,
  createQuizQuestionDraft,
  MAX_QUIZ_OPTIONS,
  quizQuestionOptions,
  removeQuizQuestionOption,
  selectQuizAnswer,
  sortDecks,
  type ProjectRepository,
  type Quiz,
  type QuizAttempt,
  type QuizQuestion,
  type QuizQuestionInput,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { Insets } from './insets';
import type { ThemeColors } from './theme';

type QuizContext = {
  projectId: string;
  data: Workspace;
  colors: ThemeColors;
  repo: ProjectRepository;
  refresh: () => Promise<void>;
};

const questionTypes = { single: '单选题', multiple: '多选题', boolean: '判断题' } as const;
const scoringRule = '每题 1 分。多选题必须选全且不多选，部分正确不得分。';
const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 6 } as const;
const stack = { gap: 12 };

function panel(colors: ThemeColors) {
  return { padding: 12, gap: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface };
}

function heading(colors: ThemeColors) {
  return { color: colors.ink, fontSize: 18, fontWeight: '600' } as const;
}

const QuizButton = forwardRef<View, {
  children: string;
  colors: ThemeColors;
  onPress: () => void;
  label?: string;
  disabled?: boolean;
  active?: boolean;
  choice?: 'checkbox' | 'radio';
  danger?: boolean;
}>(function QuizButton(
  { children, colors, onPress, label, disabled = false, active = false, choice, danger = false },
  ref,
) {
  const press = () => { if (!disabled) onPress(); };
  return (
    <Pressable
      ref={ref}
      accessibilityRole={choice ?? 'button'}
      accessibilityLabel={label ?? children}
      accessibilityState={choice ? { disabled, checked: active } : { disabled }}
      disabled={disabled}
      onPress={press}
      onAccessibilityTap={press}
      style={{
        padding: 11,
        minHeight: 44,
        borderRadius: 10,
        borderColor: danger ? colors.danger : active ? colors.accent : colors.controlBorder,
        borderWidth: 1,
        backgroundColor: active ? colors.selected : colors.surface,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: danger ? colors.danger : colors.accent }}>{children}</Text>
    </Pressable>
  );
});

function QuizScreen({ children, colors, onClose }: {
  children: ReactNode;
  colors: ThemeColors;
  onClose: () => void;
}) {
  return (
    <Modal visible onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.canvas }}>
        <Insets>{children}</Insets>
      </View>
    </Modal>
  );
}

const screenContent = { padding: 16, width: '100%', maxWidth: 840, alignSelf: 'center', ...stack } as const;

function useQuizAction() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function perform(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return { busy, error, perform, clearError: () => setError(''), canClose: () => !pending.current };
}

function QuizQuestionEditor({ question, quizId, projectId, repo, colors, refresh, onClose }: {
  question?: QuizQuestion;
  quizId: string;
  onClose: () => void;
} & Omit<QuizContext, 'data'>) {
  const [draft, setDraft] = useState<QuizQuestionInput>(() => createQuizQuestionDraft(question));
  const { busy, error, perform, canClose } = useQuizAction();
  const close = () => { if (canClose()) onClose(); };

  function field(label: string, value: string, onChangeText: (text: string) => void, multiline = false) {
    return (
      <View style={{ gap: 4 }}>
        <Text style={{ color: colors.ink }}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          editable={!busy}
          multiline={multiline}
          style={[panel(colors), { color: colors.ink, minHeight: multiline ? 72 : 44, textAlignVertical: 'top' }]}
        />
      </View>
    );
  }

  function changeType(type: QuizQuestion['type']) {
    setDraft((d) => changeQuizQuestionType(d, type));
  }

  return (
    <QuizScreen colors={colors} onClose={close}>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={screenContent}>
        <Text accessibilityRole="header" style={heading(colors)}>{question ? '编辑题目' : '新增题目'}</Text>
        <View style={row}>
          {(['single', 'multiple', 'boolean'] as const).map((type) => (
            <QuizButton key={type} colors={colors} disabled={busy} choice="radio" active={draft.type === type} onPress={() => changeType(type)}>
              {questionTypes[type]}
            </QuizButton>
          ))}
        </View>
        <Text style={{ color: colors.muted }}>{scoringRule}</Text>
        {field('题干', draft.prompt, (prompt) => setDraft((d) => ({ ...d, prompt })), true)}
        {quizQuestionOptions(draft).map((option, index) => (
          <View key={index} style={panel(colors)}>
            {draft.type === 'boolean'
              ? <Text style={{ color: colors.ink }}>{option}</Text>
              : field(`选项 ${index + 1}`, option, (value) => setDraft((d) => ({
                  ...d, options: d.options.map((text, i) => i === index ? value : text),
                })))}
            <View style={row}>
              <QuizButton
                colors={colors}
                disabled={busy}
                choice={draft.type === 'multiple' ? 'checkbox' : 'radio'}
                active={draft.answer.includes(index)}
                label={`设为正确答案：${draft.type === 'boolean' ? option : `选项 ${index + 1}`}`}
                onPress={() => setDraft((d) => ({ ...d, answer: selectQuizAnswer(d.type, d.answer, index) }))}
              >
                {draft.answer.includes(index) ? '✓ 正确答案' : '设为正确答案'}
              </QuizButton>
              {draft.type !== 'boolean' && draft.options.length > 2 && (
                <QuizButton colors={colors} disabled={busy} label={`移除选项 ${index + 1}`} onPress={() => setDraft((d) => removeQuizQuestionOption(d, index))}>
                  移除选项
                </QuizButton>
              )}
            </View>
          </View>
        ))}
        {draft.type !== 'boolean' && draft.options.length < MAX_QUIZ_OPTIONS && (
          <QuizButton colors={colors} disabled={busy} onPress={() => setDraft((d) => ({ ...d, options: [...d.options, ''] }))}>
            添加选项
          </QuizButton>
        )}
        <Text style={{ color: colors.muted }}>{draft.type === 'multiple' ? '请至少选定两个正确答案。' : '请选择一个正确答案。'}</Text>
        {field('解析', draft.explanation, (explanation) => setDraft((d) => ({ ...d, explanation })), true)}
        {!!error && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text>}
        <View style={row}>
          <QuizButton colors={colors} disabled={busy} onPress={() => void perform(async () => {
            await repo.saveQuizQuestion(projectId, quizId, { ...draft, options: [...quizQuestionOptions(draft)] });
            await refresh();
            onClose();
          })}>保存题目</QuizButton>
          <QuizButton colors={colors} disabled={busy} onPress={close}>取消</QuizButton>
        </View>
      </ScrollView>
    </QuizScreen>
  );
}

function WrongToDeck({ quizId, attempt, colors, data, projectId, repo, refresh }: QuizContext & {
  quizId: string;
  attempt: QuizAttempt;
}) {
  const { busy, error, perform, clearError } = useQuizAction();
  const [open, setOpen] = useState(false);
  const [deckId, setDeckId] = useState('');
  const [status, setStatus] = useState('');
  const wrongCount = attempt.results.filter((r) => !r.correct).length;
  const decks = sortDecks(data.decks);
  const selectedDeck = decks.find((deck) => deck.id === deckId);

  if (!wrongCount) return null;

  return (
    <View style={{ gap: 8 }}>
      {!open ? (
        <View style={row}>
          <QuizButton colors={colors} onPress={() => {
            clearError();
            setStatus('');
            setOpen(true);
          }}>{`错题转卡（${wrongCount} 道）`}</QuizButton>
        </View>
      ) : (
        <>
          <Text style={{ color: colors.ink }}>选择目标牌组</Text>
          {decks.length === 0 && <Text style={{ color: colors.muted }}>暂无牌组，请先在「目录」创建牌组任务点。</Text>}
          <View style={row}>
            {decks.map((deck) => (
              <QuizButton key={deck.id} colors={colors} disabled={busy} choice="radio" active={deck.id === deckId} onPress={() => setDeckId(deck.id)}>
                {deck.title}
              </QuizButton>
            ))}
          </View>
          {!!error && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text>}
          <View style={row}>
            {decks.length > 0 && (
              <QuizButton colors={colors} disabled={busy || !selectedDeck} onPress={() => {
                if (!selectedDeck) return;
                void perform(async () => {
                  const result = await repo.quizWrongToDeck(projectId, quizId, attempt.id, selectedDeck.id);
                  setStatus(`「${selectedDeck.title}」已新增 ${result.added} 张卡片，跳过 ${result.skipped} 张重复卡片。`);
                  setOpen(false);
                  await refresh();
                });
              }}>确认转卡</QuizButton>
            )}
            <QuizButton colors={colors} disabled={busy} onPress={() => setOpen(false)}>取消</QuizButton>
          </View>
        </>
      )}
      {!!status && <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>{status}</Text>}
    </View>
  );
}

function quizStats(quiz: Quiz) {
  const latest = quiz.attempts[0];
  const best = bestQuizAttempt(quiz.attempts);
  return `累计作答 ${quiz.attemptCount} 次 · 最近 ${latest ? `${latest.score}/${latest.total}` : '—'} · 最高 ${best ? `${best.score}/${best.total}` : '—'}`;
}

function QuizPanel({
  quiz,
  onStart,
  onNavigateTrigger,
  registerStart,
  ...context
}: QuizContext & {
  quiz: Quiz;
  onStart: (id: string) => void;
  onNavigateTrigger?: (key: string) => void;
  registerStart?: (quizId: string, target: View | null) => void;
}) {
  const { colors, projectId, repo, refresh } = context;
  const [editor, setEditor] = useState<{ question?: QuizQuestion }>();
  const [deletion, setDeletion] = useState<string>();
  const [showQuestions, setShowQuestions] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const { busy, error, perform, clearError } = useQuizAction();

  return (
    <View style={panel(colors)}>
      <Text accessibilityRole="header" style={heading(colors)}>{quiz.title}</Text>
      <Text style={{ color: colors.muted }}>{quiz.questions.length} 道题 · {quizStats(quiz)}</Text>
      <View style={row}>
        <QuizButton
          ref={(node) => registerStart?.(quiz.id, node)}
          colors={colors}
          active
          disabled={busy || !quiz.questions.length}
          onPress={() => {
            onNavigateTrigger?.(`quiz:start:${quiz.id}`);
            onStart(quiz.id);
          }}
        >
          开始作答
        </QuizButton>
        <QuizButton colors={colors} disabled={busy} onPress={() => {
          setShowQuestions(true);
          setEditor({});
        }}>新增题目</QuizButton>
        <QuizButton colors={colors} disabled={busy} onPress={() => setShowQuestions(!showQuestions)}>
          {showQuestions ? '收起题目' : '管理题目'}
        </QuizButton>
        <QuizButton colors={colors} disabled={busy} onPress={() => setShowHistory(!showHistory)}>
          {showHistory ? '收起历史' : '作答历史'}
        </QuizButton>
      </View>
      {editor && (
        <QuizQuestionEditor {...context} quizId={quiz.id} question={editor.question} onClose={() => setEditor(undefined)} />
      )}
      {!quiz.questions.length && <Text style={{ color: colors.muted }}>请先新增题目，再开始作答。</Text>}
      {showQuestions && quiz.questions.map((q, index) => (
        <View key={q.id} style={panel(colors)}>
          <Text style={{ color: colors.ink }}>{index + 1}. [{questionTypes[q.type]}] {q.prompt}</Text>
          {deletion === q.id ? (
            <>
              <Text style={{ color: colors.ink }}>确定删除这道题？历史作答记录不受影响。</Text>
              {!!error && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text>}
              <View style={row}>
                <QuizButton colors={colors} danger disabled={busy} onPress={() => void perform(async () => {
                  await repo.deleteQuizQuestion(projectId, quiz.id, q.id);
                  setDeletion(undefined);
                  await refresh();
                })}>确认删除</QuizButton>
                <QuizButton colors={colors} disabled={busy} onPress={() => setDeletion(undefined)}>取消</QuizButton>
              </View>
            </>
          ) : (
            <View style={row}>
              <QuizButton colors={colors} disabled={busy} label={`编辑第 ${index + 1} 题`} onPress={() => setEditor({ question: q })}>编辑</QuizButton>
              <QuizButton colors={colors} disabled={busy} label={`删除第 ${index + 1} 题`} onPress={() => {
                clearError();
                setDeletion(q.id);
              }}>删除</QuizButton>
            </View>
          )}
        </View>
      ))}
      {showHistory && (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="header" style={heading(colors)}>作答历史</Text>
          {quiz.attempts.length === 0 && <Text style={{ color: colors.muted }}>暂无作答记录。</Text>}
          {quiz.attempts.map((attempt) => (
            <View key={attempt.id} style={panel(colors)}>
              <Text style={{ color: colors.ink }}>第 {attempt.number} 次 · {attempt.score}/{attempt.total} 分 · 共 {attempt.total} 道题</Text>
              <Text style={{ color: colors.muted }}>{new Date(attempt.submittedAt).toLocaleString()}</Text>
              <WrongToDeck {...context} quizId={quiz.id} attempt={attempt} />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

export function NativeQuizzesSection({
  onGoOutline,
  onStart,
  onNavigateTrigger,
  restoreFocusKey,
  onFocusUnavailable,
  ...context
}: QuizContext & {
  onGoOutline: () => void;
  onStart: (id: string) => void;
  onNavigateTrigger?: (key: string) => void;
  restoreFocusKey?: string | null;
  onFocusUnavailable?: () => void;
}) {
  const { data, colors } = context;
  const focusTargets = useRef<Record<string, View | null>>({});
  useEffect(() => {
    if (!restoreFocusKey?.startsWith('quiz:start:')) return;
    if (!focusNativeView(focusTargets.current[restoreFocusKey])) {
      onFocusUnavailable?.();
    }
  }, [restoreFocusKey]);
  return (
    <View style={stack}>
      <View style={panel(colors)}>
        <Text accessibilityRole="header" style={heading(colors)}>测验</Text>
        <Text style={{ color: colors.muted }}>{scoringRule}</Text>
        {data.quizzes.length === 0 && <Text style={{ color: colors.muted }}>暂无测验。添加测验任务点会自动创建同名测验。</Text>}
        <View style={row}>
          <QuizButton colors={colors} onPress={onGoOutline}>前往目录创建测验任务点</QuizButton>
        </View>
      </View>
      {data.quizzes.map((quiz) => (
        <QuizPanel
          key={quiz.id}
          {...context}
          quiz={quiz}
          onStart={onStart}
          onNavigateTrigger={onNavigateTrigger}
          registerStart={(quizId, target) => {
            focusTargets.current[`quiz:start:${quizId}`] = target;
          }}
        />
      ))}
    </View>
  );
}

function answerText(question: QuizQuestion, indices: number[]) {
  return indices.map((i) => question.options[i]).join('、') || '未作答';
}

export function NativeQuizSession({ quiz, onClose, ...context }: QuizContext & { quiz: Quiz; onClose: () => void }) {
  const { colors, projectId, repo, refresh } = context;
  const [questions] = useState(quiz.questions);
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  const [attempt, setAttempt] = useState<QuizAttempt>();
  const { busy, error, perform, canClose } = useQuizAction();
  const pickedCount = questions.filter((q) => answers[q.id]?.length).length;
  const allAnswered = questions.length > 0 && pickedCount === questions.length;
  const close = () => { if (canClose()) onClose(); };
  const currentQuiz = attempt && !quiz.attempts.some((a) => a.id === attempt.id)
    ? { ...quiz, attemptCount: attempt.number, attempts: [attempt, ...quiz.attempts] }
    : quiz;

  return (
    <QuizScreen colors={colors} onClose={close}>
      <ScrollView key={attempt?.id ?? 'answering'} style={{ flex: 1 }} contentContainerStyle={screenContent}>
        <View style={panel(colors)}>
          <View style={row}>
            <QuizButton colors={colors} disabled={busy} onPress={close}>退出测验</QuizButton>
          </View>
          <Text accessibilityRole="header" style={heading(colors)}>{quiz.title}</Text>
          {attempt ? (
            <>
              <Text accessibilityLiveRegion="polite" style={heading(colors)}>作答结果：{attempt.score}/{attempt.total} 分</Text>
              <Text style={{ color: colors.muted }}>{quizStats(currentQuiz)}</Text>
              <WrongToDeck {...context} quizId={quiz.id} attempt={attempt} />
            </>
          ) : (
            <>
              <Text style={{ color: colors.muted }}>{scoringRule}</Text>
              <Text style={{ color: colors.ink }}>已作答 {pickedCount} / {questions.length}</Text>
            </>
          )}
        </View>
        {attempt ? attempt.results.map(({ question, selected, correct }, index) => (
          <View key={question.id} style={panel(colors)}>
            <Text style={{ color: colors.ink }}>{index + 1}. {question.prompt}</Text>
            <Text style={{ color: correct ? colors.accent : colors.danger }}>{correct ? '回答正确' : '回答错误'}</Text>
            <Text style={{ color: colors.ink }}>你的答案：{answerText(question, selected)}</Text>
            <Text style={{ color: colors.ink }}>正确答案：{answerText(question, question.answer)}</Text>
            <Text style={{ color: colors.ink }}>解析：{question.explanation}</Text>
          </View>
        )) : (
          <>
            {questions.map((q, index) => (
              <View key={q.id} style={panel(colors)}>
                <Text style={{ color: colors.ink }}>{index + 1}. [{questionTypes[q.type]}] {q.prompt}</Text>
                {q.options.map((option, i) => (
                  <QuizButton key={i} colors={colors} disabled={busy} choice={q.type === 'multiple' ? 'checkbox' : 'radio'}
                    label={`第 ${index + 1} 题，${option}`}
                    active={Boolean(answers[q.id]?.includes(i))}
                    onPress={() => setAnswers((prev) => ({ ...prev, [q.id]: selectQuizAnswer(q.type, prev[q.id] ?? [], i) }))}
                  >
                    {answers[q.id]?.includes(i) ? `✓ ${option}` : option}
                  </QuizButton>
                ))}
              </View>
            ))}
            {!!error && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text>}
            {!allAnswered && <Text style={{ color: colors.muted }}>请完成所有题目后提交。</Text>}
            <QuizButton colors={colors} active disabled={!allAnswered || busy} onPress={() => void perform(async () => {
              const result = await repo.submitQuiz(projectId, quiz.id, answers);
              setAttempt(result);
              await refresh();
            })}>提交作答</QuizButton>
          </>
        )}
      </ScrollView>
    </QuizScreen>
  );
}
