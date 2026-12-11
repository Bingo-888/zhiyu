import {
  empty, heading, html, icon, iconButton, link, modal, notice, options, progressBar, report,
} from './ui.js';
import { createMotionScope } from './motion.js';
import { computeScoreFillPlan, computeStaggerDelays } from './motion-state.js';
import { executeProjectOperation } from './project-store.js';
import {
  BOOLEAN_OPTIONS,
  MAX_QUESTION_PROMPT_LENGTH,
  MAX_QUIZ_EXPLANATION_LENGTH,
  MAX_QUIZ_OPTION_LENGTH,
  MAX_QUIZ_OPTIONS,
  MIN_QUIZ_OPTIONS,
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  formatQuizScore,
  questionOptionLabel,
  questionOptions,
  questionTypeLabel,
  optionLetter,
  quizAttemptWrongCount,
  quizQuestionCounts,
  quizScoreSummary,
  quizTaskPoint,
  selectionLabel,
} from './quizzes.js';
import { sortDecks } from './decks.js';

export function quizRoute(projectId, quizId = '') {
  return 'project/' + encodeURIComponent(projectId) + '/quizzes'
    + (quizId ? '/' + encodeURIComponent(quizId) : '');
}

function quizzesRoute(project) {
  return quizRoute(project.id);
}

function quizzesOf(state, projectId) {
  return (Array.isArray(state?.quizzes) ? state.quizzes : [])
    .filter(quiz => quiz?.projectId === projectId)
    .sort((a, b) => (Number(a?.createdAt) || 0) - (Number(b?.createdAt) || 0)
      || String(a?.id ?? '').localeCompare(String(b?.id ?? '')));
}

function decksOf(state, projectId) {
  return sortDecks((Array.isArray(state?.decks) ? state.decks : [])
    .filter(deck => deck?.projectId === projectId));
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatAttemptTime(timestamp) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return '时间未知';
  const date = new Date(value);
  return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 '
    + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
}

function attemptPercentLabel(attempt) {
  const percent = Number(attempt?.percent);
  return Number.isFinite(percent) ? '（' + percent + '%）' : '';
}

function attemptRow(attempt, summary, quiz, decks) {
  const wrong = quizAttemptWrongCount(attempt);
  const best = summary.best?.id === attempt.id;
  const latest = summary.latest?.id === attempt.id;
  const time = formatAttemptTime(attempt.submittedAt);
  return '<li class="quiz-attempt' + (best ? ' is-best' : '') + '">'
    + '<span class="quiz-attempt-time">' + html(time) + '</span>'
    + '<span class="quiz-attempt-score">' + html(formatQuizScore(attempt))
    + html(attemptPercentLabel(attempt)) + '</span>'
    + '<span class="quiz-attempt-meta">共 ' + Number(attempt.total) + ' 题 · '
    + (wrong ? '答错 ' + wrong + ' 题' : '全部答对') + '</span>'
    + (best ? '<span class="quiz-attempt-badge">最高分</span>' : '')
    + (latest ? '<span class="quiz-attempt-badge is-latest">最近</span>' : '')
    + (wrong && decks.length
      ? iconButton('把「' + time + '」的错题加入牌组', 'cards',
        'data-wrong-to-deck="' + html(attempt.id) + '" data-quiz="' + html(quiz.id) + '"')
      : '')
    + '</li>';
}

/** 作答历史：按提交时间倒序列出每次作答的时间、分数与题目数量。 */
function quizHistoryMarkup(summary, quiz, decks) {
  if (!summary.count) return '';
  const rows = [...summary.attempts].reverse()
    .map(attempt => attemptRow(attempt, summary, quiz, decks)).join('');
  const count = summary.attemptCount > summary.count
    ? '共 ' + summary.attemptCount + ' 次作答，保留最近 ' + summary.count + ' 次'
    : '共 ' + summary.attemptCount + ' 次作答';
  return '<section class="quiz-history" aria-label="作答历史">'
    + '<div class="quiz-history-head"><h3>作答历史</h3>'
    + '<span class="muted smaller">' + html(count) + '</span></div>'
    + '<ol class="quiz-attempt-list">' + rows + '</ol>'
    + '</section>';
}

function shortText(text, limit = 32) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? value.slice(0, limit) + '…' : value;
}

function questionList(quiz) {
  return (Array.isArray(quiz?.questions) ? quiz.questions : [])
    .filter(question => question && typeof question === 'object');
}

function chapterTitle(state, taskPoint) {
  return (Array.isArray(state?.chapters) ? state.chapters : [])
    .find(chapter => chapter?.id === taskPoint?.chapterId)?.title || '';
}

function questionTypeSummary(counts) {
  const parts = [];
  for (const type of QUESTION_TYPES) {
    if (counts[type]) parts.push(questionTypeLabel(type) + ' ' + counts[type]);
  }
  return parts.length ? parts.join(' · ') : '还没有题目';
}

function questionRow(quiz, question, index) {
  const label = '第 ' + (index + 1) + ' 题';
  return '<div class="row quiz-question-row" data-question="' + html(question.id) + '">'
    + '<span class="row-title">'
    + '<strong>' + html(label + ' · ' + questionTypeLabel(question.type)) + '</strong>'
    + '<small>' + html(shortText(question.prompt, 60)) + '</small>'
    + '</span>'
    + '<div class="row-actions">'
    + iconButton('编辑' + label, 'edit',
      'data-edit-question="' + html(question.id) + '" data-quiz="' + html(quiz.id) + '"')
    + iconButton('删除' + label, 'trash',
      'data-delete-question="' + html(question.id) + '" data-quiz="' + html(quiz.id) + '"', 'danger-icon')
    + '</div></div>';
}

function quizGroup(quiz, state, project) {
  const taskPoint = quizTaskPoint(state, quiz);
  const counts = quizQuestionCounts(quiz);
  const summary = quizScoreSummary(quiz);
  const decks = decksOf(state, project.id);
  const metaParts = [questionTypeSummary(counts)];
  const chapter = chapterTitle(state, taskPoint);
  if (chapter) metaParts.unshift('所属章节：' + chapter);
  if (summary.count === 1) {
    metaParts.push('最近成绩 ' + formatQuizScore(summary.latest)
      + attemptPercentLabel(summary.latest));
  } else if (summary.count > 1) {
    metaParts.push('最高分 ' + formatQuizScore(summary.best));
    metaParts.push('最近成绩 ' + formatQuizScore(summary.latest));
  }
  if (taskPoint?.completedAt) metaParts.push('任务点已完成');
  const label = shortText(quiz.title || '测验');
  return '<section class="surface padded quiz-group" data-quiz="' + html(quiz.id) + '">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('quiz') + '</span>'
    + '<div><h2>' + html(quiz.title || '测验') + '</h2><p>' + html(metaParts.join(' · ')) + '</p></div>'
    + '</div><div class="actions">'
    + (counts.total
      ? link(summary.count ? '重做测验' : '开始测验', quizRoute(project.id, quiz.id), 'small soft', 'quiz')
      : '')
    + iconButton('在「' + label + '」中添加题目', 'plus',
      'data-add-question="' + html(quiz.id) + '"')
    + '</div></div>'
    + (counts.total
      ? '<div class="quiz-question-list">'
        + questionList(quiz).map((question, index) => questionRow(quiz, question, index)).join('')
        + '</div>'
      : '<p class="muted smaller">还没有题目。点击「添加题目」，为这个测验添加单选题、多选题或判断题。</p>')
    + quizHistoryMarkup(summary, quiz, decks)
    + '</section>';
}

export function projectQuizzesSection(project, state) {
  const quizzes = quizzesOf(state, project.id);
  if (!quizzes.length) {
    return '<section class="section project-quizzes">'
      + empty(
        '项目内还没有测验',
        '在「目录」里给章节添加测验任务点，再添加单选、多选和判断题；全部作答提交后自动判分并记录成绩。',
        'quiz',
        '<div class="actions">'
        + link('前往目录创建测验', 'project/' + encodeURIComponent(project.id) + '/outline', 'soft', 'toc')
        + '</div>',
      )
      + '</section>';
  }
  const totalQuestions = quizzes.reduce((sum, quiz) => sum + quizQuestionCounts(quiz).total, 0);
  return '<section class="section project-quizzes">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('quiz') + '</span>'
    + '<div><h2>项目测验</h2><p>共 ' + quizzes.length + ' 个测验 · ' + totalQuestions
    + ' 道题，提交后自动判分并记录成绩。</p></div>'
    + '</div>' + link('前往目录', 'project/' + encodeURIComponent(project.id) + '/outline', 'small', 'toc')
    + '</div>'
    + '<div class="quiz-board">' + quizzes.map(quiz => quizGroup(quiz, state, project)).join('') + '</div>'
    + '</section>';
}

// --- 作答 -----------------------------------------------------------------

function optionMarkup(question, optionIndex, text) {
  const type = question.type;
  const inputType = type === 'multiple' ? 'checkbox' : 'radio';
  return '<label class="quiz-option">'
    + '<input type="' + inputType + '" name="q-' + html(question.id) + '" value="' + optionIndex + '">'
    + '<span class="quiz-option-label" aria-hidden="true">'
    + html(questionOptionLabel(question, optionIndex)) + '</span>'
    + '<span class="quiz-option-text">' + html(text) + '</span>'
    + '</label>';
}

function answeringQuestionMarkup(question, index) {
  const choices = questionOptions(question);
  return '<article class="surface quiz-question" data-question="' + html(question.id) + '">'
    + '<div class="quiz-question-head">'
    + '<span class="quiz-index">第 ' + (index + 1) + ' 题</span>'
    + '<span class="quiz-type">' + html(questionTypeLabel(question.type)) + '</span>'
    + '</div>'
    + '<p class="quiz-prompt">' + html(question.prompt) + '</p>'
    + '<div class="quiz-options">'
    + choices.map((text, optionIndex) => optionMarkup(question, optionIndex, text)).join('')
    + '</div>'
    + '</article>';
}

function resultQuestionMarkup(questionResult, index) {
  const choices = questionResult.options;
  const readonly = choices.map((text, optionIndex) => {
    const correct = questionResult.answer.includes(optionIndex);
    const selected = questionResult.selected.includes(optionIndex);
    return '<li class="quiz-option is-readonly'
      + (correct ? ' is-correct-option' : '')
      + (selected ? ' is-selected-option' : '') + '">'
      + '<span class="quiz-option-label" aria-hidden="true">'
      + html(questionOptionLabel(questionResult, optionIndex)) + '</span>'
      + '<span class="quiz-option-text">' + html(text) + '</span>'
      + (correct ? '<span class="quiz-option-tag">正确答案</span>' : '')
      + (selected ? '<span class="quiz-option-tag">你的选择</span>' : '')
      + '</li>';
  }).join('');
  const answerText = questionResult.answer.map(position => choices[position]).filter(Boolean).join('、');
  const selectedText = questionResult.selected.length
    ? questionResult.selected.map(position => choices[position]).filter(Boolean).join('、')
    : '未作答';
  const letters = questionResult.type !== 'boolean' && questionResult.answer.length
    ? '（' + selectionLabel(questionResult.answer) + '）'
    : '';
  return '<article class="surface quiz-question quiz-result-question '
    + (questionResult.correct ? 'is-correct' : 'is-wrong') + '" data-result="'
    + html(questionResult.questionId) + '">'
    + '<div class="quiz-question-head">'
    + '<span class="quiz-index">第 ' + (index + 1) + ' 题</span>'
    + '<span class="quiz-type">' + html(questionTypeLabel(questionResult.type)) + '</span>'
    + '<span class="quiz-verdict">' + (questionResult.correct ? '正确' : '错误') + '</span>'
    + '</div>'
    + '<p class="quiz-prompt">' + html(questionResult.prompt) + '</p>'
    + '<ul class="quiz-options is-readonly">' + readonly + '</ul>'
    + '<p class="quiz-answer">正确答案：' + html(answerText + letters) + '</p>'
    + '<p class="quiz-selected">你的答案：' + html(selectedText) + '</p>'
    + '<p class="quiz-explanation">解析：' + html(questionResult.explanation) + '</p>'
    + '</article>';
}

function wrongToDeckMarkup(project, state, result) {
  const wrongCount = quizAttemptWrongCount(result);
  if (!wrongCount) {
    return '<p class="muted smaller">本次全部答对，没有需要转卡的错题。</p>';
  }
  const decks = decksOf(state, project.id);
  if (!decks.length) {
    return '<div class="quiz-wrong-empty">'
      + '<p class="muted smaller">本次答错 ' + wrongCount
      + ' 道题。项目内还没有牌组，先创建牌组任务点后再转卡。</p>'
      + link('前往目录创建牌组', 'project/' + encodeURIComponent(project.id) + '/outline', 'small soft', 'toc')
      + '</div>';
  }
  return '<div class="quiz-wrong-controls">'
    + '<label class="quiz-wrong-deck">目标牌组<select data-quiz-deck>'
    + options(decks.map(deck => [deck.id, deck.title]), decks[0].id)
    + '</select></label>'
    + '<button type="button" class="button soft has-icon" data-command="wrong-to-deck">'
    + icon('cards') + '<span class="action-label">错题加入牌组</span></button>'
    + '</div>'
    + '<p class="muted smaller">本次答错 ' + wrongCount
    + ' 道题，加入后会生成正面为题干、背面为正确答案与解析的卡片。</p>';
}

/**
 * 项目内作答页：`#project/<id>/quizzes/<quizId>`。
 * 作答阶段只渲染题干与选项，提交成功后显示总分、逐题对错、正确答案与解析。
 */
export function projectQuizView(content, project, state, rawQuizId, signal) {
  const back = link('返回测验', quizzesRoute(project), 'small', 'chevronLeft');
  const quiz = quizzesOf(state, project.id).find(item => item.id === rawQuizId) || null;
  if (!quiz) {
    content.innerHTML = '<div class="page study-page">'
      + heading('找不到测验', '该测验可能已被删除或链接无效。', '', back)
      + empty('测验不存在', '返回测验列表选择其他测验。', 'quiz',
        link('返回测验', quizzesRoute(project), 'primary', 'quiz'))
      + '</div>';
    return;
  }
  const questions = questionList(quiz);
  if (!questions.length) {
    content.innerHTML = '<div class="page study-page">'
      + heading(quiz.title || '测验', '这个测验还没有题目。', '', back)
      + empty('测验还没有题目', '先在「更多 → 测验」中添加单选题、多选题或判断题，再开始作答。',
        'quiz', link('返回测验', quizzesRoute(project), 'primary', 'quiz'))
      + '</div>';
    return;
  }

  const scope = createMotionScope(signal);
  let result = null;
  let resultSummary = null;
  let currentSubmission = null;
  let bestBefore = quizScoreSummary(quiz).best;
  let submitting = false;
  let addingWrong = false;

  content.innerHTML = '<div class="page study-page quiz-page">'
    + heading(quiz.title || '测验', '', '', back)
    + '<div class="quiz-stage" data-quiz-stage></div>'
    + '</div>';

  const headingDetailEl = content.querySelector('.page-heading p');
  const stageEl = content.querySelector('[data-quiz-stage]');

  function syncQuestionSelection(questionEl) {
    if (!questionEl) return;
    for (const optionEl of questionEl.querySelectorAll('.quiz-option')) {
      const input = optionEl.querySelector('input');
      optionEl.classList.toggle('is-selected', Boolean(input?.checked));
    }
  }

  function renderAnswering({ animate = false } = {}) {
    scope.cancel();
    const counts = quizQuestionCounts(quiz);
    const detail = questionTypeSummary(counts)
      + (counts.multiple ? ' · 多选题全部选对才得分' : '')
      + ' · 全部作答后提交';
    if (headingDetailEl) headingDetailEl.textContent = detail;
    stageEl.innerHTML = '<div class="quiz-board">'
      + questions.map((question, index) => answeringQuestionMarkup(question, index)).join('')
      + '</div>'
      + '<div class="quiz-submit"><button type="button" class="button primary has-icon" data-command="submit-quiz">'
      + icon('check') + '<span class="action-label">提交测验</span></button>'
      + '<span class="muted smaller">共 ' + counts.total + ' 道题，提交后显示分数、正确答案与解析。</span></div>';
    for (const input of stageEl.querySelectorAll('.quiz-question input')) {
      input.onchange = () => {
        const questionEl = input.closest('.quiz-question');
        questionEl?.classList.remove('is-missing');
        syncQuestionSelection(questionEl);
      };
    }
    const submit = stageEl.querySelector('[data-command="submit-quiz"]');
    if (submit) submit.onclick = () => submitQuiz();
    if (animate && !scope.reduced()) {
      const tokens = scope.tokens();
      scope.animate(
        stageEl,
        [
          { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: tokens.durEnter, easing: tokens.easeDecel },
      );
    }
  }

  function renderResult() {
    scope.cancel();
    const detail = '得分 ' + result.score + ' / ' + result.total + ' 分（' + result.percent + '%）';
    const summary = resultSummary || { count: 1, attemptCount: 1, best: null, latest: null };
    const summaryParts = ['第 ' + summary.attemptCount + ' 次作答'];
    if (summary.count > 1) {
      summaryParts.push('最高分 ' + formatQuizScore(summary.best));
      summaryParts.push('最近成绩 ' + formatQuizScore(summary.latest));
    }
    if (headingDetailEl) headingDetailEl.textContent = detail;
    stageEl.innerHTML = '<section class="surface padded quiz-score-card">'
      + '<p class="quiz-score">得分 <strong>' + result.score + ' / ' + result.total + ' 分</strong>'
      + '<span class="quiz-percent">' + result.percent + '%</span></p>'
      + '<p class="quiz-score-meta">' + html(summaryParts.join(' · ')) + '</p>'
      + progressBar(result.percent, '本次测验得分')
      + '<div class="quiz-wrong-block" aria-label="错题转卡">'
      + '<h2 class="quiz-wrong-title">错题转卡</h2>'
      + wrongToDeckMarkup(project, state, result)
      + '</div>'
      + '<div class="actions">'
      + '<button type="button" class="button soft has-icon" data-command="retake-quiz">'
      + icon('refresh') + '<span class="action-label">再测一次</span></button>'
      + link('返回测验', quizzesRoute(project), 'small', 'chevronLeft')
      + '</div></section>'
      + '<ol class="quiz-results">'
      + result.results.map((questionResult, index) => resultQuestionMarkup(questionResult, index)).join('')
      + '</ol>';

    if (!scope.reduced()) {
      const tokens = scope.tokens();
      const scoreCard = stageEl.querySelector('.quiz-score-card');
      const fillEl = scoreCard?.querySelector('.progress > span');
      const fillPlan = computeScoreFillPlan(result.percent, { reducedMotion: false });
      if (scoreCard) {
        scope.animate(
          scoreCard,
          [
            { opacity: 0, transform: 'translateY(' + tokens.offsetMd + 'px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: tokens.durSpatial, easing: tokens.easeDecel },
        );
      }
      if (fillPlan.animate && fillEl) {
        scope.animate(
          fillEl,
          [{ width: '0%' }, { width: fillPlan.targetPercent + '%' }],
          {
            duration: Math.max(360, Math.round(tokens.durSpatial * 1.35)),
            delay: 60,
            easing: tokens.easeDecel,
            fill: 'backwards',
          },
        );
      }
      const resultItems = [...stageEl.querySelectorAll('.quiz-result-question')];
      const delays = computeStaggerDelays(resultItems.length, {
        stepMs: 36,
        maxItems: 6,
        reducedMotion: false,
      });
      resultItems.forEach((item, index) => {
        scope.animate(
          item,
          [
            { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' },
            { opacity: 1, transform: 'none' },
          ],
          {
            duration: tokens.durEnter,
            delay: 50 + delays[index],
            easing: tokens.easeDecel,
            fill: 'backwards',
          },
        );
      });
    }

    const retake = stageEl.querySelector('[data-command="retake-quiz"]');
    if (retake) {
      retake.onclick = () => {
        result = null;
        resultSummary = null;
        currentSubmission = null;
        renderAnswering({ animate: true });
        stageEl.querySelector('.quiz-question')?.scrollIntoView({
          block: 'start',
          behavior: scope.reduced() ? 'auto' : 'smooth',
        });
      };
    }
    const wrongButton = stageEl.querySelector('[data-command="wrong-to-deck"]');
    if (wrongButton) wrongButton.onclick = () => addWrongToDeck();
  }

  async function addWrongToDeck() {
    if (addingWrong || !currentSubmission) return;
    const select = stageEl.querySelector('[data-quiz-deck]');
    const deckId = select?.value;
    if (!deckId) {
      notice('请选择目标牌组');
      return;
    }
    addingWrong = true;
    const button = stageEl.querySelector('[data-command="wrong-to-deck"]');
    if (button) button.disabled = true;
    try {
      const outcome = await executeProjectOperation(state, {
        type: 'quiz.wrongToDeck',
        quizId: quiz.id,
        deckId,
        submissionId: currentSubmission.id,
      });
      if (signal?.aborted) return;
      const title = outcome.deck?.title || '牌组';
      if (outcome.cards.length) {
        notice('已将 ' + outcome.cards.length + ' 道错题加入「' + title + '」');
      } else {
        notice(outcome.skipped ? '这些错题已经在「' + title + '」中' : '没有可加入的错题');
      }
    } catch (error) {
      if (signal?.aborted) return;
      report(error);
    } finally {
      addingWrong = false;
      if (button) button.disabled = false;
    }
  }

  async function submitQuiz() {
    if (submitting) return;
    const answers = {};
    const missing = [];
    for (const question of questions) {
      const checked = stageEl.querySelectorAll('input[name="q-' + question.id + '"]:checked');
      answers[question.id] = [...checked].map(input => Number(input.value));
      if (!answers[question.id].length) missing.push(question.id);
    }
    if (missing.length) {
      scope.cancel();
      const reduced = scope.reduced();
      const tokens = !reduced ? scope.tokens() : null;
      const amp = tokens ? Math.max(4, Math.round(tokens.offsetSm * 1.25)) : 0;
      const tail = tokens ? Math.max(2, Math.round(amp * 0.5)) : 0;
      for (const questionId of missing) {
        const questionEl = stageEl.querySelector('.quiz-question[data-question="' + questionId + '"]');
        questionEl?.classList.add('is-missing');
        if (!reduced && questionEl && tokens) {
          scope.animate(
            questionEl,
            [
              { transform: 'translateX(0)' },
              { transform: 'translateX(-' + amp + 'px)' },
              { transform: 'translateX(' + amp + 'px)' },
              { transform: 'translateX(-' + tail + 'px)' },
              { transform: 'translateX(' + tail + 'px)' },
              { transform: 'translateX(0)' },
            ],
            { duration: Math.max(280, tokens.durSpatial), easing: tokens.easeStandard },
          );
        }
      }
      stageEl.querySelector('.quiz-question.is-missing')?.scrollIntoView({
        block: 'center',
        behavior: reduced ? 'auto' : 'smooth',
      });
      notice('还有 ' + missing.length + ' 道题未作答');
      return;
    }
    submitting = true;
    const submit = stageEl.querySelector('[data-command="submit-quiz"]');
    if (submit) submit.disabled = true;
    const wasComplete = Boolean(quizTaskPoint(state, quiz)?.completedAt);
    const previousBest = bestBefore;
    try {
      const outcome = await executeProjectOperation(state, {
        type: 'quiz.submit', quizId: quiz.id, answers,
      });
      if (signal?.aborted) return;
      result = outcome.grade;
      resultSummary = quizScoreSummary(outcome.quiz);
      currentSubmission = outcome.submission;
      bestBefore = resultSummary.best;
      renderResult();
      const completion = outcome.taskPoint?.completedAt ? '测验任务点已完成' : '';
      notice('得分 ' + formatQuizScore(outcome.submission)
        + (result.percent === 100 ? '，全部答对' : '')
        + (previousBest && resultSummary.best?.id === outcome.submission.id ? '，刷新最高分' : '')
        + (!wasComplete && completion ? '，' + completion : ''));
    } catch (error) {
      if (signal?.aborted) return;
      report(error);
      if (submit) submit.disabled = false;
    } finally {
      submitting = false;
    }
  }

  renderAnswering();
}

// --- 题目编辑 -------------------------------------------------------------

function optionSlotsMarkup(type, question, preserved = []) {
  const inputType = type === 'multiple' ? 'checkbox' : 'radio';
  const values = preserved.length ? preserved : (question?.options || []);
  const selected = question?.answer || [];
  const rows = [];
  for (let index = 0; index < MAX_QUIZ_OPTIONS; index += 1) {
    const letter = optionLetter(index);
    rows.push('<div class="quiz-option-input-row">'
      + '<label class="quiz-answer-toggle">'
      + '<input type="' + inputType + '" name="answer" value="' + index
      + '" aria-label="把选项 ' + letter + ' 设为正确答案"'
      + (selected.includes(index) ? ' checked' : '') + '>'
      + '<span class="quiz-option-label" aria-hidden="true">' + letter + '</span>'
      + '</label>'
      + '<input class="quiz-option-input" type="text" name="option' + index + '" maxlength="'
      + MAX_QUIZ_OPTION_LENGTH + '" placeholder="选项 ' + letter + '" autocomplete="off" value="'
      + html(values[index] || '') + '">'
      + '</div>');
  }
  return '<fieldset class="quiz-answer-field"><legend>选项与正确答案</legend>'
    + '<div class="quiz-option-inputs">' + rows.join('') + '</div>'
    + '<p class="muted smaller">至少填写 ' + MIN_QUIZ_OPTIONS + ' 个选项；选中选项前的字母即设为正确答案。</p>'
    + '</fieldset>';
}

function booleanAnswerMarkup(question) {
  const selected = question?.type === 'boolean' ? question.answer : [];
  return '<fieldset class="quiz-answer-field"><legend>正确答案</legend>'
    + '<div class="quiz-option-inputs">'
    + BOOLEAN_OPTIONS.map((label, index) => '<label class="quiz-option quiz-option-toggle">'
      + '<input type="radio" name="answer" value="' + index
      + '" aria-label="把「' + label + '」设为正确答案"'
      + (selected.includes(index) ? ' checked' : '') + '>'
      + '<span class="quiz-option-label" aria-hidden="true">'
      + html(questionOptionLabel({ type: 'boolean' }, index)) + '</span>'
      + '<span class="quiz-option-text">' + label + '</span>'
      + '</label>').join('')
    + '</div></fieldset>';
}

function questionAnswerMarkup(type, question, preserved = []) {
  return type === 'boolean'
    ? booleanAnswerMarkup(question)
    : optionSlotsMarkup(type, question, preserved);
}

function questionFromForm(data) {
  const type = String(data.get('type') || 'single');
  const prompt = String(data.get('prompt') || '');
  const explanation = String(data.get('explanation') || '');
  const selected = data.getAll('answer')
    .map(value => Number(value))
    .filter(value => Number.isInteger(value));
  if (type === 'boolean') {
    return { type, prompt, answer: selected, explanation };
  }
  const slots = [];
  for (let index = 0; index < MAX_QUIZ_OPTIONS; index += 1) {
    const value = String(data.get('option' + index) || '').trim();
    if (value) slots.push({ index, value });
  }
  if (slots.length < MIN_QUIZ_OPTIONS) throw new Error('至少需要 ' + MIN_QUIZ_OPTIONS + ' 个选项');
  const positions = new Map(slots.map((slot, position) => [slot.index, position]));
  const answer = selected
    .map(position => positions.get(position))
    .filter(position => position !== undefined);
  if (answer.length < selected.length) throw new Error('请先填写所选正确答案的选项内容');
  return { type, prompt, options: slots.map(slot => slot.value), answer, explanation };
}

export function openQuestionModal(project, state, refresh, { quiz, question = null, index = 0 }) {
  const editing = Boolean(question);
  const type = editing && QUESTION_TYPES.includes(question.type) ? question.type : 'single';
  const title = editing ? '编辑第 ' + (index + 1) + ' 题' : '新增题目';
  modal(
    title,
    '<label>题型<select name="type">'
    + options(QUESTION_TYPES.map(item => [item, QUESTION_TYPE_LABELS[item]]), type)
    + '</select></label>'
    + '<label>题干<textarea name="prompt" rows="2" maxlength="' + MAX_QUESTION_PROMPT_LENGTH
    + '" required autocomplete="off" placeholder="例如：行列式的定义是什么？">'
    + html(question?.prompt || '') + '</textarea></label>'
    + '<div data-question-answer>' + questionAnswerMarkup(type, editing ? question : null) + '</div>'
    + '<label>解析<textarea name="explanation" rows="2" maxlength="' + MAX_QUIZ_EXPLANATION_LENGTH
    + '" required autocomplete="off" placeholder="提交后显示，说明为什么选这个答案">'
    + html(question?.explanation || '') + '</textarea></label>'
    + '<p class="muted smaller">单选题和判断题只有一个正确答案；多选题至少两个，全部选对才得分。</p>',
    editing ? '保存' : '新增',
    async data => {
      const payload = questionFromForm(data);
      if (editing) {
        await executeProjectOperation(state, {
          type: 'quiz.question.update', quizId: quiz.id, questionId: question.id, question: payload,
        });
        notice('已保存题目');
      } else {
        await executeProjectOperation(state, {
          type: 'quiz.question.create', quizId: quiz.id, question: payload,
        });
        notice('已添加题目');
      }
      refresh();
    },
  );

  const dialog = document.getElementById('dialog');
  const typeSelect = dialog.querySelector('[name="type"]');
  const answerBlock = dialog.querySelector('[data-question-answer]');
  if (typeSelect && answerBlock) {
    typeSelect.onchange = () => {
      // 切换题型时保留已填写的选项，避免用户重新输入。
      const preserved = [];
      for (let index = 0; index < MAX_QUIZ_OPTIONS; index += 1) {
        preserved.push(dialog.querySelector('[name="option' + index + '"]')?.value || '');
      }
      answerBlock.innerHTML = questionAnswerMarkup(typeSelect.value, null, preserved);
    };
  }
}

function openDeleteQuestionModal(quiz, question, index, state, refresh) {
  modal(
    '删除第 ' + (index + 1) + ' 题',
    '<p>确定删除<strong>第 ' + (index + 1) + ' 题</strong>吗？</p>'
    + '<p class="muted">题干「' + html(shortText(question.prompt, 40))
    + '」、答案与解析会一起删除，且无法恢复。</p>',
    '删除',
    async () => {
      await executeProjectOperation(state, {
        type: 'quiz.question.delete', quizId: quiz.id, questionId: question.id,
      });
      notice('已删除题目');
      refresh();
    },
    { danger: true },
  );
}

/** 历史作答的错题转卡：用户选择目标牌组后，把这次作答的错题写成卡片。 */
function openWrongToDeckModal(project, state, quiz, attempt, refresh) {
  const decks = decksOf(state, project.id);
  if (!decks.length) {
    notice('项目内还没有牌组，请先在目录中创建牌组任务点');
    return;
  }
  const wrong = quizAttemptWrongCount(attempt);
  modal(
    '错题加入牌组',
    '<p>这次作答有 <strong>' + wrong + '</strong> 道错题，将生成正面为题干、'
    + '背面为正确答案与解析的卡片。</p>'
    + '<label>目标牌组<select name="deck">'
    + options(decks.map(deck => [deck.id, deck.title]), decks[0].id)
    + '</select></label>'
    + '<p class="muted smaller">重复加入同一批错题时会跳过已有卡片。</p>',
    '加入牌组',
    async data => {
      const outcome = await executeProjectOperation(state, {
        type: 'quiz.wrongToDeck',
        quizId: quiz.id,
        deckId: String(data.get('deck') || ''),
        submissionId: attempt.id,
      });
      notice(outcome.cards.length
        ? '已将 ' + outcome.cards.length + ' 道错题加入「' + outcome.deck.title + '」'
        : '这些错题已经在「' + outcome.deck.title + '」中');
      refresh();
    },
  );
}

export function bindProjectQuizzes(root, project, state, refresh) {
  if (!root) return;
  const quizzes = quizzesOf(state, project.id);
  const findQuizById = quizId => quizzes.find(item => item.id === quizId) || null;
  for (const button of root.querySelectorAll('[data-add-question]')) {
    const quiz = findQuizById(button.dataset.addQuestion);
    if (quiz) button.onclick = () => openQuestionModal(project, state, refresh, { quiz });
  }
  for (const button of root.querySelectorAll('[data-edit-question]')) {
    button.onclick = () => {
      const quiz = findQuizById(button.dataset.quiz);
      const index = quiz ? questionList(quiz).findIndex(item => item.id === button.dataset.editQuestion) : -1;
      if (quiz && index >= 0) {
        openQuestionModal(project, state, refresh, { quiz, question: questionList(quiz)[index], index });
      }
    };
  }
  for (const button of root.querySelectorAll('[data-delete-question]')) {
    button.onclick = () => {
      const quiz = findQuizById(button.dataset.quiz);
      const index = quiz ? questionList(quiz).findIndex(item => item.id === button.dataset.deleteQuestion) : -1;
      if (quiz && index >= 0) {
        openDeleteQuestionModal(quiz, questionList(quiz)[index], index, state, refresh);
      }
    };
  }
  for (const button of root.querySelectorAll('[data-wrong-to-deck]')) {
    button.onclick = () => {
      const quiz = findQuizById(button.dataset.quiz);
      const attempt = quiz
        ? quizScoreSummary(quiz).attempts.find(item => item.id === button.dataset.wrongToDeck)
        : null;
      if (quiz && attempt) openWrongToDeckModal(project, state, quiz, attempt, refresh);
    };
  }
}
