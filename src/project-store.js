import { commitChanges, list } from './store.js';
import {
  PROJECT_COLLECTIONS,
  createProjectExecutor,
  normalizeProject,
} from './project-ops.js';
import { normalizeConversation, normalizeMessage } from './conversations.js';

export const executeProjectOperation = createProjectExecutor(commitChanges);

/**
 * 阅读器/播放器上报进度：走项目操作层写回资料，并同步调用方持有的记录对象。
 */
export async function updateSourceProgress(state, source, changes) {
  const outcome = await executeProjectOperation(state, {
    type: 'source.progress',
    projectId: source.projectId,
    sourceId: source.id,
    changes,
  });
  Object.assign(source, outcome.source);
  return outcome.source;
}

export async function loadProjectWorkspace() {
  const entries = await Promise.all(PROJECT_COLLECTIONS.map(async name => [name, await list(name)]));
  const workspace = Object.fromEntries(entries);
  workspace.projects = (workspace.projects || [])
    .map(item => normalizeProject(item))
    .filter(Boolean);
  workspace.conversations = (workspace.conversations || [])
    .map(item => normalizeConversation(item))
    .filter(Boolean);
  workspace.messages = (workspace.messages || [])
    .map(item => normalizeMessage(item))
    .filter(Boolean);
  return workspace;
}
