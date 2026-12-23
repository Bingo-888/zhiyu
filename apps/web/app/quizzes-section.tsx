'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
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
import { useSearchArrivalFocus, type SearchArrivalOutcome } from './lib/use-search-arrival-focus';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { SelectField, TextAreaField } from './ui/field';
import { AlertCircleIcon, CheckCircleIcon, PlusIcon } from './ui/icons';
import { Badge } from './ui/primitives';
import { EmptyState } from './ui/states';

type Commit = <T>(
  action: (repo: ProjectRepository) => Promise<T>,
  refresh?: 'wait' | 'background',
) => Promise<T>;

type QuizContext = {
  projectId: string;
  commit: Commit;
};

type EditorState = {
  quiz: Quiz;
  question?: QuizQuestion;
};

type DeleteState = {
  quiz: Quiz;
  question: QuizQuestion;
  position: number;
};

type WrongState = {
  quizId: string;
  quizTitle: string;
  attempt: ProjectQuizAttemptView;
};

type WrongTarget = Pick<ProjectQuizAttemptView, 'id' | 'number' | 'wrongCount'>;

const questionTypeLabels: Record<QuizQuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  boolean: '判断题',
};

function messageOf(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message.trim() ? cause.message.trim() : fallback;
}

function optionLetter(index: number) {
  return String.fromCharCode(65 + index);
}

function scoreText(attempt?: ProjectQuizAttemptView) {
  return attempt ? `${attempt.score} / ${attempt.total}` : '暂无';
}

function percentText(attempt?: ProjectQuizAttemptView) {
  return attempt ? `${attempt.percent}%` : '—';
}

function AttemptBadges({ attempt }: { attempt: ProjectQuizAttemptView }) {
  if (attempt.isAlsoBestAndLatest) {
    return (
      <span className="quiz-attempt-badges">
        <Badge tone="accent">最高 · 最近</Badge>
      </span>
    );
  }
  return (
    <span className="quiz-attempt-badges">
      {attempt.isBest && <Badge tone="accent">最高</Badge>}
      {attempt.isLatest && <Badge>最近</Badge>}
    </span>
  );
}

function QuestionEditor({
  projectId,
  commit,
  quiz,
  question,
  onClose,
  onSaved,
}: QuizContext & {
  quiz: Quiz;
  question?: QuizQuestion;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const fieldId = useId();
  const [draft, setDraft] = useState<QuizQuestionInput>(() =>
    createQuizQuestionDraft(question),
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const isBoolean = draft.type === 'boolean';

  async function save() {
    if (busyRef.current) return;
    setError('');
    let normalized: QuizQuestion;
    try {
      normalized = normalizeQuizQuestion(
        { ...draft, options: [...quizQuestionOptions(draft)] },
        question?.id ?? 'draft-question',
      );
    } catch (cause) {
      setError(messageOf(cause, '请检查题目内容'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await commit((repo) =>
        repo.saveQuizQuestion(
          projectId,
          quiz.id,
          question
            ? { ...normalized, id: question.id }
            : {
                type: normalized.type,
                prompt: normalized.prompt,
                options: normalized.options,
                answer: normalized.answer,
                explanation: normalized.explanation,
              },
        ),
      );
      onSaved(question ? '题目已更新' : '题目已添加');
      onClose();
    } catch (cause) {
      setError(messageOf(cause, '题目保存失败'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title={question ? '编辑题目' : '新增题目'}
      busy={busy}
      onRequestClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" busy={busy} busyLabel="正在保存…">
            保存题目
          </Button>
        </>
      }
    >
      <div className="quiz-editor">
        <SelectField
          id={`${fieldId}-type`}
          label="题型"
          value={draft.type}
          disabled={busy}
          hint="切到单选题时只保留一个正确答案。"
          onChange={(event) => {
            const type = event.target.value;
            if (type !== 'single' && type !== 'multiple' && type !== 'boolean') return;
            setDraft(changeQuizQuestionType(draft, type));
            setError('');
          }}
        >
          <option value="single">单选题</option>
          <option value="multiple">多选题</option>
          <option value="boolean">判断题</option>
        </SelectField>
        <TextAreaField
          id={`${fieldId}-prompt`}
          label="题干"
          rows={3}
          maxLength={500}
          disabled={busy}
          value={draft.prompt}
          onChange={(event) => {
            setDraft({ ...draft, prompt: event.target.value });
            setError('');
          }}
        />
        <fieldset className="quiz-editor-choices" disabled={busy}>
          <legend>选项与正确答案</legend>
          <p>
            {draft.type === 'multiple'
              ? '请选择至少两个正确选项；多选题须与正确答案完全一致才得分。'
              : '请选择一个正确选项。'}
          </p>
          {quizQuestionOptions(draft).map((option, index) => {
            const letter = optionLetter(index);
            return (
              <div className="quiz-option-editor" key={index}>
                <label className="quiz-editor-correct">
                  <input
                    className="quiz-choice-input"
                    type={draft.type === 'multiple' ? 'checkbox' : 'radio'}
                    name={`quiz-editor-answer-${fieldId}`}
                    aria-label={`正确答案 ${letter}`}
                    checked={draft.answer.includes(index)}
                    onChange={() =>
                      setDraft({
                        ...draft,
                        answer: selectQuizAnswer(draft.type, draft.answer, index),
                      })
                    }
                  />
                  <span>正确答案</span>
                </label>
                {isBoolean ? (
                  <span className="quiz-option-static">
                    {letter} · {option}
                  </span>
                ) : (
                  <input
                    className="ui-input"
                    aria-label={`选项 ${letter}`}
                    placeholder={`选项 ${letter}`}
                    maxLength={200}
                    value={option}
                    onChange={(event) => {
                      const text = event.target.value;
                      setDraft({
                        ...draft,
                        options: draft.options.map((value, item) =>
                          item === index ? text : value,
                        ),
                      });
                      setError('');
                    }}
                  />
                )}
                {!isBoolean && draft.options.length > 2 && (
                  <Button
                    variant="text"
                    aria-label={`移除选项 ${letter}`}
                    onClick={() => {
                      setDraft(removeQuizQuestionOption(draft, index));
                      setError('');
                    }}
                  >
                    移除
                  </Button>
                )}
              </div>
            );
          })}
          {!isBoolean && draft.options.length < MAX_QUIZ_OPTIONS && (
            <Button
              variant="secondary"
              icon={<PlusIcon width={18} height={18} />}
              onClick={() => {
                setDraft({ ...draft, options: [...draft.options, ''] });
                setError('');
              }}
            >
              添加选项
            </Button>
          )}
        </fieldset>
        <TextAreaField
          id={`${fieldId}-explanation`}
          label="解析"
          rows={4}
          maxLength={1000}
          disabled={busy}
          value={draft.explanation}
          onChange={(event) => {
            setDraft({ ...draft, explanation: event.target.value });
            setError('');
          }}
        />
        {error && (
          <p className="quiz-form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function DeleteQuestionDialog({
  projectId,
  commit,
  state,
  onClose,
  onSaved,
}: QuizContext & {
  state: DeleteState;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');

  async function remove() {
    if (!acknowledged || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await commit((repo) =>
        repo.deleteQuizQuestion(projectId, state.quiz.id, state.question.id),
      );
      onSaved(`已删除「${state.quiz.title}」第 ${state.position} 题`);
      onClose();
    } catch (cause) {
      setError(messageOf(cause, '题目删除失败'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title="删除题目"
      busy={busy}
      onRequestClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            variant="danger"
            disabled={!acknowledged}
            busy={busy}
            busyLabel="正在删除…"
          >
            确认删除题目
          </Button>
        </>
      }
    >
      <div className="quiz-delete-copy">
        <p>
          将删除「{state.quiz.title}」第 {state.position} 题：
        </p>
        <p className="quiz-delete-question">{state.question.prompt}</p>
        <p>已有作答记录保留当时的题目与判分快照，删除后无法恢复这道题。</p>
        <label className="quiz-ack">
          <input
            type="checkbox"
            disabled={busy}
            checked={acknowledged}
            onChange={(event) => {
              setAcknowledged(event.target.checked);
              setError('');
            }}
          />
          <span>我已知晓，删除这道题</span>
        </label>
        {error && (
          <p className="quiz-form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function WrongToDeckDialog({
  projectId,
  commit,
  quizId,
  quizTitle,
  attempt,
  decks,
  onClose,
  onConverted,
}: QuizContext & {
  quizId: string;
  quizTitle: string;
  attempt: WrongTarget;
  decks: Workspace['decks'];
  onClose: () => void;
  onConverted: (message: string) => void;
}) {
  const selectId = useId();
  const sortedDecks = useMemo(() => sortDecks(decks), [decks]);
  const [deckId, setDeckId] = useState(sortedDecks[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const destination = sortedDecks.find((deck) => deck.id === deckId) ?? sortedDecks[0];

  async function convert() {
    if (!destination || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await commit((repo) =>
        repo.quizWrongToDeck(projectId, quizId, attempt.id, destination.id),
      );
      onConverted(
        `已把第 ${attempt.number} 次作答的错题加入「${destination.title}」：新增 ${result.added} 张，跳过 ${result.skipped} 张重复卡片`,
      );
      onClose();
    } catch (cause) {
      setError(messageOf(cause, '错题转卡失败'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title="错题转卡"
      busy={busy}
      onRequestClose={onClose}
      onSubmit={() => void convert()}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!destination}
            busy={busy}
            busyLabel="正在转卡…"
          >
            加入牌组
          </Button>
        </>
      }
    >
      <div className="quiz-wrong-dialog">
        <p>
          从「{quizTitle}」第 {attempt.number} 次作答转出 {attempt.wrongCount} 道错题。
          重复的正反面会自动跳过。
        </p>
        <SelectField
          id={selectId}
          label="目标牌组"
          value={destination?.id ?? ''}
          disabled={busy || sortedDecks.length === 0}
          error={error || undefined}
          onChange={(event) => {
            setDeckId(event.target.value);
            setError('');
          }}
        >
          {sortedDecks.map((deck) => (
            <option key={deck.id} value={deck.id}>
              {deck.title}
            </option>
          ))}
        </SelectField>
      </div>
    </Dialog>
  );
}

export function QuizzesSection({
  projectId,
  data,
  commit,
  onStart,
  onGoOutline,
  onCreateDeck,
  arrival = null,
  arrivalHit = null,
  onArrivalHandled,
}: QuizContext & {
  data: Workspace;
  onStart: (quizId: string) => void;
  onGoOutline: () => void;
  onCreateDeck: () => void;
  arrival?: SearchArrival | null;
  arrivalHit?: SearchArrival | null;
  onArrivalHandled?: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const model = useMemo(() => buildProjectQuizzes(data), [data]);
  const [editor, setEditor] = useState<EditorState>();
  const [deleting, setDeleting] = useState<DeleteState>();
  const [wrong, setWrong] = useState<WrongState>();
  const [status, setStatus] = useState('');

  const arrivalScope =
    arrival && (arrival.kind === 'quiz' || arrival.kind === 'question') ? arrival : null;
  useSearchArrivalFocus({
    arrival: arrivalScope,
    ready: true,
    missing: Boolean(
      arrivalScope &&
        (arrivalScope.kind === 'quiz'
          ? !data.quizzes.some((quiz) => quiz.id === arrivalScope.id)
          : !data.quizzes.some(
              (quiz) =>
                quiz.id === arrivalScope.parentId &&
                quiz.questions.some((question) => question.id === arrivalScope.id),
            )),
    ),
    prepare: (target) => {
      if (target.kind !== 'question') return;
      const details = document.querySelector<HTMLDetailsElement>(
        `details[data-quiz-manage="${CSS.escape(target.parentId)}"]`,
      );
      if (details) details.open = true;
    },
    selector: (target) => {
      if (target.kind === 'question') {
        return `article[data-quiz-id="${CSS.escape(target.parentId)}"] li[data-question-id="${CSS.escape(target.id)}"]`;
      }
      return target.kind === 'quiz'
        ? `article[data-quiz-id="${CSS.escape(target.id)}"]`
        : '';
    },
    onHandled: (target, outcome) => onArrivalHandled?.(target, outcome),
  });

  return (
    <section className="quiz-panel" aria-labelledby="quizzes-title">
      <header className="quiz-heading">
        <div>
          <p className="quiz-eyebrow">练习与反馈</p>
          <h2 id="quizzes-title" tabIndex={-1}>项目测验</h2>
          <p>每个测验单独保留题目、最高分、最近成绩与作答历史。</p>
        </div>
        {model.quizCount > 0 && (
          <Button variant="secondary" onClick={onGoOutline}>
            前往目录创建测验任务点
          </Button>
        )}
      </header>

      {status && (
        <p className="quiz-list-status" role="status" aria-live="polite">
          {status}
        </p>
      )}

      {model.quizCount === 0 ? (
        <EmptyState
          title="暂无测验"
          description="在目录中的章节下添加测验任务点，会自动创建同名测验；随后可以添加题目并开始作答。"
          action={
            <Button variant="primary" onClick={onGoOutline}>
              前往目录创建测验任务点
            </Button>
          }
        />
      ) : (
        <div className="quiz-card-list">
          {model.quizzes.map((view) => (
            <article
              className="ui-card quiz-card"
              key={view.id}
              data-quiz-id={view.id}
              data-search-arrival={
                arrivalHit?.kind === 'quiz' && arrivalHit.id === view.id ? 'true' : undefined
              }
              tabIndex={-1}
              aria-labelledby={`quiz-card-title-${view.id}`}
            >
              <header className="quiz-card-header">
                <div className="quiz-card-identity">
                  <p className="quiz-chapter">{view.chapterLabel}</p>
                  <div className="quiz-title-line">
                    <h3 id={`quiz-card-title-${view.id}`}>{view.title}</h3>
                    <Badge tone={view.status === 'completed' ? 'accent' : 'neutral'}>
                      {view.statusLabel}
                    </Badge>
                  </div>
                  <p>
                    {view.questionCount} 道题 · {view.typeSummary}
                  </p>
                </div>
                <div className="quiz-card-actions">
                  {view.primaryAction === 'addQuestion' ? (
                    <Button
                      variant="primary"
                      data-focus-key={`quiz:add:${view.id}`}
                      onClick={() => setEditor({ quiz: view.quiz })}
                    >
                      添加题目
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      data-focus-key={`quiz:start:${view.id}`}
                      onClick={() => onStart(view.id)}
                    >
                      {view.primaryLabel}
                    </Button>
                  )}
                  {view.questionCount > 0 && view.primaryAction !== 'addQuestion' && (
                    <Button variant="secondary" onClick={() => setEditor({ quiz: view.quiz })}>
                      添加题目
                    </Button>
                  )}
                </div>
              </header>

              <dl className="quiz-score-grid">
                <div>
                  <dt>最高分</dt>
                  <dd className="tabular">{scoreText(view.best)}</dd>
                  <small>{percentText(view.best)}</small>
                </div>
                <div>
                  <dt>最近成绩</dt>
                  <dd className="tabular">{scoreText(view.latest)}</dd>
                  <small>{percentText(view.latest)}</small>
                </div>
                <div>
                  <dt>作答次数</dt>
                  <dd className="tabular">{view.attemptCount}</dd>
                  <small>{view.latest ? `第 ${view.latest.number} 次最近` : '尚未提交'}</small>
                </div>
              </dl>

              {view.questionCount === 0 ? (
                <p className="quiz-empty-note">
                  还没有题目。先添加第一道题，作答入口会在题目保存后出现。
                </p>
              ) : (
                <details className="quiz-disclosure" data-quiz-manage={view.id}>
                  <summary>管理题目（{view.questionCount}）</summary>
                  <ol className="quiz-question-list">
                    {view.quiz.questions.map((question, index) => (
                      <li
                        className="quiz-question-row"
                        key={question.id}
                        data-question-id={question.id}
                        data-search-arrival={
                          arrivalHit?.kind === 'question' &&
                          arrivalHit.id === question.id &&
                          arrivalHit.parentId === view.id
                            ? 'true'
                            : undefined
                        }
                        tabIndex={-1}
                      >
                        <div>
                          <p className="quiz-question-meta">
                            第 {index + 1} 题 · {questionTypeLabels[question.type]}
                          </p>
                          <p className="quiz-question-prompt">{question.prompt}</p>
                        </div>
                        <div className="quiz-row-actions">
                          <Button
                            variant="text"
                            aria-label={`编辑第 ${index + 1} 题`}
                            onClick={() =>
                              setEditor({ quiz: view.quiz, question })
                            }
                          >
                            编辑
                          </Button>
                          <Button
                            variant="dangerText"
                            aria-label={`删除第 ${index + 1} 题`}
                            onClick={() =>
                              setDeleting({
                                quiz: view.quiz,
                                question,
                                position: index + 1,
                              })
                            }
                          >
                            删除
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              <details className="quiz-disclosure">
                <summary>作答历史（{view.attemptCount}）</summary>
                {view.history.length === 0 ? (
                  <p className="quiz-empty-note">还没有作答记录。</p>
                ) : (
                  <>
                    {data.decks.length === 0 &&
                      view.history.some((attempt) => attempt.wrongCount > 0) && (
                        <div className="quiz-history-next">
                          <p>有错题可转卡，但项目还没有牌组。先创建一个牌组，再回来选择目标。</p>
                          <Button variant="secondary" onClick={onCreateDeck}>
                            前往创建牌组
                          </Button>
                        </div>
                      )}
                    <ol className="quiz-history-list">
                      {view.history.map((attempt) => (
                        <li className="quiz-history-item" key={attempt.id}>
                          <div className="quiz-history-copy">
                            <div className="quiz-history-title">
                              <strong>第 {attempt.number} 次作答</strong>
                              <AttemptBadges attempt={attempt} />
                            </div>
                            <p>
                              <span className="tabular">
                                {attempt.score} / {attempt.total}（{attempt.percent}%）
                              </span>
                              <span>错题 {attempt.wrongCount}</span>
                            </p>
                            <time
                              dateTime={new Date(attempt.submittedAt).toISOString()}
                            >
                              {attempt.timeLabel}
                            </time>
                          </div>
                          {attempt.wrongCount === 0 ? (
                            <p className="quiz-no-wrong">本次全部答对，无需转卡。</p>
                          ) : data.decks.length > 0 ? (
                            <Button
                              variant="secondary"
                              aria-label={`第 ${attempt.number} 次作答错题转卡`}
                              onClick={() =>
                                setWrong({
                                  quizId: view.id,
                                  quizTitle: view.title,
                                  attempt,
                                })
                              }
                            >
                              错题转卡（{attempt.wrongCount}）
                            </Button>
                          ) : (
                            <p className="quiz-no-wrong">需要先创建牌组才能转卡。</p>
                          )}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </details>
            </article>
          ))}
        </div>
      )}

      {editor && (
        <QuestionEditor
          key={`${editor.quiz.id}:${editor.question?.id ?? 'new'}`}
          projectId={projectId}
          commit={commit}
          quiz={editor.quiz}
          question={editor.question}
          onClose={() => setEditor(undefined)}
          onSaved={setStatus}
        />
      )}
      {deleting && (
        <DeleteQuestionDialog
          key={`${deleting.quiz.id}:${deleting.question.id}`}
          projectId={projectId}
          commit={commit}
          state={deleting}
          onClose={() => setDeleting(undefined)}
          onSaved={setStatus}
        />
      )}
      {wrong && data.decks.length > 0 && (
        <WrongToDeckDialog
          key={`${wrong.quizId}:${wrong.attempt.id}`}
          projectId={projectId}
          commit={commit}
          quizId={wrong.quizId}
          quizTitle={wrong.quizTitle}
          attempt={wrong.attempt}
          decks={data.decks}
          onClose={() => setWrong(undefined)}
          onConverted={setStatus}
        />
      )}
    </section>
  );
}

function ResultOption({
  question,
  selected,
  index,
}: {
  question: QuizQuestion;
  selected: number[];
  index: number;
}) {
  const chosen = selected.includes(index);
  const correct = question.answer.includes(index);
  const status = correct
    ? chosen
      ? 'correct-selected'
      : 'correct'
    : chosen
      ? 'wrong'
      : 'neutral';
  const verdict = correct
    ? chosen
      ? '你的选择 · 正确答案'
      : '正确答案'
    : chosen
      ? '你的选择 · 错误'
      : '';
  return (
    <li className="quiz-result-option" data-status={status}>
      <span className="quiz-option-letter" aria-hidden="true">
        {optionLetter(index)}
      </span>
      <span className="quiz-result-option-text">{question.options[index]}</span>
      {verdict && (
        <span className="quiz-option-verdict">
          <span aria-hidden="true">{correct ? '✓' : '×'}</span>
          {verdict}
        </span>
      )}
    </li>
  );
}

function QuestionResult({
  question,
  selected,
  correct,
  index,
}: {
  question: QuizQuestion;
  selected: number[];
  correct: boolean;
  index: number;
}) {
  return (
    <li className="ui-card quiz-result-card" data-correct={correct ? 'true' : 'false'}>
      <header className="quiz-result-card-header">
        <div>
          <p className="quiz-question-meta">
            第 {index + 1} 题 · {questionTypeLabels[question.type]}
          </p>
          <h3>{question.prompt}</h3>
        </div>
        <Badge tone={correct ? 'accent' : 'danger'}>
          <span aria-hidden="true">{correct ? '✓' : '×'}</span>{' '}
          {correct ? '回答正确' : '回答错误'}
        </Badge>
      </header>
      <ul className="quiz-result-options" aria-label={`第 ${index + 1} 题选项与作答`}>
        {question.options.map((_, optionIndex) => (
          <ResultOption
            key={optionIndex}
            question={question}
            selected={selected}
            index={optionIndex}
          />
        ))}
      </ul>
      <div className="quiz-explanation">
        <strong>解析</strong>
        <p>{question.explanation}</p>
      </div>
    </li>
  );
}

export function QuizSession({
  projectId,
  quiz,
  decks,
  commit,
  onBack,
  onCreateDeck,
}: QuizContext & {
  quiz: Quiz;
  decks: Workspace['decks'];
  onBack: () => void;
  onCreateDeck: () => void;
}) {
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  // Once an incomplete submit has shown guidance, every subsequently empty
  // question belongs to that live missing set, including questions that were
  // answered before the first incomplete submit.
  const [missingGuideActive, setMissingGuideActive] = useState(false);
  const [alertVersion, setAlertVersion] = useState(0);
  const [pulseQuestionId, setPulseQuestionId] = useState('');
  const [result, setResult] = useState<QuizAttempt>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const guideFrameRef = useRef<number | null>(null);
  const resultFrameRef = useRef<number | null>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [wrongOpen, setWrongOpen] = useState(false);
  const [conversionMessage, setConversionMessage] = useState('');
  const questions = quiz.questions;
  const answered = questions.filter((question) => answers[question.id]?.length).length;
  const progress = questions.length
    ? Math.round((answered / questions.length) * 100)
    : 0;
  const unansweredAfterGuide = missingGuideActive
    ? questions.filter((question) => !answers[question.id]?.length)
    : [];
  const summary = result ? quizResultSummary(quiz, result) : undefined;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (guideFrameRef.current !== null) cancelAnimationFrame(guideFrameRef.current);
      if (resultFrameRef.current !== null) cancelAnimationFrame(resultFrameRef.current);
    };
  }, []);

  useEffect(() => {
    if (!result) return;
    resultFrameRef.current = requestAnimationFrame(() => {
      resultHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => {
      if (resultFrameRef.current !== null) {
        cancelAnimationFrame(resultFrameRef.current);
        resultFrameRef.current = null;
      }
    };
  }, [result]);

  function guideToMissing(missing: QuizQuestion[]) {
    setMissingGuideActive(true);
    setAlertVersion((current) => current + 1);
    setPulseQuestionId('');
    if (guideFrameRef.current !== null) cancelAnimationFrame(guideFrameRef.current);
    guideFrameRef.current = requestAnimationFrame(() => {
      guideFrameRef.current = null;
      const first = missing[0];
      if (!first) return;
      setPulseQuestionId(first.id);
      const target = document.getElementById(`quiz-question-${first.id}`);
      target?.scrollIntoView({ block: 'center', behavior: 'auto' });
      target?.focus({ preventScroll: true });
    });
  }

  function choose(question: QuizQuestion, optionIndex: number) {
    const next = selectQuizAnswer(
      question.type,
      answers[question.id] ?? [],
      optionIndex,
    );
    setAnswers((current) => ({ ...current, [question.id]: next }));
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current || result) return;
    const missing = questions.filter((question) => !answers[question.id]?.length);
    if (missing.length) {
      guideToMissing(missing);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const submitted = await commit((repo) =>
        repo.submitQuiz(projectId, quiz.id, answers),
      );
      if (!mountedRef.current) return;
      const resultSummary = quizResultSummary(quiz, submitted);
      setResult(submitted);
      setAnnouncement(
        `第 ${submitted.number} 次作答完成，得分 ${submitted.score} / ${submitted.total}，${resultSummary.percent}%，答对 ${resultSummary.correctCount} 题，答错 ${resultSummary.wrongCount} 题`,
      );
    } catch (cause) {
      if (mountedRef.current) {
        setError(`${messageOf(cause, '判分保存失败')}。作答已保留，请重试提交。`);
        setAnnouncement('判分保存失败，作答已保留，请重试');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  function restart() {
    setAnswers({});
    setMissingGuideActive(false);
    setPulseQuestionId('');
    setResult(undefined);
    setError('');
    setConversionMessage('');
    setAnnouncement('已重新开始作答');
    requestAnimationFrame(() => {
      document.getElementById(`quiz-question-${questions[0]?.id}`)?.focus();
    });
  }

  if (questions.length === 0) {
    return (
      <section className="quiz-focus quiz-focus-empty" aria-labelledby="quiz-focus-title">
        <header className="quiz-focus-header">
          <Button variant="text" onClick={onBack}>
            返回测验
          </Button>
          <div className="quiz-focus-identity">
            <p>专注作答</p>
            <h2 id="quiz-focus-title">{quiz.title}</h2>
          </div>
          <span className="review-count tabular">0 道题</span>
        </header>
        <div className="quiz-focus-empty-body">
          <h3>这个测验还没有题目</h3>
          <p>返回测验列表添加题目后，再开始作答。</p>
          <Button variant="primary" onClick={onBack}>
            返回测验添加题目
          </Button>
        </div>
      </section>
    );
  }

  if (result && summary) {
    const wrongTarget: WrongTarget = {
      id: result.id,
      number: result.number,
      wrongCount: summary.wrongCount,
    };
    return (
      <section className="quiz-focus quiz-result-focus" aria-labelledby="quiz-focus-title">
        <header className="quiz-focus-header">
          <Button variant="text" onClick={onBack}>
            返回测验
          </Button>
          <div className="quiz-focus-identity">
            <p>作答结果</p>
            <h2 id="quiz-focus-title">{quiz.title}</h2>
          </div>
          <span className="review-count tabular">第 {result.number} 次</span>
        </header>

        <article className="quiz-result-hero">
          <div className="quiz-result-marks" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <span
                key={index}
                style={{ '--quiz-mark-index': index } as CSSProperties}
              />
            ))}
          </div>
          <p className="quiz-result-overline">本次得分</p>
          <h3 ref={resultHeadingRef} tabIndex={-1} className="quiz-result-score">
            <span className="tabular">
              {summary.score} / {summary.total}
            </span>
            <strong className="tabular">{summary.percent}%</strong>
          </h3>
          <p className="quiz-result-verdict">{summary.statusLabel}</p>
          <div
            className="quiz-result-progress"
            role="progressbar"
            aria-label="本次得分"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={summary.percent}
            aria-valuetext={`${summary.score} / ${summary.total}，${summary.percent}%`}
          >
            <span
              className="quiz-result-progress-fill"
              style={{ width: `${summary.percent}%` }}
            />
          </div>
          <dl className="quiz-result-stats">
            <div>
              <dt>本次</dt>
              <dd>{summary.score} / {summary.total}（{summary.percent}%）</dd>
            </div>
            <div>
              <dt>最高</dt>
              <dd>{summary.bestLabel}</dd>
            </div>
            <div>
              <dt>最近</dt>
              <dd>{summary.recentLabel}</dd>
            </div>
            <div>
              <dt>作答序号</dt>
              <dd>第 {summary.attemptNumber} 次</dd>
            </div>
          </dl>
        </article>

        <div className="quiz-result-next">
          {summary.wrongCount === 0 ? (
            <p>
              <span aria-hidden="true">✓</span> 本次全部答对，没有需要加入牌组的错题。
            </p>
          ) : decks.length === 0 ? (
            <>
              <p>
                本次有 {summary.wrongCount} 道错题，但项目还没有牌组。可以先创建牌组，再从作答历史转卡。
              </p>
              <Button variant="secondary" onClick={onCreateDeck}>
                前往创建牌组
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => setWrongOpen(true)}>
              错题转卡（{summary.wrongCount}）
            </Button>
          )}
          {conversionMessage && (
            <p className="quiz-conversion-status" role="status">
              {conversionMessage}
            </p>
          )}
        </div>

        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>

        <ol className="quiz-result-list">
          {result.results.map((item, index) => (
            <QuestionResult
              key={item.question.id}
              question={item.question}
              selected={item.selected}
              correct={item.correct}
              index={index}
            />
          ))}
        </ol>

        <footer className="quiz-result-actions">
          <Button variant="primary" onClick={restart}>
            重新作答
          </Button>
          <Button variant="secondary" onClick={onBack}>
            返回测验列表
          </Button>
        </footer>

        {wrongOpen && (
          <WrongToDeckDialog
            projectId={projectId}
            commit={commit}
            quizId={quiz.id}
            quizTitle={quiz.title}
            attempt={wrongTarget}
            decks={decks}
            onClose={() => setWrongOpen(false)}
            onConverted={(message) => {
              setConversionMessage(message);
              setAnnouncement(message);
            }}
          />
        )}
      </section>
    );
  }

  return (
    <section className="quiz-focus quiz-answer-focus" aria-labelledby="quiz-focus-title">
      <header className="quiz-focus-header">
        <Button variant="text" onClick={onBack}>
          返回测验
        </Button>
        <div className="quiz-focus-identity">
          <p>专注作答</p>
          <h2 id="quiz-focus-title">{quiz.title}</h2>
        </div>
        <span className="review-count tabular">
          {answered} / {questions.length}
        </span>
      </header>
      <div
        className="quiz-focus-progress"
        role="progressbar"
        aria-label="作答进度"
        aria-valuemin={0}
        aria-valuemax={questions.length}
        aria-valuenow={answered}
        aria-valuetext={`已作答 ${answered} / ${questions.length} 题，${progress}%`}
      >
        <span style={{ width: `${progress}%` }} />
      </div>

      <form className="workspace quiz-form quiz-attempt-form" noValidate onSubmit={(event) => void submit(event)}>
        <ol className="quiz-attempt-list">
          {questions.map((question, index) => {
            const invalidQuestion = unansweredAfterGuide.some(
              (item) => item.id === question.id,
            );
            const optionType =
              question.type === 'multiple' ? 'checkbox' : 'radio';
            return (
              <li key={question.id}>
                <fieldset
                  id={`quiz-question-${question.id}`}
                  className="quiz-question-card"
                  tabIndex={-1}
                  disabled={busy}
                  data-invalid={invalidQuestion ? 'true' : undefined}
                  data-pulse={pulseQuestionId === question.id ? 'true' : undefined}
                  aria-describedby={
                    invalidQuestion ? 'quiz-missing-notice' : undefined
                  }
                >
                  <legend>
                    第 {index + 1} 题 · {questionTypeLabels[question.type]}
                  </legend>
                  <p className="quiz-attempt-prompt">{question.prompt}</p>
                  <div className="quiz-answer-options">
                    {question.options.map((option, optionIndex) => {
                      const checked = Boolean(
                        answers[question.id]?.includes(optionIndex),
                      );
                      return (
                        <label
                          className="quiz-answer-option"
                          key={optionIndex}
                          data-selected={checked ? 'true' : undefined}
                        >
                          <input
                            className="quiz-choice-input"
                            type={optionType}
                            name={`quiz-answer-${question.id}`}
                            checked={checked}
                            aria-label={`第 ${index + 1} 题${optionLetter(optionIndex)}：${option}`}
                            onChange={() => choose(question, optionIndex)}
                          />
                          <span className="quiz-option-letter" aria-hidden="true">
                            {optionLetter(optionIndex)}
                          </span>
                          <span className="quiz-answer-option-text">{option}</span>
                        </label>
                      );
                    })}
                  </div>
                  {invalidQuestion && (
                    <p className="quiz-question-error">
                      <span aria-hidden="true">!</span>
                      这道题尚未作答
                    </p>
                  )}
                </fieldset>
              </li>
            );
          })}
        </ol>

        {unansweredAfterGuide.length > 0 && (
          <div
            id="quiz-missing-notice"
            className="quiz-missing-notice"
            role="alert"
          >
            <AlertCircleIcon width={20} height={20} />
            <span key={alertVersion}>
              还有 {unansweredAfterGuide.length} 道题未作答
            </span>
          </div>
        )}
        {error && (
          <div className="quiz-submit-error" role="alert">
            <p>{error}</p>
          </div>
        )}
        <footer className="quiz-submit-bar">
          <p>
            每题 1 分；多选题须与正确答案完全一致才得分。
            {answered < questions.length && ' 可以先提交，系统会带你定位漏题。'}
          </p>
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            busyLabel="正在判分…"
            onClick={() => {
              if (!busy) setPulseQuestionId('');
            }}
          >
            {error ? '重试提交' : '提交答案'}
          </Button>
        </footer>
      </form>

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </section>
  );
}
