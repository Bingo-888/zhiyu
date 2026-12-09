import { commitChanges, list } from './store.js';
import {
  PROJECT_COLLECTIONS,
  createProjectExecutor,
  normalizeProject,
} from './project-ops.js';

export const executeProjectOperation = createProjectExecutor(commitChanges);

export async function loadProjectWorkspace() {
  const entries = await Promise.all(PROJECT_COLLECTIONS.map(async name => [name, await list(name)]));
  const workspace = Object.fromEntries(entries);
  workspace.projects = (workspace.projects || [])
    .map(item => normalizeProject(item))
    .filter(Boolean);
  return workspace;
}
