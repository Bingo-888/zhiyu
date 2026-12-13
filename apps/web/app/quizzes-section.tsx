'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  bestQuizAttempt,
  MAX_QUIZ_OPTIONS,
  QUIZ_BOOLEAN_OPTIONS,
  sortDecks,
  type ProjectRepository,
  type Quiz,
  type QuizAttempt,
  type QuizQuestion,
  type QuizQuestionInput,
  type Workspace,
} from '@zhiyu/storage';

type QuizActions = {
  projectId: string;
  run: (action: (repo: ProjectRepository) => Promise<unknown>, onError?: (message: string) => void) => Promise<void>;
};

const questionTypeLabels = { single: '单选题', multiple: '多选题', boolean: '判断题' };
const gradingRule = '每题 1 分，多选题须与正确答案完全一致才得分，部分正确不得分。';

function score(attempt?: QuizAttempt) {
  return attempt ? `${attempt.score} / ${attempt.total}` : '暂无';
}

function optionLetter(index: number) {
  return String.fromCharCode(65 + index);
}

function chooseAnswer(type: QuizQuestion['type'], selected: number[], index: number, checked: boolean) {
  if (type !== 'multiple') return [index];
  return checked ? [...selected, index] : selected.filter((item) => item !== index);
}

function ScoreSummary({ quiz }: { quiz: Quiz }) {
  return (
    <p className="muted smaller">
      最高分：{score(bestQuizAttempt(quiz.attempts))} · 最近成绩：{score(quiz.attempts[0])} · 累计作答 {quiz.attemptCount} 次
    </p>
  );
}

function QuestionEditor({ projectId, run, quiz, question, onClose }: QuizActions & {
  quiz: Quiz;
  question?: QuizQuestion;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<QuizQuestionInput>(() => question ?? {
    type: 'single', prompt: '', options: ['', ''], answer: [], explanation: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isBoolean = draft.type === 'boolean';

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let saved = false;
      await run(async (repo) => {
        await repo.saveQuizQuestion(projectId, quiz.id, draft);
        saved = true;
      }, setError);
      if (saved) onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="quiz-editor-title"
      className="surface modal"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form className="modal-form quiz-form" onSubmit={(event) => void save(event)}>
        <h2 id="quiz-editor-title">{question ? '编辑题目' : '新增题目'}</h2>
        <label className="field">
          <span>题型</span>
          <select value={draft.type} disabled={busy} onChange={(event) => {
            const type = event.target.value;
            if (type !== 'single' && type !== 'multiple' && type !== 'boolean') return;
            setDraft({
              ...draft,
              type,
              options: type === 'boolean' ? [...QUIZ_BOOLEAN_OPTIONS] : isBoolean ? ['', ''] : draft.options,
              answer: type === 'boolean' || isBoolean ? [] : type === 'single' ? draft.answer.slice(0, 1) : draft.answer,
            });
          }}>
            <option value="single">单选题</option>
            <option value="multiple">多选题</option>
            <option value="boolean">判断题</option>
          </select>
        </label>
        <label className="field">
          <span>题干</span>
          <textarea rows={2} required disabled={busy} value={draft.prompt} onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} />
        </label>
        <fieldset className="quiz-choices" disabled={busy}>
          <legend>选项与正确答案</legend>
          <p className="muted smaller">
            {draft.type === 'multiple' ? `请勾选至少两个正确选项。${gradingRule}` : '请选择一个正确选项。'}
          </p>
          {draft.options.map((option, index) => {
            const letter = optionLetter(index);
            return (
              <div className="quiz-option-editor" key={index}>
                <input
                  className="quiz-choice-input"
                  type={draft.type === 'multiple' ? 'checkbox' : 'radio'}
                  name="quiz-editor-answer"
                  aria-label={`正确答案 ${letter}`}
                  checked={draft.answer.includes(index)}
                  onChange={(event) => setDraft({ ...draft, answer: chooseAnswer(draft.type, draft.answer, index, event.target.checked) })}
                />
                {isBoolean ? <span>{letter} · {option}</span> : (
                  <input
                    aria-label={`选项 ${letter}`}
                    placeholder={`选项 ${letter}`}
                    required
                    value={option}
                    onChange={(event) => {
                      const text = event.target.value;
                      setDraft({ ...draft, options: draft.options.map((value, item) => item === index ? text : value) });
                    }}
                  />
                )}
                {!isBoolean && draft.options.length > 2 && (
                  <button type="button" className="button" aria-label={`移除选项 ${letter}`} onClick={() => setDraft({
                    ...draft,
                    options: draft.options.filter((_, item) => item !== index),
                    answer: draft.answer.filter((item) => item !== index).map((item) => item > index ? item - 1 : item),
                  })}>移除</button>
                )}
              </div>
            );
          })}
          {!isBoolean && draft.options.length < MAX_QUIZ_OPTIONS && (
            <button type="button" className="button" onClick={() => setDraft({ ...draft, options: [...draft.options, ''] })}>
              添加选项
            </button>
          )}
        </fieldset>
        <label className="field">
          <span>解析</span>
          <textarea rows={3} required disabled={busy} value={draft.explanation} onChange={(event) => setDraft({ ...draft, explanation: event.target.value })} />
        </label>
        {error && <p role="alert" className="danger-text">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="button primary" disabled={busy}>保存题目</button>
        </div>
      </form>
    </dialog>
  );
}

function WrongToDeck({ projectId, run, quizId, attempt, decks }: QuizActions & {
  quizId: string;
  attempt: QuizAttempt;
  decks: Workspace['decks'];
}) {
  const [deckId, setDeckId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sortedDecks = sortDecks(decks);
  const destination = sortedDecks.find((deck) => deck.id === deckId) ?? sortedDecks[0];

  if (!attempt.results.some((item) => !item.correct)) return null;
  if (!destination) return <p className="muted smaller">项目还没有牌组。请在目录创建牌组任务点后再转卡。</p>;

  async function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!destination || busy) return;
    setStatus('');
    setError('');
    setBusy(true);
    try {
      await run(async (repo) => {
        const { added, skipped } = await repo.quizWrongToDeck(projectId, quizId, attempt.id, destination.id);
        setStatus(`已添加 ${added} 张卡片，跳过 ${skipped} 张重复卡片`);
      }, setError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <form onSubmit={(event) => void convert(event)}>
        <label className="bar">
          目标牌组
          <select disabled={busy} value={destination.id} onChange={(event) => setDeckId(event.target.value)}>
            {sortedDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.title}</option>)}
          </select>
        </label>
        <button type="submit" className="button primary" disabled={busy}>错题转卡</button>
      </form>
      {status && <p role="status" className="status-banner">{status}</p>}
      {error && <p role="alert" className="danger-text">{error}</p>}
    </div>
  );
}

export function QuizzesSection({ projectId, data, run, onStart, onGoOutline }: QuizActions & {
  data: Workspace;
  onStart: (quizId: string) => void;
  onGoOutline: () => void;
}) {
  const [editor, setEditor] = useState<{ quiz: Quiz; question?: QuizQuestion }>();
  const [deleting, setDeleting] = useState(false);

  async function remove(quiz: Quiz, question: QuizQuestion) {
    if (deleting || !confirm('删除这道题？已提交的作答记录不会修改。')) return;
    setDeleting(true);
    try {
      await run((repo) => repo.deleteQuizQuestion(projectId, quiz.id, question.id));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="quiz-section" aria-labelledby="quizzes-title">
      <article className="surface">
        <div className="bar">
          <h2 id="quizzes-title">项目测验</h2>
          <button type="button" className="button" onClick={onGoOutline}>前往目录创建测验任务点</button>
        </div>
        {!data.quizzes.length && <p className="muted">暂无测验。在目录中的章节下添加测验任务点，会自动创建同名测验。</p>}
      </article>
      {data.quizzes.map((quiz) => (
        <article className="surface" key={quiz.id}>
          <div className="bar">
            <div>
              <h3>{quiz.title}</h3>
              <p className="muted smaller">共 {quiz.questions.length} 道题</p>
            </div>
            <button type="button" className="button primary" disabled={!quiz.questions.length || deleting} onClick={() => onStart(quiz.id)}>开始作答</button>
            <button type="button" className="button" disabled={deleting} onClick={() => setEditor({ quiz })}>新增题目</button>
          </div>
          <ScoreSummary quiz={quiz} />
          {quiz.questions.length ? (
            <ol className="quiz-list">
              {quiz.questions.map((question, index) => (
                <li className="quiz-row" key={question.id}>
                  <div className="quiz-question-text">
                    <span className="muted smaller">第 {index + 1} 题 · {questionTypeLabels[question.type]}</span>
                    <p>{question.prompt}</p>
                  </div>
                  <div className="bar">
                    <button type="button" className="button" disabled={deleting} aria-label={`编辑第 ${index + 1} 题`} onClick={() => setEditor({ quiz, question })}>编辑</button>
                    <button type="button" className="button danger" disabled={deleting} aria-label={`删除第 ${index + 1} 题`} onClick={() => void remove(quiz, question)}>删除</button>
                  </div>
                </li>
              ))}
            </ol>
          ) : <p className="muted">暂无题目，请先新增题目。</p>}
          {quiz.attempts.length > 0 && (
            <details className="quiz-history">
              <summary>作答历史</summary>
              <ul className="quiz-list">
                {quiz.attempts.map((attempt) => (
                  <li className="quiz-row" key={attempt.id}>
                    <div>
                      <p>第 {attempt.number} 次 · {score(attempt)} 分 · {attempt.total} 道题</p>
                      <p className="muted smaller">{new Date(attempt.submittedAt).toLocaleString()}</p>
                    </div>
                    <WrongToDeck projectId={projectId} run={run} quizId={quiz.id} attempt={attempt} decks={data.decks} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </article>
      ))}
      {editor && <QuestionEditor projectId={projectId} run={run} {...editor} onClose={() => setEditor(undefined)} />}
    </section>
  );
}

function answerText(question: QuizQuestion, answer: number[]) {
  return question.options.filter((_, index) => answer.includes(index)).join('、') || '未作答';
}

export function QuizSession({ projectId, quiz, decks, run, onBack }: QuizActions & {
  quiz?: Quiz;
  decks: Workspace['decks'];
  onBack: () => void;
}) {
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  const [result, setResult] = useState<QuizAttempt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const questions = quiz?.questions ?? [];
  const answered = questions.filter((question) => answers[question.id]?.length).length;

  useEffect(() => {
    heading.current?.focus();
  }, [result]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quiz || !questions.length || answered !== questions.length || busy) return;
    setBusy(true);
    setError('');
    try {
      let submitted: QuizAttempt | undefined;
      await run(async (repo) => {
        submitted = await repo.submitQuiz(projectId, quiz.id, answers);
      }, setError);
      setResult(submitted);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="quiz-section" aria-labelledby="quiz-session-title">
      <article className="surface">
        <div className="bar">
          <h1 id="quiz-session-title" ref={heading} tabIndex={-1}>
            {quiz ? `${quiz.title} · ${result ? '作答结果' : '作答'}` : '找不到测验'}
          </h1>
          <button type="button" className="button" onClick={onBack} disabled={busy}>返回测验</button>
        </div>
        {quiz && result ? (
          <>
            <h2>总分：{score(result)}</h2>
            <ScoreSummary quiz={quiz} />
            <WrongToDeck key={result.id} projectId={projectId} run={run} quizId={quiz.id} attempt={result} decks={decks} />
            <div><button type="button" className="button" disabled={busy} onClick={() => {
              setAnswers({});
              setResult(undefined);
            }}>重新作答</button></div>
          </>
        ) : quiz && questions.length > 0 ? (
          <>
            <p>{gradingRule} 请完成所有题目后提交。</p>
            <p className="muted smaller">已作答 {answered} / {questions.length}</p>
          </>
        ) : quiz && <p className="muted">暂无题目，请返回测验新增题目。</p>}
        {error && <p role="alert" className="danger-text">{error}</p>}
      </article>
      {quiz && result ? (
        <ol className="quiz-list">
          {result.results.map(({ question, selected, correct }, index) => (
            <li className="surface quiz-result" key={question.id}>
              <h3 className="quiz-question-text">第 {index + 1} 题 · {question.prompt}</h3>
              <p className={correct ? undefined : 'danger-text'}>{correct ? '答对' : '答错'}</p>
              <p>你的答案：{answerText(question, selected)}</p>
              <p>正确答案：{answerText(question, question.answer)}</p>
              <p className="quiz-question-text">解析：{question.explanation}</p>
            </li>
          ))}
        </ol>
      ) : quiz && questions.length > 0 && (
        <form className="quiz-form" onSubmit={(event) => void submit(event)}>
          {questions.map((question, index) => (
            <fieldset key={question.id} className="surface quiz-choices quiz-question" disabled={busy}>
              <legend className="quiz-question-text">第 {index + 1} 题 · {questionTypeLabels[question.type]} · {question.prompt}</legend>
              {question.options.map((option, item) => (
                <label className="quiz-choice" key={item}>
                  <input
                    className="quiz-choice-input"
                    type={question.type === 'multiple' ? 'checkbox' : 'radio'}
                    name={`quiz-answer-${question.id}`}
                    checked={Boolean(answers[question.id]?.includes(item))}
                    onChange={(event) => {
                      const { checked } = event.target;
                      setAnswers((current) => ({ ...current, [question.id]: chooseAnswer(question.type, current[question.id] ?? [], item, checked) }));
                    }}
                  />
                  <span>{option}</span>
                </label>
              ))}
            </fieldset>
          ))}
          <div>
            <button type="submit" className="button primary" disabled={busy || answered !== questions.length}>提交答案</button>
          </div>
        </form>
      )}
    </section>
  );
}
