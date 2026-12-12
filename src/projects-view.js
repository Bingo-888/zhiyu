import {
  action, empty, heading, html, iconButton, modal, notice, progressBar,
} from './ui.js';
import {
  MAX_PROJECT_TITLE_LENGTH,
  PERMISSION_MODES,
  PERMISSION_MODE_HINTS,
  PERMISSION_MODE_LABELS,
  normalizePermissionMode,
} from './project-ops.js';
import { formatTaskProgress, projectSummary, sortProjects } from './project-summary.js';
import { dueCards } from './cards.js';
import { cardsOfProject } from './decks.js';
import { quizScoreSummary } from './quizzes.js';
import { executeProjectOperation } from './project-store.js';

export function openCreateProjectModal(state, onCreated) {
  modal(
    '新建项目',
    '<label>项目名称<input required name="title" maxlength="' + MAX_PROJECT_TITLE_LENGTH
      + '" placeholder="例如：线性代数、英语精读"></label>'
      + '<p class="muted smaller">项目用于隔离管理学习资料、目录任务点、抽认卡与测验。</p>',
    '创建',
    async values => {
      const outcome = await executeProjectOperation(state, {
        type: 'project.create',
        title: String(values.get('title') ?? ''),
      });
      notice('已创建项目');
      onCreated?.(outcome.project);
    },
  );
}

export function openRenameProjectModal(project, state, onRenamed) {
  if (!project) return;
  modal(
    '重命名项目',
    '<label>项目名称<input required name="title" maxlength="' + MAX_PROJECT_TITLE_LENGTH
      + '" value="' + html(project.title) + '"></label>',
    '保存',
    async values => {
      const outcome = await executeProjectOperation(state, {
        type: 'project.rename',
        projectId: project.id,
        title: String(values.get('title') ?? ''),
      });
      notice('已重命名项目');
      onRenamed?.(outcome.project);
    },
  );
}

function projectDeletionSummary(project, state) {
  const ofProject = name => (Array.isArray(state?.[name]) ? state[name] : [])
    .filter(item => item?.projectId === project.id);
  const quizzes = ofProject('quizzes');
  return {
    sources: ofProject('sources').length,
    chapters: ofProject('chapters').length,
    taskPoints: ofProject('taskPoints').length,
    decks: ofProject('decks').length,
    cards: ofProject('cards').length,
    quizzes: quizzes.length,
    questions: quizzes.reduce((sum, quiz) =>
      sum + (Array.isArray(quiz?.questions) ? quiz.questions.length : 0), 0),
    attempts: quizzes.reduce((sum, quiz) => sum + quizScoreSummary(quiz).attemptCount, 0),
    conversations: ofProject('conversations').length,
    messages: ofProject('messages').length,
  };
}

export function openDeleteProjectModal(project, state, onDeleted) {
  if (!project) return;
  const counts = projectDeletionSummary(project, state);
  const summary = [
    counts.sources ? '资料 ' + counts.sources + ' 份（含文件、封面与标注）' : '',
    counts.chapters || counts.taskPoints
      ? '章节 ' + counts.chapters + ' 个 · 任务点 ' + counts.taskPoints + ' 个'
      : '',
    counts.decks || counts.cards
      ? '牌组 ' + counts.decks + ' 个 · 卡片 ' + counts.cards + ' 张（含复习记录）'
      : '',
    counts.quizzes || counts.questions || counts.attempts
      ? '测验 ' + counts.quizzes + ' 个 · 题目 ' + counts.questions + ' 道 · 作答 ' + counts.attempts + ' 次'
      : '',
    counts.conversations || counts.messages
      ? '对话 ' + counts.conversations + ' 条 · 消息 ' + counts.messages + ' 条'
      : '',
  ].filter(Boolean);
  modal(
    '删除项目',
    '<p>确定删除项目 <strong>' + html(project.title) + '</strong> 吗？'
      + '该项目下的全部数据会一起从本机删除，且无法恢复。</p>'
      + (summary.length ? '<ul class="delete-summary">'
        + summary.map(line => '<li>' + html(line) + '</li>').join('') + '</ul>' : '')
      + '<label class="check"><input type="checkbox" name="acknowledge">'
      + ' 我已知晓，删除后无法恢复</label>',
    '确认删除',
    async values => {
      if (!values.has('acknowledge')) throw new Error('请先勾选「我已知晓，删除后无法恢复」');
      await executeProjectOperation(state, {
        type: 'project.delete',
        projectId: project.id,
      });
      notice('已删除项目');
      onDeleted?.(project.id);
    },
    { danger: true },
  );
  // 二次确认：勾选“已知晓”之前不允许提交删除。
  const dialog = document.getElementById('dialog');
  const acknowledge = dialog.querySelector('[name="acknowledge"]');
  const submit = dialog.querySelector('[type="submit"]');
  if (acknowledge && submit) {
    submit.disabled = true;
    acknowledge.onchange = () => { submit.disabled = !acknowledge.checked; };
  }
}

export function openProjectSettingsModal(project, state, onSaved) {
  if (!project) return;
  const current = normalizePermissionMode(project.permissionMode);
  const summary = projectSummary(project, state);
  const due = dueCards(cardsOfProject(state, project.id)).length;
  const conversations = (Array.isArray(state.conversations) ? state.conversations : [])
    .filter(item => item?.projectId === project.id).length;
  modal(
    '项目设置',
    '<label>项目名称<input required name="title" maxlength="' + MAX_PROJECT_TITLE_LENGTH
      + '" value="' + html(project.title) + '"></label>'
      + '<dl class="stat-grid">'
      + '<div class="stat"><dt>学习进度</dt><dd>' + summary.percent + '% · '
      + summary.completedTasks + ' / ' + summary.totalTasks + ' 个任务点</dd></div>'
      + '<div class="stat"><dt>资料与章节</dt><dd>' + summary.sourceCount + ' 份资料 · '
      + summary.chapterCount + ' 个章节</dd></div>'
      + '<div class="stat"><dt>卡片</dt><dd>' + summary.cardCount + ' 张 · 待复习 '
      + due + ' 张</dd></div>'
      + '<div class="stat"><dt>测验与对话</dt><dd>' + summary.quizCount + ' 个测验 · '
      + conversations + ' 条对话</dd></div>'
      + '</dl>'
      + '<fieldset class="permission-modes"><legend>AI 权限模式</legend>'
      + PERMISSION_MODES.map(mode => '<label class="check permission-option">'
        + '<input type="radio" name="permissionMode" value="' + html(mode) + '"'
        + (mode === current ? ' checked' : '') + '>'
        + '<span><strong>' + html(PERMISSION_MODE_LABELS[mode]) + '</strong>'
        + '<small class="muted">' + html(PERMISSION_MODE_HINTS[mode]) + '</small></span></label>').join('')
      + '</fieldset>'
      + '<p class="muted smaller">权限模式随项目保存，只约束 AI 学习助手的项目操作；'
      + '界面上的手动编辑和撤销不受影响。</p>',
    '保存',
    async values => {
      const title = String(values.get('title') ?? '').trim();
      if (title !== project.title) {
        await executeProjectOperation(state, {
          type: 'project.rename',
          projectId: project.id,
          title,
        });
      }
      const permissionMode = String(values.get('permissionMode') || '');
      if (permissionMode !== current) {
        await executeProjectOperation(state, {
          type: 'project.permission',
          projectId: project.id,
          permissionMode,
        });
      }
      notice('已保存项目设置');
      onSaved?.(state.projects.find(item => item.id === project.id) || project);
    },
  );
}

function projectCard(project, state) {
  const summary = projectSummary(project, state);
  const progressText = formatTaskProgress(summary);
  return '<article class="surface interactive project-card" data-project-id="' + html(project.id) + '">'
    + '<div class="project-card-head">'
    + '<span class="eyebrow">学习项目</span>'
    + '<div class="project-card-actions">'
    + iconButton('重命名 ' + project.title, 'edit', 'data-project-action="rename" data-project-id="' + html(project.id) + '"')
    + iconButton('删除 ' + project.title, 'trash', 'data-project-action="delete" data-project-id="' + html(project.id) + '"', 'danger-icon')
    + '</div></div>'
    + '<a class="project-card-main" href="#project/' + encodeURIComponent(project.id) + '">'
    + '<h2 class="project-card-title">' + html(project.title) + '</h2>'
    + '<div class="project-card-progress">'
    + progressBar(summary.percent, project.title + ' 学习进度')
    + '<span>' + summary.percent + '%</span>'
    + '</div>'
    + '<p class="project-card-meta">' + html(progressText) + ' · '
    + summary.sourceCount + ' 份资料 · ' + summary.chapterCount + ' 个章节</p>'
    + '<p class="project-card-activity">最近活动：' + html(summary.lastActivityLabel) + '</p>'
    + '</a>'
    + '</article>';
}

export function projectsView(content, state, refresh) {
  const projects = sortProjects(state.projects, state);
  const subtitle = projects.length
    ? '共 ' + projects.length + ' 个项目，按最近活动排序。'
    : '围绕一个学习目标组织资料、目录、抽认卡与测验。';

  content.innerHTML = '<div class="page">'
    + heading('项目', subtitle, action('新建项目', 'create-project', 'primary', 'plus'))
    + (projects.length
      ? '<div class="project-grid">' + projects.map(project => projectCard(project, state)).join('') + '</div>'
      : empty(
        '还没有学习项目',
        '创建一个项目，开始组织本地资料、学习目录和练习内容。',
        'folder',
        action('新建项目', 'create-project', 'soft', 'plus'),
      ))
    + '</div>';

  for (const button of content.querySelectorAll('[data-command="create-project"]')) {
    button.onclick = () => openCreateProjectModal(state, () => refresh());
  }
  for (const button of content.querySelectorAll('[data-project-action]')) {
    button.onclick = () => {
      const target = state.projects.find(item => item.id === button.dataset.projectId);
      if (button.dataset.projectAction === 'rename') {
        openRenameProjectModal(target, state, () => refresh());
      } else {
        openDeleteProjectModal(target, state, () => refresh());
      }
    };
  }
}
