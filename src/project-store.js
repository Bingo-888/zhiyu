import { commitChanges, list } from './store.js';
import {
  PROJECT_COLLECTIONS,
  createProjectExecutor,
  normalizeProject,
} from './project-ops.js';

const executor = createProjectExecutor(commitChanges);

export async function loadProjectWorkspace() {
  const entries = await Promise.all(PROJECT_COLLECTIONS.map(async name => [name, await list(name)]));
  const workspace = Object.fromEntries(entries);
  workspace.projects = (workspace.projects || [])
    .map(item => normalizeProject(item))
    .filter(Boolean);
  return workspace;
}

export function executeProjectOperation(state, op, options = {}) {
  return executor.runOne(state, op, options);
}

export function executeProjectOperations(state, ops, options = {}) {
  return executor.runBatch(state, ops, options);
}
