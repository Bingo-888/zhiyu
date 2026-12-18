'use client';

import { buildProjectMoreSummary, type Workspace } from '@zhiyu/storage';
import { Button } from './ui/button';
import {
  ArrowRightIcon,
  BookIcon,
  CardsIcon,
  ExcerptIcon,
  PlusIcon,
  QuizIcon,
} from './ui/icons';
import { Badge, Card } from './ui/primitives';

type ProjectMoreProps = {
  workspace: Workspace;
  onSources: () => void;
  onCards: () => void;
  onQuizzes: () => void;
  onExcerpts: () => void;
  onQuickCreate: (kind: 'deck' | 'quiz') => void;
};

export function ProjectMore({
  workspace,
  onSources,
  onCards,
  onQuizzes,
  onExcerpts,
  onQuickCreate,
}: ProjectMoreProps) {
  const summary = buildProjectMoreSummary(workspace);

  return (
    <div className="project-more">
      <header className="workspace-page-heading">
        <p className="workspace-eyebrow">学习内容</p>
        <h2>更多</h2>
        <p>资料、抽认卡、测验和摘录本各自保存真实内容，也可以从当前进度继续下一步。</p>
      </header>

      <div className="more-entry-grid">
        <Card className="more-entry-card" labelledBy="more-sources-title">
          <span className="more-entry-icon" aria-hidden="true">
            <BookIcon width={26} height={26} />
          </span>
          <div className="more-entry-copy">
            <div className="more-entry-title-row">
              <h3 id="more-sources-title">资料</h3>
              <Badge>{summary.sourceCount} 份</Badge>
            </div>
            <p>
              {summary.sourceCount
                ? '阅读 PDF、电子书，或播放视频，并从资料位置继续学习。'
                : '导入 PDF、电子书或视频，之后可提取内容并关联到任务点。'}
            </p>
          </div>
          <Button
            variant="secondary"
            data-focus-key="more:sources"
            data-entry="sources"
            icon={<ArrowRightIcon width={18} height={18} />}
            onClick={onSources}
          >
            {summary.sourceCount ? '查看资料' : '导入资料'}
          </Button>
        </Card>

        <Card className="more-entry-card" labelledBy="more-cards-title">
          <span className="more-entry-icon" aria-hidden="true">
            <CardsIcon width={26} height={26} />
          </span>
          <div className="more-entry-copy">
            <div className="more-entry-title-row">
              <h3 id="more-cards-title">卡片</h3>
              <Badge tone={summary.dueCardCount > 0 ? 'accent' : 'neutral'}>
                {summary.dueCardCount} 张到期
              </Badge>
            </div>
            <p>
              {summary.cardCount
                ? `共 ${summary.cardCount} 张抽认卡，其中 ${summary.dueCardCount} 张到期，可按牌组复习或编辑。`
                : '抽认卡属于任务点的牌组。创建牌组任务点后，可以添加卡片并开始复习。'}
            </p>
          </div>
          <div className="more-entry-actions">
            <Button
              variant="secondary"
            data-focus-key="more:cards"
            data-entry="cards"
              icon={<ArrowRightIcon width={18} height={18} />}
              onClick={onCards}
            >
              {summary.cardCount ? '查看卡片' : '查看牌组'}
            </Button>
            {!summary.cardCount && (
              <Button
                variant="text"
                icon={<PlusIcon width={18} height={18} />}
                onClick={() => onQuickCreate('deck')}
              >
                创建牌组任务点
              </Button>
            )}
          </div>
        </Card>

        <Card className="more-entry-card" labelledBy="more-quizzes-title">
          <span className="more-entry-icon" aria-hidden="true">
            <QuizIcon width={26} height={26} />
          </span>
          <div className="more-entry-copy">
            <div className="more-entry-title-row">
              <h3 id="more-quizzes-title">测验</h3>
              <Badge tone={summary.pendingQuizCount > 0 ? 'accent' : 'neutral'}>
                {summary.pendingQuizCount} 个待完成
              </Badge>
            </div>
            <p>
              {summary.quizCount
                ? `共 ${summary.quizCount} 个测验、${summary.questionCount} 道题，可作答并回看成绩与作答记录。`
                : '为章节创建测验任务点，再添加题目、作答并查看解析。'}
            </p>
          </div>
          <div className="more-entry-actions">
            <Button
              variant="secondary"
            data-focus-key="more:quizzes"
            data-entry="quizzes"
              icon={<ArrowRightIcon width={18} height={18} />}
              onClick={onQuizzes}
            >
              {summary.quizCount ? '查看测验' : '进入测验'}
            </Button>
            {!summary.quizCount && (
              <Button
                variant="text"
                icon={<PlusIcon width={18} height={18} />}
                onClick={() => onQuickCreate('quiz')}
              >
                创建测验任务点
              </Button>
            )}
          </div>
        </Card>

        <Card className="more-entry-card" labelledBy="more-excerpts-title">
          <span className="more-entry-icon" aria-hidden="true">
            <ExcerptIcon width={26} height={26} />
          </span>
          <div className="more-entry-copy">
            <div className="more-entry-title-row">
              <h3 id="more-excerpts-title">摘录本</h3>
              <Badge tone={summary.excerptCount > 0 ? 'accent' : 'neutral'}>
                {summary.excerptCount} 条
              </Badge>
            </div>
            <p>
              {summary.excerptCount
                ? `已汇集 ${summary.excerptCount} 条高亮与笔记，可回看原文，并把值得记住的内容转成抽认卡。`
                : '阅读资料时留下高亮或笔记，它们会按来源汇集在这里，之后可回看并转成抽认卡。'}
            </p>
          </div>
          <Button
            variant="secondary"
            data-focus-key="more:excerpts"
            data-entry="excerpts"
            icon={<ArrowRightIcon width={18} height={18} />}
            onClick={onExcerpts}
          >
            {summary.excerptCount ? '查看摘录' : '去收集摘录'}
          </Button>
        </Card>
      </div>
    </div>
  );
}
