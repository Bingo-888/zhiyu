import {
  action, empty, heading, html, icon, link, progressBar,
} from './ui.js';
import {
  PROJECT_MORE_SECTIONS, PROJECT_TABS, projectSummary,
} from './project-ops.js';
import { openDeleteProjectModal, openRenameProjectModal } from './projects-view.js';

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
    description: '参加测验、查看历史成绩与错题回顾。',
    count: summary => summary.quizCount + ' 次测验',
  },
];

function normalizeTab(rawTab) {
  if (PROJECT_TABS.includes(rawTab) || PROJECT_MORE_SECTIONS.includes(rawTab)) {
    return rawTab;
  }
  return 'home';
}

function renderHomeTab(project, summary, encodedId) {
  const taskStatus = summary.totalTasks
    ? '已完成 ' + summary.completedTasks + ' / ' + summary.totalTasks + ' 个任务点'
    : '暂无任务点';
  return '<section class="surface padded project-summary-card">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('folder') + '</span>'
    + '<div><h2>项目进度</h2><p>' + html(taskStatus) + ' · 最近活动：' + html(summary.lastActivityLabel) + '</p></div>'
    + '</div><strong class="project-percent">' + summary.percent + '%</strong></div>'
    + progressBar(summary.percent, project.title + ' 总体进度')
    + '</section>'
    + '<section class="section">'
    + empty(
      '还没有学习任务',
      '前往「目录」组织章节和任务点，或从「更多」进入资料、卡片与测验。',
      'toc',
      '<div class="actions">'
        + link('前往目录', 'project/' + encodedId + '/outline', 'primary', 'arrow')
        + link('进入更多', 'project/' + encodedId + '/more', '', 'arrow')
        + '</div>',
    )
    + '</section>';
}

function renderOutlineTab() {
  return '<section class="section">'
    + empty(
      '学习目录为空',
      '最多支持三级章节与任务点结构。后续可在此手动建立目录，或由 AI 学习助手协助生成。',
      'toc',
    )
    + '</section>';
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

function renderMoreSubSection(section, encodedId) {
  const subNav = '<div class="sub-nav">'
    + '<a class="button ghost small" href="#project/' + encodedId + '/more">'
    + icon('chevronLeft') + '<span>更多</span></a>'
    + '<nav class="segmented" aria-label="更多功能">'
    + MORE_ENTRIES.map(entry => '<a class="button small" href="#project/' + encodedId + '/' + entry.id + '" '
      + (section === entry.id ? 'aria-current="page" aria-pressed="true"' : 'aria-pressed="false"')
      + '>' + html(entry.title) + '</a>').join('')
    + '</nav></div>';

  let body = '';
  if (section === 'sources') {
    body = empty(
      '项目内还没有资料',
      '导入本地视频、PDF 或电子书后，将作为当前项目的独立拷贝保存在本地。',
      'library',
    );
  } else if (section === 'cards') {
    body = empty(
      '项目内还没有抽认卡',
      '建立牌组或导入 Anki 卡片后，可在此管理并按间隔重复调度复习。',
      'cards',
    );
  } else {
    body = empty(
      '项目内还没有测验',
      '创建测验或由 AI 生成题目后，可在此答题、查看成绩与回顾错题。',
      'quiz',
    );
  }
  return subNav + '<section class="section">' + body + '</section>';
}

export function projectView(content, state, projectId, rawTab, refresh) {
  const project = state.projects.find(item => item.id === projectId);
  if (!project) {
    content.innerHTML = '<div class="page">'
      + empty(
        '找不到项目',
        '该项目可能已被删除或链接无效。',
        'folder',
        link('返回项目列表', 'projects', 'primary', 'arrow'),
      )
      + '</div>';
    return;
  }

  const tab = normalizeTab(rawTab);
  const topTab = PROJECT_MORE_SECTIONS.includes(tab) ? 'more' : tab;
  const encodedId = encodeURIComponent(project.id);
  const summary = projectSummary(project, state);
  const subtitle = '进度 ' + summary.percent + '% · ' + summary.sourceCount + ' 份资料 · 最近活动：' + summary.lastActivityLabel;

  let body = '';
  if (tab === 'home') body = renderHomeTab(project, summary, encodedId);
  else if (tab === 'outline') body = renderOutlineTab();
  else if (tab === 'more') body = renderMoreTab(summary, encodedId);
  else body = renderMoreSubSection(tab, encodedId);

  content.innerHTML = '<div class="page project-page">'
    + '<div class="project-topbar">'
    + '<a class="button ghost small" href="#projects">' + icon('chevronLeft') + '<span>所有项目</span></a>'
    + '</div>'
    + heading(
      project.title,
      subtitle,
      action('重命名', 'rename-project', '', 'edit')
        + action('删除项目', 'delete-project', 'danger', 'trash'),
    )
    + '<nav class="project-tabs segmented" aria-label="项目页签">'
    + '<a class="button" href="#project/' + encodedId + '/home" '
    + (topTab === 'home' ? 'aria-current="page" aria-pressed="true"' : 'aria-pressed="false"') + '>首页</a>'
    + '<a class="button" href="#project/' + encodedId + '/outline" '
    + (topTab === 'outline' ? 'aria-current="page" aria-pressed="true"' : 'aria-pressed="false"') + '>目录</a>'
    + '<a class="button" href="#project/' + encodedId + '/more" '
    + (topTab === 'more' ? 'aria-current="page" aria-pressed="true"' : 'aria-pressed="false"') + '>更多</a>'
    + '</nav>'
    + body
    + '</div>';

  const renameButton = content.querySelector('[data-command="rename-project"]');
  if (renameButton) {
    renameButton.onclick = () => openRenameProjectModal(project, state, () => refresh());
  }
  const deleteButton = content.querySelector('[data-command="delete-project"]');
  if (deleteButton) {
    deleteButton.onclick = () => openDeleteProjectModal(project, state, () => {
      location.hash = 'projects';
    });
  }
}
