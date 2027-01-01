import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const origin =
  process.env.ZHIYU_WEB_ORIGIN ??
  process.env.ZHIYU_URL ??
  'http://127.0.0.1:3000';
const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

function installHooks() {
  const hooks = {
    counts: {},
    failOnce: null,
    failMessage: '模拟读取失败',
    delayFor: {},
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
      if (hooks.delayFor[operation] > 0) {
        const ms = hooks.delayFor[operation];
        delete hooks.delayFor[operation];
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      return undefined;
    },
  };
  try {
    const pending = sessionStorage.getItem('zhiyu:insights-smoke-fail-once');
    if (pending) {
      hooks.failOnce = pending;
      hooks.failMessage = sessionStorage.getItem('zhiyu:insights-smoke-fail-message') || '模拟读取失败';
      sessionStorage.removeItem('zhiyu:insights-smoke-fail-once');
      sessionStorage.removeItem('zhiyu:insights-smoke-fail-message');
    }
  } catch {

  }
  try {
    const pendingDelay = sessionStorage.getItem('zhiyu:insights-smoke-delay-once');
    if (pendingDelay) {
      const parsed = JSON.parse(pendingDelay);
      if (typeof parsed?.operation === 'string' && parsed.ms > 0) {
        hooks.delayFor[parsed.operation] = parsed.ms;
      }
      sessionStorage.removeItem('zhiyu:insights-smoke-delay-once');
    }
  } catch {

  }
  window.__zhiyuRepositoryHooks = hooks;
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

let failure;
try {
  for (const [instant, expected] of [
    ['2026-12-16T10:25:00Z', '12月14日（周一）00:00 至 12月16日（周三）18:25'],
    ['2026-12-31T16:05:00Z', '2026年12月28日（周一）00:00 至 2027年1月1日（周五）00:05'],
    ['2027-01-03T16:00:00Z', '1月4日（周一）00:00 至 1月4日（周一）00:00'],
  ]) {
    const probe = await browser.newPage({ timezoneId: 'Asia/Shanghai' });
    try {
      await probe.clock.setFixedTime(new Date(instant));
      await probe.goto(`${origin}/insights`);
      await probe.locator('.insights-page[data-insights-state="ready"]').waitFor();
      assert.equal(await probe.locator('[data-insights-range]').innerText(), '本周至今 · ' + expected);
    } finally {
      await probe.close();
    }
  }

  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const setHooks = (patch) =>
    page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);
  const ready = () => page.locator('.insights-page[data-insights-state="ready"]').waitFor();
  const section = (name) => page.locator(`[data-insights-section="${name}"]`);




  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-insights-entry]').count(), 0, '没有项目时不显示无意义的复盘入口');
  assert.equal(await page.locator('.today-cue').count(), 0);
  await page.evaluate(() => {
    sessionStorage.setItem('zhiyu:insights-smoke-fail-once', 'getLearningInsights');
    sessionStorage.setItem('zhiyu:insights-smoke-fail-message', '复盘记录暂时不可读');
  });
  await page.goto(`${origin}/insights`);
  await heading('学习复盘').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'insights-title');
  await heading('无法读取学习记录').waitFor();
  await page.getByText('复盘记录暂时不可读', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-insights-page]').getAttribute('data-insights-state'), 'error');
  assert.equal(await page.locator('.insights-ledger').count(), 0, '错误时不保留旧数字或空账本');
  assert.equal(await page.locator('.insights-page button:visible').count(), 2, '错误态只有返回与重试');
  await button('重试读取').click();
  await ready();
  await page.locator('[data-insights-empty="no-projects"]').waitFor();
  await page.getByText('还没有项目可供复盘', { exact: true }).waitFor();
  assert.equal(await section('ratings').count(), 0);
  assert.equal(await section('attention').count(), 0);
  assert.equal(await section('quiz').count(), 1);
  await page.locator('[data-insights-section="quiz"] [data-insights-empty="no-quiz"]').waitFor();
  await page.locator('[data-insights-section="due"] [data-insights-empty="no-cards"]').waitFor();
  assert.equal(await section('methodology').isVisible(), true);
  assert.equal(await page.locator('.insights-page button:visible').count(), 1, '就绪空态也只有返回');
  assert.equal(await page.locator('.insights-page .ui-button-primary:visible').count(), 0);
  await page.waitForFunction(() => document.activeElement?.id === 'insights-title');
  const titleFocus = await page.evaluate(() => {
    const heading = document.querySelector('#insights-title');
    const css = getComputedStyle(heading);
    return {
      outline: css.outlineStyle,
      decoration: css.textDecorationLine,
      thickness: css.textDecorationThickness,
      color: css.textDecorationColor,
    };
  });
  assert.equal(titleFocus.outline, 'none', '聚焦标题不用整栏输入框状轮廓');
  assert.ok(titleFocus.decoration.includes('underline'), '聚焦标题保留可见的文字下划焦点线');
  assert.equal(titleFocus.thickness, '2px');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), '返回项目', 'h1 后正向 Tab 首站就是页内返回');
  assert.equal(await page.evaluate(() => document.activeElement?.className.includes('insights-back')), true);
  await button('返回项目').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1' && document.activeElement.textContent?.includes('项目'));
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zhiyu:insights-return-focus')), null, '返回标记一次性消费');






  await button('新建项目').click();
  let dialog = page.getByRole('dialog', { name: '新建项目' });
  await dialog.getByLabel('项目名称').fill('概率论');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await heading('概率论').waitFor();
  await page.locator('[data-today-cue="clear"]').waitFor();
  await page.locator('[data-insights-entry]').waitFor();
  assert.equal(await page.locator('[data-today-cue] [data-insights-entry]').count(), 0, '入口必须在 Today cue 之外');
  assert.equal(await page.locator('[data-insights-entry]').evaluate((node) => node.tagName), 'A');
  assert.equal(await page.locator('[data-insights-entry]').getAttribute('href'), '/insights');
  assert.match(await page.locator('[data-insights-entry]').innerText(), /学习复盘 · 本周至今/);
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /新建项目/);
  const entryBox = await page.locator('[data-insights-entry]').boundingBox();
  assert.ok(entryBox && entryBox.height >= 44, '根页文字入口命中高度至少 44px');

  await button('概率论').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  await tab('目录').click();
  await button('新建章节').click();
  dialog = page.getByRole('dialog', { name: '新建章节' });
  await dialog.getByLabel('章节名称').fill('第一章 随机事件');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  async function addTask(kind, title) {
    await button('添加任务点').click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    await taskDialog.getByRole('radio', { name: kind === 'deck' ? /牌组任务点/ : /测验任务点/ }).check();
    await taskDialog.getByLabel(kind === 'deck' ? '牌组名称' : '测验名称').fill(title);
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
  }
  await addTask('deck', '核心概念');
  await addTask('quiz', '本周小测');
  await tab('更多').click();
  await page.locator('[data-entry="cards"]').click();
  await page.waitForURL(/\/cards$/);
  const deckAdd = page.getByRole('button', { name: '在牌组「核心概念」中新增卡片', exact: true });
  const cards = [
    { front: '样本空间的定义是什么？', back: '随机试验所有可能结果组成的集合。', rating: '重来' },
    { front: '互斥事件有什么特征？', back: '不能同时发生，交集为空集。', rating: '困难' },
    { front: '独立事件满足什么等式？', back: 'P(AB)=P(A)P(B)。', rating: '良好' },
    { front: '条件概率的公式是什么？', back: 'P(A|B)=P(AB)/P(B)，P(B)>0。', rating: '简单' },
  ];
  for (let index = 0; index < cards.length; index += 1) {
    if (index === 0) await button('新增卡片').click();
    else await deckAdd.click();
    const cardDialog = page.getByRole('dialog', { name: '新增卡片' });
    await cardDialog.getByLabel('正面', { exact: true }).fill(cards[index].front);
    await cardDialog.getByLabel('背面', { exact: true }).fill(cards[index].back);
    await cardDialog.getByRole('button', { name: '新增', exact: true }).click();
    await cardDialog.waitFor({ state: 'hidden' });
  }
  const ratingByFront = new Map(cards.map((card) => [card.front, card.rating]));

  await page.goto(origin);
  await page.locator('[data-today-cue="due"]').waitFor();
  assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1, '有到期时唯一 primary 仍是开始今日复习');
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /开始今日复习/);
  assert.equal(await page.locator('[data-insights-entry]').count(), 1, '有到期时复盘入口仍存在');
  assert.equal(await page.locator('[data-today-cue] [data-insights-entry]').count(), 0);
  await button('开始今日复习').click();
  await page.waitForURL(/\/today$/);
  for (let left = cards.length; left > 0; left -= 1) {
    await button('显示答案').waitFor();
    const front = (await page.locator('#review-current-question').innerText()).trim();
    const label = ratingByFront.get(front);
    assert.ok(label, `今日队列出现已播种卡片：${front}`);
    await button('显示答案').click();
    await page.getByRole('button', { name: new RegExp(`^${label}，`) }).click();
    if (left > 1) {
      await page.waitForFunction(
        (previous) => {
          const text = document.querySelector('#review-current-question')?.textContent?.trim();
          return Boolean(text) && text !== previous;
        },
        front,
      );
    }
  }
  await page.locator('#today-review-complete-title').waitFor();
  assert.match(await page.locator('.review-summary').innerText(), /本轮完成 4 张卡片/);
  await button('返回项目').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.locator('[data-insights-entry]').waitFor();


  await button('概率论').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  await tab('更多').click();
  await page.locator('[data-entry="quizzes"]').click();
  await page.waitForURL(/\/quizzes$/);
  const quizCard = page.locator('.quiz-card').filter({ has: heading('本周小测') });
  await quizCard.waitFor();
  await quizCard.getByRole('button', { name: '添加题目', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '新增题目' });
  await dialog.getByLabel('题型', { exact: true }).selectOption('single');
  await dialog.getByLabel('题干', { exact: true }).fill('条件概率 P(A|B) 的分母要求是什么？');
  await dialog.getByLabel('选项 A', { exact: true }).fill('P(A)>0');
  await dialog.getByLabel('选项 B', { exact: true }).fill('P(B)>0');
  await dialog.getByRole('radio', { name: '正确答案 B', exact: true }).check();
  await dialog.getByLabel('解析', { exact: true }).fill('条件概率以事件 B 已经发生为前提，要求 P(B)>0。');
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await quizCard.getByText('1 道题 · 单选 1', { exact: true }).waitFor();
  await quizCard.getByRole('button', { name: '开始作答', exact: true }).click();
  await page.getByText('专注作答', { exact: true }).waitFor();
  await page.getByRole('radio', { name: /^第 1 题A：/ }).check();
  await button('提交答案').click();
  await button('返回测验列表').waitFor();
  await button('返回测验列表').click();





  await page.evaluate(() => {
    sessionStorage.setItem(
      'zhiyu:insights-smoke-delay-once',
      JSON.stringify({ operation: 'getTodayReviewQueue', ms: 1800 }),
    );
  });
  await page.goto(origin);
  await page.locator('[data-insights-entry]').waitFor();
  await heading('概率论').waitFor();
  assert.equal(await page.locator('[data-today-cue]').count(), 0, '此时 Today 仍延迟读取');
  const duringTodayRead = await page.locator('button.ui-button-primary:visible').innerText();
  assert.match(duringTodayRead, /新建项目/, '项目列表先就绪时立即可操作，不等 Today');
  await page.locator('[data-today-cue]').waitFor({ timeout: 8000 });
  assert.equal(await page.locator('[data-insights-entry]').count(), 1, 'Today 落定后复盘入口仍在');
  await page.locator('[data-insights-entry]').click();
  await page.waitForURL(/\/insights$/);
  await ready();
  await heading('学习复盘').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'insights-title');
  const headerText = await page.locator('.insights-header').innerText();
  const range = await page.locator('[data-insights-range]').innerText();
  assert.match(range, /^本周至今 · (?:\d{4}年)?\d+月\d+日（周一）00:00 至 (?:\d{4}年)?\d+月\d+日（周[一二三四五六日]）\d\d:\d\d$/);
  const years = range.match(/\d{4}年/g) ?? [];
  assert.ok(years.length === 0 || (years.length === 2 && parseInt(years[1], 10) === parseInt(years[0], 10) + 1));
  assert.match(headerText, /设备本地|只统计这台设备/);
  assert.match(await page.locator('[data-insights-narrative]').innerText(), /本周至今，共完成 4 次应用内复习，涉及 4 张卡片、1 个项目；另有 1 条仍保存的测验作答记录可回看。/);

  assert.equal(await section('ratings').count(), 1);
  assert.equal(await page.locator('[data-insights-rating-bar]').getAttribute('aria-hidden'), 'true');
  const legend = await section('ratings').locator('.insights-rating-legend').innerText();
  for (const label of ['重来', '困难', '良好', '简单']) {
    assert.match(legend, new RegExp(`${label}\\s*1\\s*次 · 25%`), `四档图例应有 ${label} 1 次 · 25%`);
  }
  assert.match(await section('ratings').innerText(), /不是对错或掌握度/);
  const widths = await section('ratings').locator('.insights-rating-fill').evaluateAll((nodes) =>
    nodes.map((node) => Number.parseFloat(getComputedStyle(node).width)),
  );
  assert.equal(widths.length, 4);
  assert.ok(widths.every((width) => width > 0), '四档均有真实分布段');
  const maxWidthDiff = Math.max(...widths) - Math.min(...widths);
  assert.ok(maxWidthDiff < 4, `四档各 1 次，四段宽度应近似相等：${widths.join(',')}`);

  assert.equal(await section('attention').count(), 1);
  await page.locator('[data-insights-section="attention"] [data-insights-empty="no-attention"]').waitFor();
  assert.match(await section('attention').innerText(), /本周期暂未发现符合该阈值的评分记录/);
  assert.match(await section('attention').innerText(), /至少 3 次.*至少 2 次/);
  assert.equal(await page.locator('[data-attention-card-id]').count(), 0);

  const quizSection = section('quiz');
  assert.equal(await quizSection.locator('[data-insights-quiz-id]').count(), 1);
  const quizText = await quizSection.innerText();
  assert.match(quizText, /本周小测/);
  assert.match(quizText, /项目「概率论」/);
  assert.match(quizText, /最近成绩\s*0 \/ 1（第 1 次作答，\d+月\d+日） · 0%/);
  assert.match(quizText, /保留最高\s*0 \/ 1（第 1 次作答，\d+月\d+日） · 0%/);
  assert.match(quizText, /最近成绩与保留最高来自同一次保留作答/);
  assert.match(quizText, /累计共提交 1 次，当前仍保留 1 条作答记录/);
  const accuracy = await quizSection.locator('[data-insights-accuracy]').innerText();
  assert.match(accuracy, /答对\s*0 \/ 1\s*题.*0%/);
  assert.match(quizText, /最多保留最近 20 次作答并另保最高分/);
  assert.match(quizText, /不能代表完整长期趋势/);
  const errorsBox = quizSection.locator('[data-insights-errors]');
  await errorsBox.waitFor();
  assert.equal(await errorsBox.locator('.insights-error-list > li').count(), 1);
  const errorText = await errorsBox.innerText();
  assert.match(errorText, /条件概率 P\(A\|B\) 的分母要求是什么？/);
  assert.match(errorText, /单选/);
  assert.match(errorText, /答错 1 次 \/ 已作答 1 次/);
  assert.match(errorText, /常误选：A\. P\(A\)>0 ×1/);
  assert.match(errorText, /提交时正确选项：B\. P\(B\)>0/);
  assert.match(errorText, /不代表当前题库或知识漏洞/);

  const dueText = await section('due').innerText();
  assert.match(dueText, /当前没有已到期的卡片|当前有 \d+ 张卡片已到期/);
  assert.match(dueText, /按当前排程|当前排程快照/);
  assert.match(dueText, /不是未来预测/);
  assert.match(dueText, /明天起 7 个本地日历日/);
  const methodology = await section('methodology').innerText();
  for (const phrase of [
    '设备本地时间',
    '未标记为 Anki 导入',
    '次数按评分事件计',
    '不是对错或掌握度',
    '删除卡片或删除项目',
    '最多保留最近 20 次',
    '提交时题目快照',
    '完整长期趋势',
    '评分后会按新排程重新计算',
  ]) {
    assert.ok(methodology.includes(phrase), `口径页脚缺少「${phrase}」`);
  }
  const readyText = await page.locator('.insights-page').innerText();
  for (const forbidden of ['本周最高', '本周平均', '本周共提交', '较上次提高', '学习时长', '连续打卡', '掌握度总分']) {
    assert.equal(readyText.includes(forbidden), false, `不应出现虚假趋势或压力词「${forbidden}」`);
  }
  assert.equal(await page.locator('.insights-page button:visible').count(), 1, '就绪账本只有返回按钮');
  assert.equal(await page.locator('.insights-page .ui-button-primary:visible').count(), 0, '只读账本没有 primary action');
  assert.equal(await page.locator('[data-insights-section]').evaluateAll((nodes) => {
    const order = ['week', 'ratings', 'attention', 'quiz', 'due'];
    const actual = nodes.map((node) => node.getAttribute('data-insights-section')).filter((name) => order.includes(name));
    return JSON.stringify(actual) === JSON.stringify(order);
  }), true, '账本叙述顺序必须为本周记录→评分→线索→测验→接下来');





  assert.equal(await page.locator('[data-insights-target-kind="quiz"]').count(), 1);
  assert.equal(await page.locator('[data-insights-target-kind="error"]').count(), 1);
  const quizLink = page.locator('[data-insights-target-kind="quiz"]');
  assert.match(await quizLink.getAttribute('href'), /\/project\/[^/]+\/quizzes\?focus=quiz%3A/);
  const errorLink = page.locator('[data-insights-target-kind="error"]');
  assert.match(await errorLink.getAttribute('href'), /\/project\/[^/]+\/quizzes\?focus=question%3A/);

  const quizLinkBox = await quizLink.boundingBox();
  assert.ok(quizLinkBox && quizLinkBox.height >= 44, '测验定位链接命中高度至少 44px');
  const errorLinkBox = await errorLink.boundingBox();
  assert.ok(errorLinkBox && errorLinkBox.height >= 44, '错题定位链接命中高度至少 44px');

  await quizLink.click();
  await page.waitForURL(/\/project\/[^/]+\/quizzes\?focus=quiz%3A/);
  await page.locator('.quiz-card[data-search-arrival="true"]').waitFor();
  await page.goBack();
  await page.waitForURL(/\/insights$/);
  await ready();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-insights-target-kind') === 'quiz',
  );

  await errorLink.click();
  await page.waitForURL(/\/project\/[^/]+\/quizzes\?focus=question%3A/);
  await page.locator('[data-question-id][data-search-arrival="true"]').waitFor();
  await page.goBack();
  await page.waitForURL(/\/insights$/);
  await ready();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-insights-target-kind') === 'error',
  );

  await button('返回项目').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-insights-entry'));
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /新建项目|开始今日复习/);
  assert.equal(await page.locator('[data-today-cue] [data-insights-entry]').count(), 0);
  await page.evaluate(() => {
    window.__zhiyuReportHook = document.querySelector('[data-insights-entry]');
  });
  await setHooks({ failOnce: 'getLearningInsights', failMessage: '本周账本暂时不可读' });
  await page.locator('[data-insights-entry]').click();
  await page.waitForURL(/\/insights$/);
  await heading('无法读取学习记录').waitFor();
  await page.getByText('本周账本暂时不可读', { exact: true }).waitFor();
  assert.equal(await page.locator('.insights-ledger').count(), 0, '失败后不展示旧账本数字');
  await setHooks({ delayFor: { getLearningInsights: 450 } });
  await button('重试读取').click();
  await page.getByText('正在读取学习记录…', { exact: true }).waitFor();
  assert.equal(await page.locator('.insights-ledger').count(), 0, '重试中保持 loading，不泄露旧数据');
  await ready();
  assert.match(await page.locator('[data-insights-narrative]').innerText(), /4 次应用内复习/);
  assert.equal(await page.locator('.insights-page button:visible').count(), 1, '重试成功后只剩返回按钮');
  await page.waitForFunction(() => document.activeElement?.id === 'insights-title');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), '返回项目');


  await page.locator('a.nav-link[href="/settings"]').click();
  await page.waitForURL((url) => url.pathname === '/settings');
  await page.waitForFunction(() => sessionStorage.getItem('zhiyu:insights-return-focus') === null);
  await page.locator('a.nav-link[href="/"]').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.locator('[data-insights-entry]').waitFor();
  await page.waitForTimeout(180);
  assert.equal(
    await page.evaluate(() => document.activeElement?.hasAttribute('data-insights-entry')),
    false,
    '经设置返回项目时不应被陈旧的复盘返回标记移走焦点',
  );
  assert.equal(await page.getByText('已返回项目列表', { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zhiyu:insights-return-focus')), null);
  await page.locator('[data-insights-entry]').click();
  await ready();

  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/');
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-insights-entry'));
  await page.goForward();
  await page.waitForURL((url) => url.pathname === '/insights');
  await ready();
  await page.waitForFunction(() => document.activeElement?.id === 'insights-title');




  const combos = [];
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) combos.push({ width, height, style, theme, motion });
      }
    }
  }
  combos.push({ width: 390, height: 844, style: 'md3', theme: 'light', motion: 'reduced', zoom: true });
  for (const combo of combos) {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    await page.evaluate(
      ({ value }) => localStorage.setItem('zhiyu:appearance', value),
      { value: appearance(combo.style, combo.theme, combo.motion) },
    );
    await page.reload();
    await ready();
    if (combo.zoom) {
      await page.evaluate(() => {
        const style = document.createElement('style');
        style.id = 'insights-smoke-zoom';
        style.textContent =
          ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
        document.head.append(style);
      });
    }
    const state = await page.evaluate(() => {
      const html = document.documentElement;
      const root = document.querySelector('.insights-page');
      const visible = (node) => node.getClientRects().length > 0;
      const nodes = [...root.querySelectorAll('*')].filter((node) => node instanceof HTMLElement && visible(node));
      const outside = nodes
        .filter((node) => {
          const rect = node.getBoundingClientRect();
          return rect.right > window.innerWidth + 1 || rect.left < -1;
        })
        .map((node) => `${node.tagName}.${node.className || ''}`);
      const textNodes = [...root.querySelectorAll('h1,h2,h3,h4,p,dt,dd,button,time,li')]
        .filter((node) => node instanceof HTMLElement && visible(node) && node.clientWidth > 0);
      const clipped = textNodes
        .filter((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== 'visible')
        .map((node) => `${node.tagName}.${node.className || ''}`);
      const buttons = [...root.querySelectorAll('button')].filter((node) => visible(node));
      const targetLinks = [...root.querySelectorAll('.insights-target-link')]
        .filter((node) => visible(node))
        .map((node) => {
          const rect = node.getBoundingClientRect();
          return { text: node.textContent?.trim(), width: rect.width, height: rect.height };
        });
      const animated = [...root.querySelectorAll('.insights-ledger *, .insights-methodology, .insights-methodology *')]
        .filter((node) => node instanceof HTMLElement)
        .filter((node) => {
          const css = getComputedStyle(node);
          return css.animationName !== 'none' || css.transitionDuration.split(',').some((part) => Number.parseFloat(part) !== 0);
        })
        .map((node) => `${node.tagName}.${node.className || ''}`);
      return {
        width: window.innerWidth,
        style: html.dataset.style,
        theme: html.dataset.theme,
        motion: html.dataset.motion,
        overflow: html.scrollWidth - window.innerWidth,
        outside,
        clipped,
        buttons: buttons.map((node) => {
          const rect = node.getBoundingClientRect();
          return { text: node.textContent?.trim(), width: rect.width, height: rect.height };
        }),
        targetLinks,
        primary: [...root.querySelectorAll('.ui-button-primary')].filter((node) => visible(node)).length,
        animated,
        staticBar: getComputedStyle(document.querySelector('[data-insights-rating-bar]')).animationName,
      };
    });
    const label = `${combo.width}-${combo.style}-${combo.theme}-${combo.motion}${combo.zoom ? '-200%' : ''}`;
    assert.ok(state.overflow <= 1, `${label} 横向溢出 ${state.overflow}`);
    assert.deepEqual(state.outside, [], `${label} 元素越出视口：${state.outside.join(', ')}`);
    assert.deepEqual(state.clipped, [], `${label} 关键文字裁切：${state.clipped.join(', ')}`);
    assert.equal(state.style, combo.style, `${label} 风格令牌未生效`);
    assert.equal(state.theme, combo.theme, `${label} 主题令牌未生效`);
    assert.equal(state.motion, combo.motion, `${label} 动效令牌未生效`);
    assert.equal(state.buttons.length, 1, `${label} 就绪页只应有返回按钮`);
    assert.equal(state.buttons[0].text, '返回项目');
    assert.ok(state.buttons[0].width >= 44 && state.buttons[0].height >= 44, `${label} 返回命中区不足 44`);
    assert.equal(state.targetLinks.length, 2, `${label} 应显示测验与错题两个定位链接`);
    for (const link of state.targetLinks) {
      assert.ok(link.width >= 44 && link.height >= 44, `${label} 定位链接 ${link.text} 命中区不足 44`);
    }
    assert.equal(state.primary, 0, `${label} 不应出现 primary`);
    assert.deepEqual(state.animated, [], `${label} 内容区不应有自动动画/过渡：${state.animated.join(', ')}`);
    assert.equal(state.staticBar, 'none');
  }


  await mkdir('.artifacts', { recursive: true });
  for (const [width, height, name] of [[1280, 900, 'desktop'], [390, 844, 'mobile']]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      ({ value }) => localStorage.setItem('zhiyu:appearance', value),
      { value: appearance('md3', 'light', 'standard') },
    );
    await page.reload();
    await ready();
    await page.screenshot({ path: `.artifacts/insights-smoke-${name}.png`, fullPage: true });
  }

  await page.evaluate(() => {
    sessionStorage.setItem(
      'zhiyu:insights-return',
      JSON.stringify({ key: 'card:missing-card-id', scrollY: 0 }),
    );
  });
  await page.reload();
  await ready();
  await page.waitForFunction(() => document.activeElement?.id === 'insights-title');
  assert.equal(
    await page.locator('[data-insights-announcement]').textContent(),
    '原来的复盘条目已不在当前列表中',
  );

  await page.locator('[data-insights-target-kind="error"]').click();
  await page.waitForURL(/\/project\/[^/]+\/quizzes\?focus=question%3A/);
  const questionRow = page.locator('[data-question-id][data-search-arrival="true"]');
  await questionRow.waitFor();
  await questionRow.getByRole('button', { name: '删除第 1 题', exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: '删除题目' });
  await deleteDialog.getByRole('checkbox').check();
  await deleteDialog.getByRole('button', { name: '确认删除题目', exact: true }).click();
  await deleteDialog.waitFor({ state: 'hidden' });
  await page.goBack();
  await page.waitForURL(/\/insights$/);
  await ready();
  await page.locator('[data-insights-target-kind="error"]').click();
  await page.waitForURL(/\/project\/[^/]+\/quizzes\?focus=question%3A/);
  await page.getByText('未找到这条题目，可能已被删除或修改', { exact: false }).waitFor();

  assert.deepEqual(errors, [], `页面不应抛出未捕获异常：${errors.join(' | ')}`);
  await context.close();
  console.log('insights-smoke: 通过（空库读取失败重试/空态、真实四档复习与错题、根入口与返回焦点、失败重试防旧数字、390/1280 双风格明暗动效与 200% 文本静态账本）');
} catch (error) {
  failure = error;
  console.error(error);
} finally {
  await browser.close();
}
if (failure) process.exitCode = 1;
