import {
  action, empty, heading, html, icon, link, progressBar,
} from './ui.js';
import { captureSegmentedActiveBox, syncSegmentedIndicator } from './motion.js';
import { isReducedMotion } from './appearance.js';
import { formatActivityTime, formatTaskProgress, projectSummary } from './project-summary.js';
import { nextIncompleteTask, recentActivity } from './project-progress.js';
import { formatMaterialGoal } from './outline.js';
import { dueCards } from './cards.js';
import { cardsOfProject, deckCards, deckOfTaskPoint } from './decks.js';
import { openDeleteProjectModal, openProjectSettingsModal, openRenameProjectModal } from './projects-view.js';
import { bindProjectSources, projectSourcesSection } from './project-sources.js';
import { bindProjectOutline, projectOutlineSection } from './project-outline.js';
import { bindProjectCards, projectCardsSection } from './project-cards.js';
import { projectReviewView, reviewRoute } from './project-review.js';
import { bindProjectQuizzes, projectQuizView, projectQuizzesSection, quizRoute } from './project-quizzes.js';
import { formatQuizScore, quizLatestSubmission, quizOfTaskPoint, quizQuestionCounts } from './quizzes.js';
import {
  assistantOpen, cleanupAssistantPanel, closeAssistant, syncAssistantPanel, toggleAssistant,
} from './project-assistant.js';

const PROJECT_TABS = [
  ['home', '首页'],
  ['outline', '目录'],
  ['more', '更多'],
];

const MORE_ENTRIES = [
  {
    id: 'sources',
    title: '资料',
    glyph: 'library',
    description: '导入并阅读项目内的视频、PDF 与电子书。',
    count: summary => summary.sourceCount + ' 份资料',
  },
  {
    id: 'cards',
    title: '卡片',
    glyph: 'cards',
    description: '管理项目牌组、复习到期抽认卡与 Anki 交换。',
    count: summary => summary.cardCount + ' 张卡片',
  },
  {
    id: 'quizzes',
    title: '测验',
    glyph: 'quiz',
    description: '参加测验，提交后查看分数、正确答案与解析。',
    count: summary => summary.quizCount + ' 个测验',
  },
];

const MORE_SECTION_IDS = MORE_ENTRIES.map(entry => entry.id);

function normalizeTab(rawTab) {
  if (PROJECT_TABS.some(([key]) => key === rawTab) || MORE_SECTION_IDS.includes(rawTab)) {
    return rawTab;
  }
  return 'home';
}

function segmentedNav(label, items, activeKey, encodedId, className = '', attrs = '') {
  return '<nav class="' + (className ? className + ' ' : '') + 'segmented"'
    + (attrs ? ' ' + attrs : '') + ' aria-label="' + html(label) + '">'
    + items.map(([key, text, itemClass = '']) => '<a class="button' + (itemClass ? ' ' + itemClass : '')
      + '" href="#project/' + encodedId + '/' + key + '"'
      + ' data-tab-key="' + html(key) + '"'
      + (activeKey === key ? ' aria-current="page"' : '')
      + '>' + html(text) + '</a>').join('')
    + '</nav>';
}

function renderHomeTab(project, state, summary, encodedId) {
  const projectId = project.id;
  const sources = new Map((Array.isArray(state.sources) ? state.sources : [])
    .filter(source => source?.projectId === projectId)
    .map(source => [source.id, source]));
  const next = nextIncompleteTask(state, projectId);
  const due = dueCards(cardsOfProject(state, projectId)).length;
  const taskStatus = formatTaskProgress(summary);
  const metaParts = [summary.chapterCount + ' 个章节', summary.sourceCount + ' 份资料'];
  if (summary.cardCount) metaParts.push(summary.cardCount + ' 张卡片（到期 ' + due + ' 张）');
  const progressSection = '<section class="surface padded project-summary-card">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('folder') + '</span>'
    + '<div><h2>项目进度</h2><p>' + html(taskStatus) + ' · 最近活动：' + html(summary.lastActivityLabel) + '</p></div>'
    + '</div><strong class="project-percent">' + summary.percent + '%</strong></div>'
    + progressBar(summary.percent, project.title + ' 总体进度', 'project')
    + '<p class="project-summary-meta">' + html(metaParts.join(' · ')) + '</p>'
    + '</section>';

  const activitySection = renderActivity(state, projectId);
  if (summary.totalTasks === 0) {
    return progressSection + '<section class="section">'
      + empty(
        '还没有任务点',
        '前往「目录」组织章节和任务点，或从「更多」进入资料、卡片与测验。',
        'toc',
        '<div class="actions">'
          + link('前往目录', 'project/' + encodedId + '/outline', 'soft', 'arrow')
          + link('进入更多', 'project/' + encodedId + '/more', '', 'arrow')
          + '</div>',
      )
      + '</section>' + activitySection;
  }

  const nextSection = next
    ? renderNextTask(state, sources, next, encodedId)
    : '<section class="surface padded project-next is-complete">'
      + '<div class="section-title"><div class="section-heading">'
      + '<span class="tile sm">' + icon('check') + '</span>'
      + '<div><h2>全部任务已完成</h2><p>可以回顾目录，或继续复习到期卡片。</p></div>'
      + '</div>' + link('查看目录', 'project/' + encodedId + '/outline', 'ghost small', 'toc') + '</div>'
      + '<div class="actions">'
      + (due ? link('开始复习', reviewRoute(projectId), 'soft', 'clock') : '')
      + link('进入更多', 'project/' + encodedId + '/more', 'soft', 'arrow')
      + '</div></section>';

  return progressSection + nextSection + activitySection;
}

function renderNextTask(state, sources, next, encodedId) {
  const taskPoint = next.taskPoint;
  const isDeck = taskPoint?.type === 'deck';
  const isQuiz = taskPoint?.type === 'quiz';
  const deck = isDeck ? deckOfTaskPoint(state.decks, taskPoint) : null;
  const deckCardsOfTask = deck ? deckCards(state.cards, deck.id) : [];
  const deckDue = deck ? dueCards(deckCardsOfTask).length : 0;
  const quiz = isQuiz ? quizOfTaskPoint(state.quizzes, taskPoint) : null;
  const quizCounts = quiz ? quizQuestionCounts(quiz) : null;
  const quizLatest = quiz ? quizLatestSubmission(quiz) : null;
  const source = sources.get(taskPoint?.material?.sourceId) || null;
  const goal = isDeck
    ? '牌组 · 共 ' + deckCardsOfTask.length + ' 张卡片'
      + (deckDue ? ' · 待复习 ' + deckDue + ' 张' : ' · 暂无到期卡片')
    : isQuiz
      ? '测验 · 共 ' + (quizCounts?.total || 0) + ' 道题'
        + (quizLatest ? ' · 最近成绩 ' + formatQuizScore(quizLatest) : ' · 尚未作答')
      : formatMaterialGoal(source, taskPoint.material);
  const detail = isDeck
    ? (deck?.title || '牌组')
    : isQuiz ? (quiz?.title || '测验') : (source?.title || '资料已移除');
  const quizReady = quiz && quizCounts?.total;
  const resume = isDeck
    ? (deckDue
      ? link('前往复习', reviewRoute(taskPoint.projectId, deck.id), 'soft', 'clock')
      : link('前往卡片', 'project/' + encodedId + '/cards', 'soft', 'cards'))
    : isQuiz
      ? (quizReady
        ? link('开始测验', quizRoute(taskPoint.projectId, quiz.id), 'soft', 'quiz')
        : link('添加题目', 'project/' + encodedId + '/quizzes', 'soft', 'quiz'))
      : source
        ? '<a class="button soft has-icon" href="#resource/' + encodeURIComponent(source.id) + '"'
          + ' data-reader-return="#project/' + encodedId + '">'
          + icon('arrow') + '<span class="action-label">继续学习</span></a>'
        : link('查看目录', 'project/' + encodedId + '/outline', 'soft', 'toc');
  return '<section class="surface padded project-next">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('check') + '</span>'
    + '<div><h2>下一个任务</h2><p>' + html(next.path.join(' › ')) + '</p></div>'
    + '</div>' + link('查看目录', 'project/' + encodedId + '/outline', 'ghost small', 'toc') + '</div>'
    + '<div class="next-task">'
    + '<strong class="next-task-title">' + html(taskPoint.title) + '</strong>'
    + '<p class="muted">' + html(detail + ' · ' + goal) + '</p>'
    + '</div>'
    + '<div class="actions">' + resume + '</div>'
    + '</section>';
}

const ACTIVITY_GLYPHS = {
  task: 'check',
  source: 'library',
  chapter: 'toc',
  project: 'folder',
};

function renderActivity(state, projectId) {
  const items = recentActivity(state, projectId, 4);
  if (!items.length) return '';
  return '<section class="section project-activity">'
    + '<div class="section-title"><h2>最近活动</h2><span class="eyebrow">按时间倒序</span></div>'
    + '<ul class="activity-list surface">'
    + items.map(item => '<li class="activity-item">'
      + '<span class="activity-icon">' + icon(ACTIVITY_GLYPHS[item.kind] || 'clock') + '</span>'
      + '<span class="activity-main"><strong>' + html(item.label) + '</strong>'
      + '<small>' + html(formatActivityTime(item.at)) + '</small></span>'
      + '</li>').join('')
    + '</ul></section>';
}

function renderMoreTab(summary, encodedId) {
  return '<div class="more-grid">'
    + MORE_ENTRIES.map(entry => '<a class="surface interactive more-card" href="#project/' + encodedId + '/' + entry.id + '">'
      + '<div class="more-card-head">'
      + '<span class="tile">' + icon(entry.glyph) + '</span>'
      + '<span class="more-card-count">' + html(entry.count(summary)) + '</span>'
      + '</div>'
      + '<h2>' + html(entry.title) + '</h2>'
      + '<p>' + html(entry.description) + '</p>'
      + '<span class="more-card-link">进入' + html(entry.title) + icon('chevronRight') + '</span>'
      + '</a>').join('')
    + '</div>';
}

function renderMoreSubSection(section, project, state, encodedId) {
  const subNav = '<div class="sub-nav">'
    + '<a class="button ghost small" href="#project/' + encodedId + '/more">'
    + icon('chevronLeft') + '<span>更多</span></a>'
    + segmentedNav(
      '更多功能',
      MORE_ENTRIES.map(entry => [entry.id, entry.title, 'small']),
      section,
      encodedId,
      '',
      'data-project-subtabs',
    )
    + '</div>';

  let body = '';
  if (section === 'sources') {
    body = projectSourcesSection(project, state);
  } else if (section === 'cards') {
    body = projectCardsSection(project, state);
  } else {
    body = projectQuizzesSection(project, state);
  }
  return subNav + body;
}

function primaryActionSpec(project, tab, due) {
  if (tab === 'sources') {
    return {
      key: 'sources:' + project.id,
      markup: action('上传资料', 'import', 'primary', 'upload',
        'data-project="' + html(project.id) + '" data-project-primary'),
    };
  }
  if (tab === 'outline') {
    return {
      key: 'outline',
      markup: action('新建章节', 'create-chapter', 'primary', 'plus', 'data-project-primary'),
    };
  }
  if (tab === 'cards') {
    if (due) {
      return {
        key: 'cards-review:' + project.id,
        markup: link('开始复习', reviewRoute(project.id), 'primary', 'clock', 'data-project-primary'),
      };
    }
    return {
      key: 'cards-add',
      markup: action('新增卡片', 'create-card', 'primary', 'plus', 'data-project-primary'),
    };
  }
  return { key: '', markup: '' };
}

function syncAssistantToggle(root, open) {
  const assistantButton = root?.querySelector('[data-command="toggle-assistant"]');
  if (!assistantButton) return;
  assistantButton.classList.toggle('soft', open);
  assistantButton.setAttribute('aria-pressed', String(open));
}

function projectSubtitle(summary) {
  return '进度 ' + summary.percent + '% · ' + summary.sourceCount + ' 份资料 · 最近活动：' + summary.lastActivityLabel;
}

function syncProjectSubtitle(shell, subtitle) {
  const subtitleEl = shell.querySelector('.page-heading p');
  if (subtitleEl && subtitleEl.textContent !== subtitle) {
    subtitleEl.textContent = subtitle;
  }
}

function syncProjectHeader(shell, project, subtitle, primary, open) {
  const titleEl = shell.querySelector('.page-heading h1');
  if (titleEl && titleEl.textContent !== project.title) {
    titleEl.textContent = project.title;
  }
  syncProjectSubtitle(shell, subtitle);
  const actionsEl = shell.querySelector('.page-heading .actions');
  if (actionsEl) {
    const prevKey = actionsEl.dataset.primaryKey || '';
    if (prevKey !== primary.key) {
      actionsEl.querySelector('[data-project-primary]')?.remove();
      if (primary.markup) actionsEl.insertAdjacentHTML('afterbegin', primary.markup);
      actionsEl.dataset.primaryKey = primary.key;
    }
    syncAssistantToggle(actionsEl, open);
  }
}

function replaceProjectSubview(subview, body, animateProgress) {
  const selector = '[data-progress-key]';
  const previous = new Map();
  if (animateProgress) {
    for (const bar of subview.querySelectorAll(selector)) {
      if (bar.closest('[inert]')) continue;
      const width = bar.getBoundingClientRect().width;
      if (width) previous.set(bar.dataset.progressKey, 100 * bar.firstElementChild.getBoundingClientRect().width / width);
    }
  }

  subview.innerHTML = body;
  if (!previous.size) return;

  const updates = [];
  for (const bar of subview.querySelectorAll(selector)) {
    const start = previous.get(bar.dataset.progressKey);
    const fill = bar.firstElementChild;
    if (start === undefined || Math.abs(start - Number(bar.getAttribute('aria-valuenow'))) < 0.1) continue;
    updates.push([fill, fill.style.width]);
    fill.style.width = start + '%';
  }
  if (!updates.length) return;
  // 提交初始宽度，交给进度条已有的 CSS 过渡更新至新值。
  void subview.offsetWidth;
  for (const [fill, width] of updates) fill.style.width = width;
}

export function projectView(content, state, projectId, rawTab, refresh, detailId = '', signal) {
  const project = state.projects.find(item => item.id === projectId);
  if (!project) {
    cleanupAssistantPanel();
    content.innerHTML = '<div class="page">'
      + empty(
        '找不到项目',
        '该项目可能已被删除或链接无效。',
        'folder',
        link('返回项目列表', 'projects', 'primary', 'arrow'),
      )
      + '</div>';
    return { reused: false, tabChanged: false, detailElement: null };
  }

  // 复习页和作答页是项目内的专注页面，不显示页签、项目级操作与 AI 面板，只保留返回入口。
  if (rawTab === 'review') {
    cleanupAssistantPanel();
    projectReviewView(content, project, state, detailId, signal);
    return { reused: false, tabChanged: false, detailElement: null };
  }
  if (rawTab === 'quizzes' && detailId) {
    cleanupAssistantPanel();
    projectQuizView(content, project, state, detailId, signal);
    return { reused: false, tabChanged: false, detailElement: null };
  }

  const tab = normalizeTab(rawTab);
  const topTab = MORE_SECTION_IDS.includes(tab) ? 'more' : tab;
  const encodedId = encodeURIComponent(project.id);
  const summary = projectSummary(project, state);
  const subtitle = projectSubtitle(summary);
  const open = assistantOpen(project.id);
  const due = dueCards(cardsOfProject(state, project.id)).length;
  const primary = primaryActionSpec(project, tab, due);

  let body = '';
  if (tab === 'home') body = renderHomeTab(project, state, summary, encodedId);
  else if (tab === 'outline') body = projectOutlineSection(project, state);
  else if (tab === 'more') body = renderMoreTab(summary, encodedId);
  else body = renderMoreSubSection(tab, project, state, encodedId);

  const existingShell = content.querySelector('.project-page[data-project-shell]');
  const existingSubview = existingShell?.querySelector('[data-project-subview]');
  const canReuse = Boolean(
    existingShell
    && existingSubview
    && existingShell.dataset.projectShell === project.id,
  );

  let reused = false;
  let tabChanged = false;
  let subview = existingSubview;
  let prevSubNavBox = null;

  if (canReuse) {
    reused = true;
    tabChanged = existingSubview.dataset.projectTab !== tab;
    if (MORE_SECTION_IDS.includes(tab)) {
      prevSubNavBox = captureSegmentedActiveBox(existingSubview.querySelector('[data-project-subtabs]'));
    }
    syncProjectHeader(existingShell, project, subtitle, primary, open);
    const tabsEl = existingShell.querySelector('[data-project-tabs]');
    if (tabsEl) {
      for (const tabLink of tabsEl.querySelectorAll('[data-tab-key]')) {
        if (tabLink.dataset.tabKey === topTab) tabLink.setAttribute('aria-current', 'page');
        else tabLink.removeAttribute('aria-current');
      }
      syncSegmentedIndicator(tabsEl, { animate: true });
    }
    existingSubview.dataset.projectTab = tab;
    replaceProjectSubview(existingSubview, body, !tabChanged && !isReducedMotion());
  } else {
    cleanupAssistantPanel();
    const backLink = '<div class="project-back"><a class="button ghost small" href="#projects">'
      + icon('chevronLeft') + '<span>所有项目</span></a></div>';
    const headerActions = primary.markup
      + action('AI 助手', 'toggle-assistant', open ? 'soft' : '', 'ai',
        'aria-pressed="' + open + '" aria-controls="project-assistant"')
      + action('项目设置', 'project-settings', '', 'settings')
      + action('重命名', 'rename-project', '', 'edit')
      + action('删除项目', 'delete-project', 'danger', 'trash');

    content.innerHTML = '<div class="page project-page" data-project-shell="' + html(project.id) + '">'
      + heading(
        project.title,
        subtitle,
        headerActions,
        backLink,
      )
      + segmentedNav('项目页签', PROJECT_TABS, topTab, encodedId, 'project-tabs', 'data-project-tabs')
      + '<div class="project-subview" data-project-subview data-project-tab="' + html(tab) + '">'
      + body
      + '</div>'
      + '</div>';
    const actionsEl = content.querySelector('.project-page .page-heading .actions');
    if (actionsEl) actionsEl.dataset.primaryKey = primary.key;
    subview = content.querySelector('[data-project-subview]');
    syncSegmentedIndicator(content.querySelector('[data-project-tabs]'), { animate: false });
  }

  const subTabsEl = subview?.querySelector('[data-project-subtabs]');
  if (subTabsEl) {
    syncSegmentedIndicator(subTabsEl, {
      animate: Boolean(prevSubNavBox),
      previousBox: prevSubNavBox,
    });
  }

  const syncAssistantOnly = () => {
    syncAssistantToggle(content, assistantOpen(project.id));
    syncAssistantPanel(content, project, state, refresh, { onClose: syncAssistantOnly });
  };

  const assistantButton = content.querySelector('[data-command="toggle-assistant"]');
  if (assistantButton) {
    assistantButton.onclick = () => {
      toggleAssistant(project.id);
      syncAssistantOnly();
    };
  }
  const renameButton = content.querySelector('[data-command="rename-project"]');
  if (renameButton) {
    renameButton.onclick = () => openRenameProjectModal(project, state, () => refresh());
  }
  const settingsButton = content.querySelector('[data-command="project-settings"]');
  if (settingsButton) {
    settingsButton.onclick = () => openProjectSettingsModal(project, state, () => refresh());
  }
  const deleteButton = content.querySelector('[data-command="delete-project"]');
  if (deleteButton) {
    deleteButton.onclick = () => openDeleteProjectModal(project, state, () => {
      closeAssistant(project.id);
      cleanupAssistantPanel();
      location.hash = 'projects';
    });
  }
  if (tab === 'sources') bindProjectSources(content, project, state, () => refresh());
  if (tab === 'outline') bindProjectOutline(content, project, state, () => refresh(), {
    signal,
    onMove(shell) {
      if (shell.querySelector('[data-project-tab="home"]')) refresh();
      else syncProjectSubtitle(shell, projectSubtitle(projectSummary(project, state)));
    },
  });
  if (tab === 'cards') bindProjectCards(content, project, state, () => refresh());
  if (tab === 'quizzes') bindProjectQuizzes(content, project, state, () => refresh());

  syncAssistantPanel(content, project, state, refresh, { onClose: syncAssistantOnly });

  return {
    reused,
    tabChanged,
    detailElement: reused && tabChanged ? subview : null,
  };
}
