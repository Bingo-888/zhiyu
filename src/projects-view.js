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

export function openDeleteProjectModal(project, state, onDeleted) {
  if (!project) return;
  modal(
    '删除项目',
    '<p>确定删除项目 <strong>' + html(project.title) + '</strong> 吗？</p>'
      + '<p class="muted smaller">删除后将一并清除该项目下的资料、学习目录、抽认卡与测验等全部数据，且无法恢复。</p>',
    '确认删除',
    async () => {
      await executeProjectOperation(state, {
        type: 'project.delete',
        projectId: project.id,
      });
      notice('已删除项目');
      onDeleted?.(project.id);
    },
    { danger: true },
  );
}

export function openProjectSettingsModal(project, state, onSaved) {
  if (!project) return;
  const current = normalizePermissionMode(project.permissionMode);
  modal(
    '项目设置',
    '<fieldset class="permission-modes"><legend>AI 权限模式</legend>'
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
      const permissionMode = String(values.get('permissionMode') || '');
      const outcome = await executeProjectOperation(state, {
        type: 'project.permission',
        projectId: project.id,
        permissionMode,
      });
      notice('已保存项目设置');
      onSaved?.(outcome.project);
    },
  );
}

function projectCard(project, state) {
  const summary = projectSummary(project, state);
  const progressText = formatTaskProgress(summary);
  return '<article class="surface interactive project-card">'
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
