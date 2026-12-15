import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseProjectPath,
  projectPath,
} from '../app/lib/project-route.ts';

test('项目工作区地址可刷新、可分享，并恢复对应父子层级', () => {
  const projectId = 'project/甲';
  const quizId = 'quiz 乙';
  const quizPath = projectPath(projectId, 'quiz', quizId);
  assert.equal(quizPath, '/project/project%2F%E7%94%B2/quizzes/quiz%20%E4%B9%99');

  const route = parseProjectPath(quizPath);
  assert.ok(route);
  assert.equal(route.projectId, projectId);
  assert.equal(route.destination, 'quiz');
  assert.equal(route.targetId, quizId);
  assert.equal(route.tab, 'more');
  assert.equal(route.depth, 3);
  assert.equal(route.parentPath, projectPath(projectId, 'quizzes'));
});

test('未知或缺少项目的工作区地址不会被猜成一个页面', () => {
  assert.equal(parseProjectPath('/project/p/unknown'), null);
  assert.equal(parseProjectPath('/project'), null);
  assert.equal(parseProjectPath('/'), null);
});

test('学习目录地址可刷新并只恢复目录页面与项目上下文', () => {
  const path = projectPath('项目 甲', 'outline');
  assert.equal(path, '/project/%E9%A1%B9%E7%9B%AE%20%E7%94%B2/outline');
  const route = parseProjectPath(`${path}?draft=discarded#chapter-2`);
  assert.ok(route);
  assert.equal(route.projectId, '项目 甲');
  assert.equal(route.destination, 'outline');
  assert.equal(route.tab, 'outline');
  assert.equal(route.depth, 1);
  assert.equal(route.parentPath, null);
  assert.equal(route.targetId, undefined);
});
