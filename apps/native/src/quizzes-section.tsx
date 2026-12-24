import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Animated,
  Easing,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {
  space,
  styleTokens,
  typography,
  motionTokens,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  buildProjectQuizzes,
  changeQuizQuestionType,
  createQuizQuestionDraft,
  MAX_QUIZ_OPTIONS,
  normalizeQuizQuestion,
  quizQuestionOptions,
  quizResultSummary,
  removeQuizQuestionOption,
  selectQuizAnswer,
  sortDecks,
  type ProjectQuizAttemptView,
  type ProjectQuizView,
  type ProjectRepository,
  type Quiz,
  type QuizAttempt,
  type QuizQuestion,
  type QuizQuestionInput,
  type QuizQuestionType,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { FeedbackPressable } from './feedback';
import {
  quizzesArrivalTarget,
  scheduleSearchArrivalFocus,
  searchArrivalHighlight,
  type ArrivalFocusScheduler,
  type QuizArrivalTarget,
} from './search-arrival-native';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  EmptyState,
  SurfaceCard,
} from './ui';

const arrivalFrameScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

type QuizContext = {
  projectId: string;
  data: Workspace;
  colors: ThemeColors;
  repo: ProjectRepository;
  refresh: () => Promise<void>;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
  windowHeight: number;
};

type WrongTarget = Pick<ProjectQuizAttemptView, 'id' | 'number' | 'wrongCount'>;

const questionTypeLabels: Record<QuizQuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  boolean: '判断题',
};

const gradingRule = '每题 1 分。多选题必须选全且不多选，部分正确不得分。';

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message.trim() : fallback;
}

function useQuizAction() {
  const pending = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function perform(action: () => Promise<void>) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (cause) {
      if (mounted.current) setError(messageOf(cause, '操作失败，请重试'));
      return false;
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return {
    busy,
    error,
    perform,
    clearError: () => setError(''),
    pending,
  };
}

function ChoiceButton({
  label,
  selected,
  disabled,
  role,
  colors,
  appearanceStyle,
  motion,
  tone = 'neutral',
  onPress,
  ref,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  role: 'radio' | 'checkbox';
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  tone?: 'neutral' | 'accent' | 'danger';
  onPress: () => void;
  ref?: (node: View | null) => void;
}) {
  const tokens = styleTokens[appearanceStyle];
  const border = tone === 'danger' ? colors.danger : selected ? colors.accent : colors.controlBorder;
  const background =
    tone === 'danger'
      ? colors.dangerSoft
      : selected
        ? colors.accentSoft
        : colors.surface;
  return (
    <FeedbackPressable
      ref={ref}
      feedbackStyle={appearanceStyle}
      motion={motion}
      rippleColor={colors.ripple}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: tokens.density.minTarget,
        minWidth: tokens.density.minTarget,
        justifyContent: 'center',
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        borderWidth: 1,
        borderColor: border,
        borderRadius: tokens.radii.inset,
        backgroundColor: background,
        opacity: disabled ? 0.55 : 1,
      }}
      contentStyle={{ alignItems: 'flex-start' }}
    >
      <Text
        style={{
          color: tone === 'danger' ? colors.danger : colors.ink,
          fontSize: typography.body.size,
          lineHeight: typography.body.lineHeight,
        }}
      >
        {selected ? (role === 'checkbox' ? '✓ ' : '◉ ') : role === 'checkbox' ? '□ ' : '○ '}
        {label}
      </Text>
    </FeedbackPressable>
  );
}

function QuizModal({
  title,
  busy,
  children,
  actions,
  onClose,
  context,
  initialFocusRef,
}: {
  title: string;
  busy: boolean;
  children: ReactNode;
  actions: ReactNode;
  onClose: () => void;
  context: QuizContext;
  initialFocusRef?: RefObject<unknown>;
}) {
  return (
    <AppModal
      visible
      title={title}
      busy={busy}
      onRequestClose={onClose}
      appearanceStyle={context.appearanceStyle}
      motion={context.motion}
      theme={context.theme}
      colors={context.colors}
      windowWidth={context.windowWidth}
      windowHeight={context.windowHeight}
      initialFocusRef={initialFocusRef}
      actions={actions}
    >
      {children}
    </AppModal>
  );
}

function QuizQuestionEditor({
  context,
  quizId,
  question,
  onClose,
  onSaved,
}: {
  context: QuizContext;
  quizId: string;
  question?: QuizQuestion;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { colors, appearanceStyle, motion, projectId, repo, refresh } = context;
  const [draft, setDraft] = useState<QuizQuestionInput>(() =>
    createQuizQuestionDraft(question),
  );
  const [validationError, setValidationError] = useState('');
  const { busy, error, perform } = useQuizAction();
  const promptRef = useRef(null);
  const isBoolean = draft.type === 'boolean';

  async function save() {
    setValidationError('');
    let normalized: QuizQuestion;
    try {
      normalized = normalizeQuizQuestion(
        { ...draft, options: [...quizQuestionOptions(draft)] },
        question?.id ?? 'draft-question',
      );
    } catch (cause) {
      setValidationError(messageOf(cause, '请检查题目内容'));
      return;
    }
    await perform(async () => {
      await repo.saveQuizQuestion(
        projectId,
        quizId,
        question
          ? { ...normalized, id: question.id }
          : {
              type: normalized.type,
              prompt: normalized.prompt,
              options: normalized.options,
              answer: normalized.answer,
              explanation: normalized.explanation,
            },
      );
      onSaved(question ? '题目已更新' : '题目已添加');
      onClose();
      await refresh();
    });
  }

  return (
    <QuizModal
      title={question ? '编辑题目' : '新增题目'}
      busy={busy}
      context={context}
      onClose={() => {
        if (!busy) onClose();
      }}
      initialFocusRef={promptRef}
      actions={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          <AppButton
            label="取消"
            variant="secondary"
            disabled={busy}
            onPress={onClose}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <AppButton
            label="保存题目"
            variant="primary"
            busy={busy}
            busyLabel="正在保存…"
            onPress={() => void save()}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
      }
    >
      <View style={{ gap: space.md }}>
        <Text style={{ color: colors.ink, fontWeight: '600' }}>题型</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {(['single', 'multiple', 'boolean'] as const).map((type) => (
            <ChoiceButton
              key={type}
              label={questionTypeLabels[type]}
              role="radio"
              selected={draft.type === type}
              disabled={busy}
              colors={colors}
              appearanceStyle={appearanceStyle}
              motion={motion}
              onPress={() => {
                setDraft((current) => changeQuizQuestionType(current, type));
                setValidationError('');
              }}
            />
          ))}
        </View>
        <AppTextField
          ref={promptRef}
          label="题干"
          value={draft.prompt}
          editable={!busy}
          multiline
          maxLength={500}
          onChangeText={(prompt) => {
            setDraft((current) => ({ ...current, prompt }));
            setValidationError('');
          }}
          appearanceStyle={appearanceStyle}
          colors={colors}
        />
        <View style={{ gap: space.sm }}>
          <Text style={{ color: colors.ink, fontWeight: '600' }}>选项与正确答案</Text>
          <Text style={{ color: colors.inkSecondary }}>
            {draft.type === 'multiple'
              ? '请至少选定两个正确选项；多选题须与正确答案完全一致才得分。'
              : '请选择一个正确选项。'}
          </Text>
          {quizQuestionOptions(draft).map((option, index) => {
            const letter = String.fromCharCode(65 + index);
            return (
              <View
                key={index}
                style={{
                  gap: space.xs,
                  padding: space.sm,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderRadius: styleTokens[appearanceStyle].radii.inset,
                  backgroundColor: colors.inset,
                }}
              >
                {isBoolean ? (
                  <Text style={{ color: colors.ink }}>
                    {letter} · {option}
                  </Text>
                ) : (
                  <AppTextField
                    label={`选项 ${letter}`}
                    value={option}
                    editable={!busy}
                    maxLength={200}
                    onChangeText={(text) => {
                      setDraft((current) => ({
                        ...current,
                        options: current.options.map((value, item) =>
                          item === index ? text : value,
                        ),
                      }));
                      setValidationError('');
                    }}
                    appearanceStyle={appearanceStyle}
                    colors={colors}
                  />
                )}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                  <ChoiceButton
                    label={`正确答案 ${letter}`}
                    role={draft.type === 'multiple' ? 'checkbox' : 'radio'}
                    selected={draft.answer.includes(index)}
                    disabled={busy}
                    colors={colors}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    onPress={() =>
                      setDraft((current) => ({
                        ...current,
                        answer: selectQuizAnswer(current.type, current.answer, index),
                      }))
                    }
                  />
                  {!isBoolean && draft.options.length > 2 && (
                    <AppButton
                      label={`移除选项 ${letter}`}
                      variant="text"
                      disabled={busy}
                      onPress={() => {
                        setDraft((current) => removeQuizQuestionOption(current, index));
                        setValidationError('');
                      }}
                      appearanceStyle={appearanceStyle}
                      motion={motion}
                      colors={colors}
                    />
                  )}
                </View>
              </View>
            );
          })}
          {!isBoolean && draft.options.length < MAX_QUIZ_OPTIONS && (
            <AppButton
              label="添加选项"
              variant="secondary"
              disabled={busy}
              onPress={() =>
                setDraft((current) => ({ ...current, options: [...current.options, ''] }))
              }
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          )}
        </View>
        <AppTextField
          label="解析"
          value={draft.explanation}
          editable={!busy}
          multiline
          maxLength={1000}
          onChangeText={(explanation) => {
            setDraft((current) => ({ ...current, explanation }));
            setValidationError('');
          }}
          appearanceStyle={appearanceStyle}
          colors={colors}
        />
        {(validationError || error) && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={{ color: colors.danger }}
          >
            {validationError || error}
          </Text>
        )}
      </View>
    </QuizModal>
  );
}

function DeleteQuestionDialog({
  context,
  quiz,
  question,
  position,
  onClose,
  onSaved,
}: {
  context: QuizContext;
  quiz: Quiz;
  question: QuizQuestion;
  position: number;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { colors, appearanceStyle, motion, projectId, repo, refresh } = context;
  const [acknowledged, setAcknowledged] = useState(false);
  const { busy, error, perform } = useQuizAction();

  return (
    <QuizModal
      title="删除题目"
      busy={busy}
      context={context}
      onClose={() => {
        if (!busy) onClose();
      }}
      actions={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          <AppButton
            label="取消"
            variant="secondary"
            disabled={busy}
            onPress={onClose}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <AppButton
            label="确认删除题目"
            variant="danger"
            busy={busy}
            busyLabel="正在删除…"
            disabled={!acknowledged}
            onPress={() =>
              void perform(async () => {
                await repo.deleteQuizQuestion(projectId, quiz.id, question.id);
                onSaved(`已删除「${quiz.title}」第 ${position} 题`);
                onClose();
                await refresh();
              })
            }
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
      }
    >
      <View style={{ gap: space.sm }}>
        <Text style={{ color: colors.ink }}>
          将删除「{quiz.title}」第 {position} 题：
        </Text>
        <Text
          style={{
            color: colors.ink,
            padding: space.sm,
            borderLeftWidth: 3,
            borderLeftColor: colors.danger,
            backgroundColor: colors.dangerSoft,
          }}
        >
          {question.prompt}
        </Text>
        <Text style={{ color: colors.inkSecondary }}>
          已有作答记录保留当时的题目与判分快照，删除后无法恢复这道题。
        </Text>
        <ChoiceButton
          label="我已知晓，删除这道题"
          role="checkbox"
          selected={acknowledged}
          disabled={busy}
          colors={colors}
          appearanceStyle={appearanceStyle}
          motion={motion}
          onPress={() => setAcknowledged((current) => !current)}
        />
        {!!error && (
          <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
            {error}
          </Text>
        )}
      </View>
    </QuizModal>
  );
}

function WrongToDeckDialog({
  context,
  quizId,
  quizTitle,
  attempt,
  onClose,
  onConverted,
}: {
  context: QuizContext;
  quizId: string;
  quizTitle: string;
  attempt: WrongTarget;
  onClose: () => void;
  onConverted: (message: string) => void;
}) {
  const { colors, appearanceStyle, motion, data, projectId, repo, refresh } = context;
  const decks = useMemo(() => sortDecks(data.decks), [data.decks]);
  const [deckId, setDeckId] = useState(decks[0]?.id ?? '');
  const { busy, error, perform } = useQuizAction();
  const deck = decks.find((item) => item.id === deckId) ?? decks[0];

  return (
    <QuizModal
      title="错题转卡"
      busy={busy}
      context={context}
      onClose={() => {
        if (!busy) onClose();
      }}
      actions={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          <AppButton
            label="取消"
            variant="secondary"
            disabled={busy}
            onPress={onClose}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <AppButton
            label="加入牌组"
            variant="primary"
            busy={busy}
            busyLabel="正在转卡…"
            disabled={!deck}
            onPress={() => {
              if (!deck) return;
              void perform(async () => {
                const result = await repo.quizWrongToDeck(
                  projectId,
                  quizId,
                  attempt.id,
                  deck.id,
                );
                onConverted(
                  `已把第 ${attempt.number} 次作答的错题加入「${deck.title}」：新增 ${result.added} 张，跳过 ${result.skipped} 张重复卡片`,
                );
                onClose();
                await refresh();
              });
            }}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
      }
    >
      <View style={{ gap: space.md }}>
        <Text style={{ color: colors.ink }}>
          从「{quizTitle}」第 {attempt.number} 次作答转出 {attempt.wrongCount} 道错题。
          重复的正反面会自动跳过。
        </Text>
        <Text style={{ color: colors.ink, fontWeight: '600' }}>目标牌组</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {decks.map((item) => (
            <ChoiceButton
              key={item.id}
              label={item.title}
              role="radio"
              selected={deck?.id === item.id}
              disabled={busy}
              colors={colors}
              appearanceStyle={appearanceStyle}
              motion={motion}
              onPress={() => setDeckId(item.id)}
            />
          ))}
        </View>
        {!!error && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={{ color: colors.danger }}
          >
            {error}
          </Text>
        )}
      </View>
    </QuizModal>
  );
}

function NativeQuizPanel({
  context,
  view,
  onStart,
  onGoCreateDeck,
  onNavigateTrigger,
  registerStart,
  onStatus,
  arrival,
  arrivalTarget,
  onArrivalResult,
  revealRow,
}: {
  context: QuizContext;
  view: ProjectQuizView;
  onStart: (quizId: string) => void;
  onGoCreateDeck: () => void;
  onNavigateTrigger?: (key: string) => void;
  registerStart?: (quizId: string, target: View | null) => void;
  onStatus: (message: string) => void;
  arrival?: SearchArrival | null;
  arrivalTarget?: QuizArrivalTarget | null;
  onArrivalResult?: (found: boolean) => void;
  revealRow?: (row: View | null | undefined) => void;
}) {
  const { colors, appearanceStyle, motion } = context;
  const tokens = styleTokens[appearanceStyle];
  const [editor, setEditor] = useState<{ question?: QuizQuestion }>();
  const [deleting, setDeleting] = useState<{ question: QuizQuestion; position: number }>();
  const [showQuestions, setShowQuestions] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [wrong, setWrong] = useState<WrongTarget>();
  const quizTitleRef = useRef<View | null>(null);
  const questionRefs = useRef<Record<string, View | null>>({});
  const handledArrivalRef = useRef<SearchArrival | null>(null);
  const revealRowRef = useRef(revealRow);
  revealRowRef.current = revealRow;
  const onArrivalResultRef = useRef(onArrivalResult);
  onArrivalResultRef.current = onArrivalResult;

  // 测验抵达只聚焦测验标题；题目抵达自动展开本测验的“管理题目”区但不打开编辑/作答。
  useEffect(() => {
    if (!arrival) return undefined;
    if (arrival.kind === 'quiz') {
      if (handledArrivalRef.current === arrival) return undefined;
      handledArrivalRef.current = arrival;
      revealRowRef.current?.(quizTitleRef.current);
      return scheduleSearchArrivalFocus(
        () => focusNativeView(quizTitleRef.current),
        (found) => onArrivalResultRef.current?.(found),
        { scheduler: arrivalFrameScheduler },
      );
    }
    if (arrival.kind === 'question') setShowQuestions(true);
    return undefined;
  }, [arrival]);

  useEffect(() => {
    if (!arrival || arrival.kind !== 'question' || !showQuestions) return undefined;
    if (handledArrivalRef.current === arrival) return undefined;
    handledArrivalRef.current = arrival;
    const readNode = () => questionRefs.current[arrival.id] ?? null;
    revealRowRef.current?.(readNode());
    return scheduleSearchArrivalFocus(
      () => focusNativeView(readNode()),
      (found) => onArrivalResultRef.current?.(found),
      { scheduler: arrivalFrameScheduler },
    );
  }, [arrival, showQuestions]);

  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={context.theme}
      colors={colors}
      style={[
        { padding: tokens.density.pageGap, gap: space.md },
        arrivalTarget && arrivalTarget.questionId === null
          ? searchArrivalHighlight(colors)
          : null,
      ]}
    >
      <View style={{ gap: space.xs }}>
        <Text style={{ color: colors.inkTertiary, fontSize: typography.meta.size }}>
          {view.chapterLabel}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs }}>
          <Text
            ref={quizTitleRef}
            {...(Platform.OS === 'windows' &&
            (arrival?.kind === 'quiz' ||
              (arrivalTarget?.quizId === view.id &&
                arrivalTarget.questionId === null))
              ? { focusable: true }
              : null)}
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: typography.cardTitle.size,
              lineHeight: typography.cardTitle.lineHeight,
              fontWeight: '600',
              flexShrink: 1,
            }}
          >
            {view.title}
          </Text>
          <Badge
            label={view.statusLabel}
            tone={view.status === 'completed' ? 'accent' : 'neutral'}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
        </View>
        <Text style={{ color: colors.inkSecondary }}>
          {view.questionCount} 道题 · {view.typeSummary}
        </Text>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        {view.primaryAction === 'addQuestion' ? (
          <AppButton
            label={view.primaryLabel}
            variant="primary"
            onPress={() => setEditor({})}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        ) : (
          <AppButton
            ref={(node) => registerStart?.(view.id, node)}
            label={view.primaryLabel}
            variant="primary"
            onPress={() => {
              onNavigateTrigger?.(`quiz:start:${view.id}`);
              onStart(view.id);
            }}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        )}
        {view.questionCount > 0 && view.primaryAction !== 'addQuestion' && (
          <AppButton
            label="添加题目"
            variant="secondary"
            onPress={() => setEditor({})}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        )}
        {view.questionCount > 0 && (
          <AppButton
            label={showQuestions ? '收起题目' : `管理题目（${view.questionCount}）`}
            variant="text"
            onPress={() => setShowQuestions((current) => !current)}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        )}
        <AppButton
          label={showHistory ? '收起历史' : `作答历史（${view.attemptCount}）`}
          variant="text"
          onPress={() => setShowHistory((current) => !current)}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>

      <View style={{ gap: space.xxs }}>
        <Text style={{ color: colors.ink }}>
          最高分：{view.best ? `${view.best.score} / ${view.best.total}（${view.best.percent}%）` : '暂无'}
        </Text>
        <Text style={{ color: colors.ink }}>
          最近成绩：{view.latest ? `${view.latest.score} / ${view.latest.total}（${view.latest.percent}%）` : '暂无'}
        </Text>
        <Text style={{ color: colors.inkSecondary }}>累计作答 {view.attemptCount} 次</Text>
      </View>

      {view.questionCount === 0 ? (
        <Text style={{ color: colors.inkSecondary }}>
          还没有题目。先添加第一道题，作答入口会在题目保存后出现。
        </Text>
      ) : showQuestions ? (
        <View style={{ gap: space.sm }}>
          {view.quiz.questions.map((question, index) => (
            <View
              key={question.id}
              style={[
                {
                  gap: space.xs,
                  padding: space.sm,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderRadius: tokens.radii.inset,
                  backgroundColor: colors.inset,
                },
                arrivalTarget && arrivalTarget.questionId === question.id
                  ? searchArrivalHighlight(colors)
                  : null,
              ]}
            >
              <Text style={{ color: colors.inkSecondary }}>
                第 {index + 1} 题 · {questionTypeLabels[question.type]}
              </Text>
              <Text
                ref={(node) => {
                  questionRefs.current[question.id] = node;
                }}
                {...(Platform.OS === 'windows' &&
                ((arrival?.kind === 'question' && arrival.id === question.id) ||
                  arrivalTarget?.questionId === question.id)
                  ? { focusable: true }
                  : null)}
                style={{ color: colors.ink }}
              >
                {question.prompt}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                <AppButton
                  label={`编辑第 ${index + 1} 题`}
                  variant="text"
                  onPress={() => setEditor({ question })}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
                <AppButton
                  label={`删除第 ${index + 1} 题`}
                  variant="dangerText"
                  onPress={() => setDeleting({ question, position: index + 1 })}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {showHistory && (
        <View style={{ gap: space.sm }}>
          {view.history.length === 0 && (
            <Text style={{ color: colors.inkSecondary }}>还没有作答记录。</Text>
          )}
          {view.history.map((attempt) => (
            <View
              key={attempt.id}
              style={{
                gap: space.xs,
                padding: space.sm,
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: tokens.radii.inset,
                backgroundColor: colors.inset,
              }}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                <Text style={{ color: colors.ink, fontWeight: '600' }}>
                  第 {attempt.number} 次作答
                </Text>
                {attempt.isAlsoBestAndLatest ? (
                  <Badge
                    label="最高 · 最近"
                    tone="accent"
                    appearanceStyle={appearanceStyle}
                    colors={colors}
                  />
                ) : (
                  <>
                    {attempt.isBest && (
                      <Badge
                        label="最高"
                        tone="accent"
                        appearanceStyle={appearanceStyle}
                        colors={colors}
                      />
                    )}
                    {attempt.isLatest && (
                      <Badge
                        label="最近"
                        appearanceStyle={appearanceStyle}
                        colors={colors}
                      />
                    )}
                  </>
                )}
              </View>
              <Text style={{ color: colors.ink }}>
                {attempt.score} / {attempt.total}（{attempt.percent}%） · 错题 {attempt.wrongCount}
              </Text>
              <Text style={{ color: colors.inkTertiary }}>{attempt.timeLabel}</Text>
              {attempt.wrongCount === 0 ? (
                <Text style={{ color: colors.inkSecondary }}>
                  本次全部答对，无需转卡。
                </Text>
              ) : context.data.decks.length === 0 ? (
                <Text style={{ color: colors.inkSecondary }}>
                  需要先创建牌组才能转卡。
                </Text>
              ) : (
                <AppButton
                  label={`第 ${attempt.number} 次作答错题转卡`}
                  variant="secondary"
                  onPress={() => setWrong(attempt)}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              )}
            </View>
          ))}
          {context.data.decks.length === 0 &&
            view.history.some((attempt) => attempt.wrongCount > 0) && (
              <AppButton
                label="前往创建牌组"
                variant="secondary"
                onPress={onGoCreateDeck}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            )}
        </View>
      )}

      {editor && (
        <QuizQuestionEditor
          key={editor.question?.id ?? `new-${view.id}`}
          context={context}
          quizId={view.id}
          question={editor.question}
          onClose={() => setEditor(undefined)}
          onSaved={onStatus}
        />
      )}
      {deleting && (
        <DeleteQuestionDialog
          key={deleting.question.id}
          context={context}
          quiz={view.quiz}
          question={deleting.question}
          position={deleting.position}
          onClose={() => setDeleting(undefined)}
          onSaved={onStatus}
        />
      )}
      {wrong && context.data.decks.length > 0 && (
        <WrongToDeckDialog
          key={wrong.id}
          context={context}
          quizId={view.id}
          quizTitle={view.title}
          attempt={wrong}
          onClose={() => setWrong(undefined)}
          onConverted={onStatus}
        />
      )}
    </SurfaceCard>
  );
}

export function NativeQuizzesSection({
  onGoOutline,
  onGoCreateDeck,
  onStart,
  onNavigateTrigger,
  restoreFocusKey,
  onFocusUnavailable,
  arrival,
  onArrivalResult,
  onHeadingNode,
  revealRow,
  ...context
}: QuizContext & {
  onGoOutline: () => void;
  onGoCreateDeck: () => void;
  onStart: (id: string) => void;
  onNavigateTrigger?: (key: string) => void;
  restoreFocusKey?: string | null;
  onFocusUnavailable?: () => void;
  arrival?: SearchArrival | null;
  onArrivalResult?: (found: boolean) => void;
  onHeadingNode?: (node: View | null) => void;
  revealRow?: (row: View | null | undefined) => void;
}) {
  const { data, colors, appearanceStyle, motion } = context;
  const model = useMemo(() => buildProjectQuizzes(data), [data]);
  const focusTargets = useRef<Record<string, View | null>>({});
  const [status, setStatus] = useState('');
  const [arrivalTarget, setArrivalTarget] = useState<QuizArrivalTarget | null>(null);
  const arrivalHandledRef = useRef<SearchArrival | null>(null);
  const onArrivalResultRef = useRef(onArrivalResult);
  onArrivalResultRef.current = onArrivalResult;
  useEffect(() => {
    if (!restoreFocusKey?.startsWith('quiz:start:')) return;
    if (!focusNativeView(focusTargets.current[restoreFocusKey])) {
      onFocusUnavailable?.();
    }
  }, [restoreFocusKey]);

  // 到达本页的测验/题目：题目必须真实属于其所属测验，缺失时马上交还宿主落标题。
  // 存在的目标交给对应 NativeQuizPanel 展开管理区并聚焦真实行。
  useEffect(() => {
    if (!arrival || (arrival.kind !== 'quiz' && arrival.kind !== 'question')) return;
    if (arrivalHandledRef.current === arrival) return;
    arrivalHandledRef.current = arrival;
    if (!quizzesArrivalTarget(model, arrival)) {
      onArrivalResultRef.current?.(false);
    }
  }, [arrival, model]);

  function handlePanelArrival(found: boolean) {
    if (!arrival) return;
    setArrivalTarget(found ? quizzesArrivalTarget(model, arrival) : null);
    onArrivalResultRef.current?.(found);
  }

  const arrivalResolution = arrival ? quizzesArrivalTarget(model, arrival) : null;

  return (
    <View style={{ gap: space.lg }}>
      <View style={{ gap: space.xs }}>
        <Text
          ref={onHeadingNode}
          {...(Platform.OS === 'windows' ? { focusable: true } : null)}
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontSize: typography.section.size,
            lineHeight: typography.section.lineHeight,
            fontWeight: '600',
          }}
        >
          项目测验
        </Text>
        <Text style={{ color: colors.inkSecondary }}>
          每个测验单独保留题目、最高分、最近成绩与作答历史。
        </Text>
      </View>
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.ink }}>
          {status}
        </Text>
      )}
      {model.quizCount === 0 ? (
        <EmptyState
          title="暂无测验"
          description="在目录中的章节下添加测验任务点，会自动创建同名测验；随后可以添加题目并开始作答。"
          action={
            <AppButton
              label="前往目录创建测验任务点"
              variant="primary"
              onPress={onGoOutline}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          }
          appearanceStyle={appearanceStyle}
          theme={context.theme}
          colors={colors}
        />
      ) : (
        <View style={{ gap: space.lg }}>
          {model.quizzes.map((view) => {
            const resolvedForView =
              arrivalResolution && arrivalResolution.quizId === view.id;
            return (
              <NativeQuizPanel
                key={view.id}
                context={context}
                view={view}
                onStart={onStart}
                onGoCreateDeck={onGoCreateDeck}
                onNavigateTrigger={onNavigateTrigger}
                onStatus={setStatus}
                arrival={resolvedForView ? arrival : null}
                arrivalTarget={
                  arrivalTarget && arrivalTarget.quizId === view.id
                    ? arrivalTarget
                    : null
                }
                onArrivalResult={handlePanelArrival}
                revealRow={revealRow}
                registerStart={(quizId, target) => {
                  focusTargets.current[`quiz:start:${quizId}`] = target;
                }}
              />
            );
          })}
        </View>
      )}
    </View>
  );
}

function ResultOption({
  question,
  selected,
  index,
  colors,
  appearanceStyle,
}: {
  question: QuizQuestion;
  selected: number[];
  index: number;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
}) {
  const tokens = styleTokens[appearanceStyle];
  const chosen = selected.includes(index);
  const correct = question.answer.includes(index);
  const verdict = correct
    ? chosen
      ? '✓ 你的选择 · 正确答案'
      : '✓ 正确答案'
    : chosen
      ? '× 你的选择 · 错误'
      : '';
  return (
    <View
      style={{
        gap: space.xxs,
        padding: space.sm,
        borderWidth: 1,
        borderColor: correct ? colors.accent : chosen ? colors.danger : colors.line,
        borderRadius: tokens.radii.inset,
        backgroundColor: correct
          ? colors.accentSoft
          : chosen
            ? colors.dangerSoft
            : colors.inset,
      }}
    >
      <Text style={{ color: colors.ink }}>
        {String.fromCharCode(65 + index)}. {question.options[index]}
      </Text>
      {!!verdict && (
        <Text
          style={{
            color: correct ? colors.accent : colors.danger,
            fontWeight: '600',
          }}
        >
          {verdict}
        </Text>
      )}
    </View>
  );
}

export function NativeQuizSession({
  quiz,
  onClose,
  onGoCreateDeck,
  ...context
}: QuizContext & {
  quiz: Quiz;
  onClose: () => void;
  onGoCreateDeck: () => void;
}) {
  const {
    colors,
    appearanceStyle,
    motion,
    projectId,
    repo,
    refresh,
    data,
    windowWidth,
    windowHeight,
    theme,
  } = context;
  const tokens = styleTokens[appearanceStyle];
  const effectiveMotion = motionTokens(appearanceStyle, motion);
  const [questions] = useState(quiz.questions);
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  // Keep guidance live for the rest of this attempt: clearing any question
  // after the first incomplete submit immediately returns it to this set.
  const [missingGuideActive, setMissingGuideActive] = useState(false);
  const [noticeVersion, setNoticeVersion] = useState(0);
  const [pulseQuestionId, setPulseQuestionId] = useState('');
  const [attempt, setAttempt] = useState<QuizAttempt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [liveMessage, setLiveMessage] = useState('');
  const [wrongOpen, setWrongOpen] = useState(false);
  const [conversionMessage, setConversionMessage] = useState('');
  const submitting = useRef(false);
  const mounted = useRef(true);
  const questionRefs = useRef<Record<string, View | null>>({});
  const resultHeadingRef = useRef<Text | null>(null);
  const pulse = useRef(new Animated.Value(0)).current;
  const scoreFill = useRef(new Animated.Value(0)).current;
  const transition = useRef<Animated.CompositeAnimation | null>(null);

  const unansweredAfterGuide = missingGuideActive
    ? questions.filter((question) => !answers[question.id]?.length)
    : [];
  const picked = questions.filter((question) => answers[question.id]?.length).length;
  const summary = attempt ? quizResultSummary(quiz, attempt) : undefined;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      transition.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!attempt || !summary) return;
    transition.current?.stop();
    if (effectiveMotion.reduced) {
      scoreFill.setValue(summary.percent);
    } else {
      scoreFill.setValue(0);
      const animation = Animated.timing(scoreFill, {
        toValue: summary.percent,
        duration: effectiveMotion.durations.enter,
        easing: Easing.bezier(...effectiveMotion.curves.decelerate),
        useNativeDriver: false,
      });
      transition.current = animation;
      animation.start();
    }
    const timer = setTimeout(() => {
      if (resultHeadingRef.current) focusNativeView(resultHeadingRef.current);
    }, 0);
    return () => {
      clearTimeout(timer);
      transition.current?.stop();
    };
  }, [attempt, summary?.percent]);

  useEffect(() => {
    if (!effectiveMotion.reduced) return;
    transition.current?.stop();
    pulse.setValue(0);
    setPulseQuestionId('');
    if (summary) scoreFill.setValue(summary.percent);
  }, [effectiveMotion.reduced]);

  function pulseQuestion(questionId: string) {
    setPulseQuestionId(questionId);
    transition.current?.stop();
    pulse.setValue(0);
    if (effectiveMotion.reduced) return;
    const distance = effectiveMotion.offsets.small;
    const easing = Easing.bezier(...effectiveMotion.curves.standard);
    const animation = Animated.sequence([
      Animated.timing(pulse, {
        toValue: distance,
        duration: effectiveMotion.durations.response,
        easing,
        useNativeDriver: true,
      }),
      Animated.timing(pulse, {
        toValue: -distance,
        duration: effectiveMotion.durations.response,
        easing,
        useNativeDriver: true,
      }),
      Animated.timing(pulse, {
        toValue: 0,
        duration: effectiveMotion.durations.response,
        easing,
        useNativeDriver: true,
      }),
    ]);
    transition.current = animation;
    animation.start(({ finished }) => {
      if (finished && mounted.current) setPulseQuestionId('');
    });
  }

  function guideToMissing(missing: QuizQuestion[]) {
    const first = missing[0];
    if (!first) return;
    setMissingGuideActive(true);
    setNoticeVersion((current) => current + 1);
    setLiveMessage(`还有 ${missing.length} 道题未作答，已定位到第 ${questions.indexOf(first) + 1} 题`);
    pulseQuestion(first.id);
    requestAnimationFrame(() => focusNativeView(questionRefs.current[first.id]));
  }

  function choose(question: QuizQuestion, option: number) {
    const next = selectQuizAnswer(question.type, answers[question.id] ?? [], option);
    setAnswers((current) => ({ ...current, [question.id]: next }));
    setError('');
  }

  async function submit() {
    if (submitting.current || attempt) return;
    const missing = questions.filter((question) => !answers[question.id]?.length);
    if (missing.length) {
      guideToMissing(missing);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await repo.submitQuiz(projectId, quiz.id, answers);
      if (!mounted.current) {
        void refresh().catch(() => undefined);
        return;
      }
      setAttempt(result);
      const concise = quizResultSummary(quiz, result);
      setLiveMessage(
        `第 ${result.number} 次作答完成，得分 ${result.score} / ${result.total}，${concise.percent}%，答对 ${concise.correctCount} 题，答错 ${concise.wrongCount} 题`,
      );
      void refresh().catch(() => undefined);
    } catch (cause) {
      if (mounted.current) {
        setError(`${messageOf(cause, '判分保存失败')}。作答已保留，请重试提交。`);
        setLiveMessage('判分保存失败，作答已保留，请重试');
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function restart() {
    setAnswers({});
    setMissingGuideActive(false);
    setPulseQuestionId('');
    setAttempt(undefined);
    setError('');
    setConversionMessage('');
    setLiveMessage('已重新开始作答');
    setTimeout(() => {
      const first = questions[0];
      if (first) focusNativeView(questionRefs.current[first.id]);
    }, 0);
  }

  if (questions.length === 0) {
    return (
      <View style={{ gap: space.lg }}>
        <AppButton
          label="返回测验"
          variant="text"
          onPress={onClose}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
        <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: typography.section.size }}>
          {quiz.title}
        </Text>
        <Text style={{ color: colors.inkSecondary }}>
          这个测验还没有题目。返回测验列表添加题目后，再开始作答。
        </Text>
      </View>
    );
  }

  const wrongTarget: WrongTarget | undefined = attempt
    ? {
        id: attempt.id,
        number: attempt.number,
        wrongCount: attempt.results.filter((item) => !item.correct).length,
      }
    : undefined;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        key={attempt?.id ?? 'answering'}
        style={{ flex: 1 }}
        contentContainerStyle={{
          width: '100%',
          maxWidth: 920,
          alignSelf: 'center',
          padding: space.md,
          gap: space.md,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <AppButton
            label="返回测验"
            variant="text"
            onPress={onClose}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <View style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
            <Text style={{ color: colors.inkTertiary, fontSize: typography.meta.size }}>
              {attempt ? '作答结果' : '专注作答'}
            </Text>
            <Text
              accessibilityRole="header"
              style={{
                color: colors.ink,
                fontSize: typography.cardTitle.size,
                lineHeight: typography.cardTitle.lineHeight,
                fontWeight: '600',
              }}
            >
              {quiz.title}
            </Text>
          </View>
          <Text style={{ color: colors.inkSecondary }}>
            {attempt ? `第 ${attempt.number} 次` : `${picked} / ${questions.length}`}
          </Text>
        </View>

        {attempt && summary && wrongTarget ? (
          <>
            <View
              style={{
                gap: space.sm,
                padding: tokens.density.pageGap,
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: tokens.radii.card,
                backgroundColor: colors.surface,
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: '600' }}>本次得分</Text>
              <Text
                ref={resultHeadingRef}
                accessibilityRole="header"
                style={{
                  color: colors.ink,
                  fontSize: typography.pageTitle.size,
                  lineHeight: typography.pageTitle.lineHeight,
                  fontWeight: '700',
                }}
              >
                {summary.score} / {summary.total} · {summary.percent}%
              </Text>
              <Text style={{ color: colors.ink }}>{summary.statusLabel}</Text>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel="本次得分"
                accessibilityValue={{ min: 0, max: 100, now: summary.percent }}
                style={{
                  height: 10,
                  overflow: 'hidden',
                  borderRadius: tokens.radii.pill,
                  backgroundColor: colors.inset,
                }}
              >
                <Animated.View
                  style={{
                    height: '100%',
                    backgroundColor: colors.accent,
                    width: scoreFill.interpolate({
                      inputRange: [0, 100],
                      outputRange: ['0%', '100%'],
                    }),
                  }}
                />
              </View>
              <Text style={{ color: colors.ink }}>
                本次：{summary.score} / {summary.total}（{summary.percent}%） · 最高：
                {summary.bestLabel} · 最近：{summary.recentLabel} · 第 {summary.attemptNumber} 次
              </Text>
            </View>

            {summary.wrongCount === 0 ? (
              <Text style={{ color: colors.ink }}>
                ✓ 本次全部答对，没有需要加入牌组的错题。
              </Text>
            ) : data.decks.length === 0 ? (
              <View style={{ gap: space.xs }}>
                <Text style={{ color: colors.inkSecondary }}>
                  本次有 {summary.wrongCount} 道错题，但项目还没有牌组。可以先创建牌组，再从作答历史转卡。
                </Text>
                <AppButton
                  label="前往创建牌组"
                  variant="secondary"
                  onPress={onGoCreateDeck}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            ) : (
              <AppButton
                label={`错题转卡（${summary.wrongCount}）`}
                variant="secondary"
                onPress={() => setWrongOpen(true)}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            )}
            {!!conversionMessage && (
              <Text accessibilityLiveRegion="polite" style={{ color: colors.ink }}>
                {conversionMessage}
              </Text>
            )}

            {attempt.results.map(({ question, selected, correct }, index) => (
              <SurfaceCard
                key={question.id}
                appearanceStyle={appearanceStyle}
                theme={theme}
                colors={colors}
                style={{ padding: tokens.density.pageGap, gap: space.sm }}
              >
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs }}>
                  <Text
                    accessibilityRole="header"
                    style={{
                      color: colors.ink,
                      fontSize: typography.cardTitle.size,
                      fontWeight: '600',
                      flex: 1,
                      minWidth: 180,
                    }}
                  >
                    {index + 1}. {question.prompt}
                  </Text>
                  <Badge
                    label={correct ? '✓ 回答正确' : '× 回答错误'}
                    tone={correct ? 'accent' : 'danger'}
                    appearanceStyle={appearanceStyle}
                    colors={colors}
                  />
                </View>
                <View style={{ gap: space.xs }}>
                  {question.options.map((_, option) => (
                    <ResultOption
                      key={option}
                      question={question}
                      selected={selected}
                      index={option}
                      colors={colors}
                      appearanceStyle={appearanceStyle}
                    />
                  ))}
                </View>
                <View
                  style={{
                    gap: space.xxs,
                    padding: space.sm,
                    borderLeftWidth: 3,
                    borderLeftColor: colors.accent,
                    backgroundColor: colors.inset,
                  }}
                >
                  <Text style={{ color: colors.ink, fontWeight: '600' }}>解析</Text>
                  <Text style={{ color: colors.ink }}>{question.explanation}</Text>
                </View>
              </SurfaceCard>
            ))}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
              <AppButton
                label="重新作答"
                variant="primary"
                onPress={restart}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                label="返回测验列表"
                variant="secondary"
                onPress={onClose}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </View>

            {wrongOpen && data.decks.length > 0 && (
              <WrongToDeckDialog
                context={context}
                quizId={quiz.id}
                quizTitle={quiz.title}
                attempt={wrongTarget}
                onClose={() => setWrongOpen(false)}
                onConverted={(message) => {
                  setConversionMessage(message);
                  setLiveMessage(message);
                }}
              />
            )}
          </>
        ) : (
          <>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="作答进度"
              accessibilityValue={{ min: 0, max: questions.length, now: picked }}
              style={{
                height: 8,
                overflow: 'hidden',
                borderRadius: tokens.radii.pill,
                backgroundColor: colors.inset,
              }}
            >
              <View
                style={{
                  height: '100%',
                  width: `${questions.length ? Math.round((picked / questions.length) * 100) : 0}%`,
                  backgroundColor: colors.accent,
                }}
              />
            </View>
            {questions.map((question, index) => {
              const invalidQuestion = unansweredAfterGuide.some(
                (item) => item.id === question.id,
              );
              return (
                <Animated.View
                  key={question.id}
                  ref={(node) => {
                    questionRefs.current[question.id] = node as unknown as View | null;
                  }}
                  style={{
                    gap: space.sm,
                    padding: tokens.density.pageGap,
                    borderWidth: invalidQuestion ? 2 : 1,
                    borderLeftWidth: 4,
                    borderColor: invalidQuestion ? colors.danger : colors.line,
                    borderRadius: tokens.radii.card,
                    backgroundColor: colors.surface,
                    transform:
                      pulseQuestionId === question.id
                        ? [{ translateX: pulse }]
                        : undefined,
                  }}
                >
                  <Text style={{ color: colors.inkSecondary, fontWeight: '600' }}>
                    第 {index + 1} 题 · {questionTypeLabels[question.type]}
                  </Text>
                  <Text
                    style={{
                      color: colors.ink,
                      fontSize: typography.section.size,
                      lineHeight: typography.section.lineHeight,
                      fontWeight: '600',
                    }}
                  >
                    {question.prompt}
                  </Text>
                  <View style={{ gap: space.xs }}>
                    {question.options.map((option, optionIndex) => {
                      const selected = Boolean(answers[question.id]?.includes(optionIndex));
                      return (
                        <ChoiceButton
                          key={optionIndex}
                          label={`第 ${index + 1} 题${String.fromCharCode(65 + optionIndex)}：${option}`}
                          role={question.type === 'multiple' ? 'checkbox' : 'radio'}
                          selected={selected}
                          disabled={busy}
                          colors={colors}
                          appearanceStyle={appearanceStyle}
                          motion={motion}
                          onPress={() => choose(question, optionIndex)}
                        />
                      );
                    })}
                  </View>
                  {invalidQuestion && (
                    <Text style={{ color: colors.danger, fontWeight: '600' }}>
                      ！ 这道题尚未作答
                    </Text>
                  )}
                </Animated.View>
              );
            })}
            {unansweredAfterGuide.length > 0 && (
              <Text
                key={noticeVersion}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={{
                  color: colors.ink,
                  padding: space.sm,
                  borderWidth: 1,
                  borderColor: colors.danger,
                  borderRadius: tokens.radii.inset,
                  backgroundColor: colors.dangerSoft,
                }}
              >
                还有 {unansweredAfterGuide.length} 道题未作答
              </Text>
            )}
            {!!error && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={{
                  color: colors.ink,
                  padding: space.sm,
                  borderWidth: 1,
                  borderColor: colors.danger,
                  backgroundColor: colors.dangerSoft,
                }}
              >
                {error}
              </Text>
            )}
            <View
              style={{
                gap: space.sm,
                padding: space.md,
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: tokens.radii.card,
                backgroundColor: colors.surface,
              }}
            >
              <Text style={{ color: colors.inkSecondary }}>{gradingRule}</Text>
              <AppButton
                label={error ? '重试提交' : '提交答案'}
                variant="primary"
                busy={busy}
                busyLabel="正在判分…"
                onPress={() => void submit()}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </View>
          </>
        )}
      </ScrollView>
      <Text
        accessibilityLiveRegion="polite"
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
      >
        {liveMessage}
      </Text>
    </View>
  );
}
