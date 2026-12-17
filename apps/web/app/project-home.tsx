'use client';

import {
  buildProjectActivity,
  type ProjectHome,
  type ProjectHomeTask,
  type Workspace,
} from '@zhiyu/storage';
import { Button } from './ui/button';
import {
  ArrowRightIcon,
  BookIcon,
  CardsIcon,
  ChapterIcon,
  CheckCircleIcon,
  ProjectsIcon,
  QuizIcon,
} from './ui/icons';
import { Badge, Card, TideProgress } from './ui/primitives';

type ProjectHomeViewProps = {
  workspace: Workspace;
  home: ProjectHome;
  onTaskAction: (task: ProjectHomeTask) => void;
  onNewChapter: () => void;
  onImportSource: () => void;
  onAskAi: () => void;
  onReviewCards: () => void;
  onOutline: () => void;
};

export function ProjectHomeView({
  workspace,
  home,
  onTaskAction,
  onNewChapter,
  onImportSource,
  onAskAi,
  onReviewCards,
  onOutline,
}: ProjectHomeViewProps) {
  const due = home.dueCardCount;
  const activity = buildProjectActivity(workspace, Date.now());
  const next = home.next;

  return (
    <div className="project-home">
      <Card className="home-progress-card" labelledBy="home-progress-title">
        <div className="home-section-heading">
          <div>
            <p className="workspace-eyebrow">学习进度</p>
            <h2 id="home-progress-title">项目进度</h2>
          </div>
          <Badge tone={home.progress.total ? 'accent' : 'neutral'}>
            {home.progress.total ? `${home.progress.percent}%` : '未开始'}
          </Badge>
        </div>
        <TideProgress done={home.progress.done} total={home.progress.total} />
        <dl className="home-stats">
          <div>
            <dt>章节</dt>
            <dd className="tabular">{workspace.chapters.length}</dd>
          </div>
          <div>
            <dt>资料</dt>
            <dd className="tabular">{workspace.sources.length}</dd>
          </div>
          <div>
            <dt>到期抽认卡</dt>
            <dd className="tabular">{due}</dd>
          </div>
        </dl>
      </Card>

      {next && (
        <Card className="next-task-card" labelledBy="next-task-title">
          <div className="next-task-kicker">
            <span>下一项任务</span>
            <Badge tone="accent">{next.kindLabel}</Badge>
          </div>
          <p className="next-task-path">
            <ChapterIcon width={18} height={18} />
            {next.chapterPath.length ? next.chapterPath.join(' / ') : '未归入章节'}
          </p>
          <h2 id="next-task-title">{next.title}</h2>
          <p className="next-task-detail">{next.detail}</p>
          <div className="next-task-action">
            <Button
              variant="primary"
              icon={<ArrowRightIcon width={18} height={18} />}
              onClick={() => onTaskAction(next)}
              data-focus-key={`next-task:${next.id}`}
            >
              {next.action.label}
            </Button>
          </div>
        </Card>
      )}

      {home.state === 'empty' && (
        <Card className="home-state-card" labelledBy="home-empty-title">
          <div className="home-state-mark" aria-hidden="true">
            <ProjectsIcon width={28} height={28} />
          </div>
          <div className="home-state-copy">
            <h2 id="home-empty-title">从第一步开始搭建学习路径</h2>
            <p>先建立章节，再导入资料并添加任务点；也可以让 AI 根据资料提议目录。</p>
          </div>
          <div className="home-action-row">
            <Button variant="primary" onClick={onNewChapter}>
              新建章节
            </Button>
            <Button variant="secondary" onClick={onImportSource}>
              导入资料
            </Button>
            <Button variant="secondary" onClick={onAskAi}>
              请 AI 按资料生成目录
            </Button>
          </div>
        </Card>
      )}

      {home.state === 'complete' && (
        <Card className="home-state-card is-complete" labelledBy="home-complete-title">
          <div className="home-state-mark" aria-hidden="true">
            <CheckCircleIcon width={28} height={28} />
          </div>
          <div className="home-state-copy">
            <h2 id="home-complete-title">本项目的任务点已全部完成</h2>
            <p>
              {due > 0
                ? `还有 ${due} 张抽认卡到期，可以现在巩固，也可以回到目录安排新内容。`
                : '当前没有到期抽认卡。可以回到目录复习学习结构或添加新的任务点。'}
            </p>
          </div>
          <div className="home-action-row">
            {due > 0 && (
              <Button variant="primary" onClick={onReviewCards}>
                复习到期卡片
              </Button>
            )}
            <Button variant={due > 0 ? 'secondary' : 'primary'} onClick={onOutline}>
              返回目录
            </Button>
          </div>
        </Card>
      )}

      <section className="home-activity" aria-labelledby="home-activity-title">
        <div className="home-section-heading">
          <div>
            <p className="workspace-eyebrow">最近更新</p>
            <h2 id="home-activity-title">最近活动</h2>
          </div>
        </div>
        {activity.length ? (
          <ul className="activity-list">
            {activity.map((item) => {
              const timestamp = Number(item.timestamp);
              const valid = Number.isFinite(timestamp) && timestamp > 0;
              return (
                <li key={item.id}>
                  <span className="activity-icon" data-kind={item.kind} aria-hidden="true">
                    {item.kind === 'source' ? (
                      <BookIcon width={20} height={20} />
                    ) : item.kind === 'chapter' ? (
                      <ChapterIcon width={20} height={20} />
                    ) : item.kind === 'deck' ? (
                      <CardsIcon width={20} height={20} />
                    ) : item.kind === 'quiz' ? (
                      <QuizIcon width={20} height={20} />
                    ) : (
                      <BookIcon width={20} height={20} />
                    )}
                  </span>
                  <span className="activity-copy">
                    <span className="activity-type">{item.typeLabel}</span>
                    <strong>{item.title}</strong>
                  </span>
                  {valid ? (
                    <time dateTime={new Date(timestamp).toISOString()}>{item.timeLabel}</time>
                  ) : (
                    <span className="activity-time">{item.timeLabel}</span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="home-inline-note">这个项目还没有活动记录。完成的第一步会显示在这里。</p>
        )}
      </section>
    </div>
  );
}
