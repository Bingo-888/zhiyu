import { action, empty, heading, html, icon, link, modal, notice, options, report } from './ui.js';
import { createCard, dueCards, grades, intervalLabel, reviewCard, reviewChoices } from './cards.js';
import { put, putCards, remove } from './store.js';
import { exportApkg, importApkg, readAnkiText, writeAnkiText } from './anki.js';
import { saveFile } from './platform.js';

const day = 86400000;
let sql;
async function getSQL() {
  if (!sql) {
    sql = Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url')])
      .then(([library, wasm]) => library.default({ locateFile: () => wasm.default }))
      .catch(error => { sql = undefined; throw error; });
  }
  return sql;
}

function groups(cards) {
  return [...new Set(cards.map(card => card.deck))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

export async function importCards(file, state) {
  const packaged = /\.apkg$/i.test(file.name);
  const imported = packaged
    ? importApkg(await getSQL(), new Uint8Array(await file.arrayBuffer()))
    : readAnkiText(await file.text(), file.name.replace(/\.[^.]+$/, ''), /\.csv$/i.test(file.name));
  const key = card => card.ankiKey || JSON.stringify([card.deck, card.front, card.back]);
  const existing = new Set(state.cards.map(key));
  const added = imported.filter(card => {
    const signature = key(card);
    if (existing.has(signature)) return false;
    existing.add(signature);
    return true;
  });
  if (!imported.length) throw new Error('没有找到可导入的问答卡');
  await putCards(added);
  state.cards.push(...added);
  notice('已导入 ' + added.length + ' 张卡片，跳过 ' + (imported.length - added.length) + ' 张重复卡片');
}

async function exportCards(cards, format) {
  if (!cards.length) throw new Error('当前没有可导出的卡片');
  const blob = format === 'apkg'
    ? new Blob([await exportApkg(await getSQL(), cards)], { type: 'application/zip' })
    : new Blob([writeAnkiText(cards)], { type: 'text/tab-separated-values;charset=utf-8' });
  await saveFile('zhiyu-cards.' + format, blob);
}

export function cardEditor(state, refresh, card, deck = '') {
  const groupOptions = groups(state.cards);
  modal(card ? '编辑抽认卡' : '新建抽认卡',
    '<label>正面<textarea name="front" required>' + html(card?.front) + '</textarea></label>'
    + '<label>背面<textarea name="back" required>' + html(card?.back) + '</textarea></label>'
    + '<label>牌组<input name="deck" list="deck-names" value="' + html(card?.deck || deck || '默认牌组') + '"></label>'
    + '<datalist id="deck-names">' + options(groupOptions.map(name => [name, name])) + '</datalist>'
    + (card ? '<label class="check"><input type="checkbox" name="suspended" '
      + (card.suspended ? 'checked' : '') + '> 暂停复习</label>' : ''),
  '保存卡片', async values => {
    const front = values.get('front').trim(), back = values.get('back').trim();
    const destination = values.get('deck').trim() || '默认牌组';
    if (!front || !back) throw new Error('请填写正面和背面');
    const result = card ? { ...card, front, back, deck: destination, suspended: values.has('suspended') }
      : createCard(front, back, destination);
    await put('cards', result.id, result);
    if (card) Object.assign(card, result);
    else state.cards.push(result);
    if (deck && deck !== destination) location.hash = 'deck/' + encodeURIComponent(destination);
    else refresh();
    notice('已保存卡片');
  });
}

function deleteCard(card, state, refresh) {
  modal('删除抽认卡', '<p>此卡的复习记录也会删除。</p><p><strong>' + html(card.front) + '</strong></p>',
    '删除卡片', async () => {
      await remove('cards', card.id);
      state.cards = state.cards.filter(item => item.id !== card.id);
      refresh();
      notice('已删除卡片');
    });
}

const deckRoute = deck => 'deck/' + encodeURIComponent(deck);
const studyRoute = deck => deck ? 'study/' + encodeURIComponent(deck) : 'study';

export function cardsView(content, state, refresh, deck) {
  const displayed = deck ? state.cards.filter(card => card.deck === deck) : state.cards;
  const buttons = action('导入 Anki', 'anki-import', 'small', 'upload')
    + action('导出', 'anki-export', 'small') + action('新建卡片', 'new-card', 'primary', 'plus');
  content.innerHTML = heading(deck || '抽认卡', dueCards(displayed).length + ' 张到期 · 共 ' + displayed.length + ' 张卡片',
    (deck ? link('所有牌组', 'cards', 'small') : '') + buttons);
  content.querySelector('[data-command=new-card]').onclick = () => cardEditor(state, refresh, null, deck);
  content.querySelector('[data-command=anki-export]').onclick = () => modal('导出抽认卡',
    '<label>文件格式<select name="format"><option value="apkg">Anki 牌组包 (.apkg)</option>'
    + '<option value="tsv">Anki 制表符文本 (.tsv)</option></select></label>'
    + '<p class="muted smaller">将导出当前范围内的 ' + displayed.length + ' 张卡片。</p>',
    '导出', values => exportCards(displayed, values.get('format')));
  if (!displayed.length) {
    content.insertAdjacentHTML('beforeend', empty('还没有抽认卡', '新建问答卡，或从 Anki 导入牌组。', 'cards'));
    return;
  }
  content.insertAdjacentHTML('beforeend', '<div class="actions">' + link('复习到期卡片', studyRoute(deck), 'soft', 'arrow') + '</div>');
  if (!deck) {
    const list = groups(displayed).map(name => {
      const items = displayed.filter(card => card.deck === name);
      return '<article class="surface padded deck"><span class="tile">' + icon('cards') + '</span><h2>'
        + html(name) + '</h2><p>' + dueCards(items).length + ' 张到期 · 共 ' + items.length + ' 张</p>'
        + '<div class="actions">' + link('查看卡片', deckRoute(name), 'small')
        + link('开始复习', studyRoute(name), 'small soft') + '</div></article>';
    }).join('');
    content.insertAdjacentHTML('beforeend', '<div class="deck-grid section">' + list + '</div>');
    return;
  }
  content.insertAdjacentHTML('beforeend', '<div class="section"><label class="field">搜索牌组'
    + '<input type="search" placeholder="搜索问答卡"></label></div><div class="section" data-list></div>');
  const output = content.querySelector('[data-list]');
  const search = content.querySelector('input[type=search]');
  function renderRows() {
    const searchTerm = search.value.toLocaleLowerCase().trim();
    const selected = displayed.filter(card => (card.front + ' ' + card.back).toLocaleLowerCase().includes(searchTerm));
    output.innerHTML = selected.length ? '<div class="surface">' + selected.map(card =>
      '<div class="row"><button class="row-title" type="button" data-edit="' + html(card.id)
      + '"><strong>' + html(card.front) + '</strong><small>' + (card.suspended ? '已暂停'
        : '到期 ' + new Date(card.schedule.due).toLocaleDateString('zh-CN')) + '</small></button>'
      + '<button type="button" class="button small danger" data-delete="' + html(card.id)
      + '" aria-label="' + html('删除 ' + card.front) + '">删除</button></div>').join('') + '</div>'
      : empty('没有匹配的卡片', '试试其他关键词。', 'cards');
  }
  search.addEventListener('input', renderRows);
  output.addEventListener('click', event => {
    const edit = event.target.closest('[data-edit]');
    const deletion = event.target.closest('[data-delete]');
    if (edit) cardEditor(state, refresh, displayed.find(card => card.id === edit.dataset.edit), deck);
    if (deletion) deleteCard(displayed.find(card => card.id === deletion.dataset.delete), state, refresh);
  });
  renderRows();
}

export function studyView(content, state, deck, signal) {
  const snapshot = dueCards(deck ? state.cards.filter(card => card.deck === deck) : state.cards);
  let cursor = 0;
  let shown = false;
  let rating = false;
  function render() {
    const card = snapshot[cursor];
    content.innerHTML = heading(deck || '复习抽认卡', snapshot.length ? '已完成 ' + cursor + ' / ' + snapshot.length : '',
      link('返回牌组', deck ? deckRoute(deck) : 'cards', 'small'))
      + '<div class="study"></div>';
    const area = content.querySelector('.study');
    if (!card) {
      const upcoming = state.cards.filter(item => !item.suspended && (!deck || item.deck === deck)).filter(item => {
        const due = new Date(item.schedule.due);
        return due > new Date() && due.getTime() - Date.now() < day;
      }).sort((a, b) => new Date(a.schedule.due) - new Date(b.schedule.due))[0];
      area.innerHTML = empty(snapshot.length ? '本轮复习完成' : '没有到期的卡片',
        upcoming ? '下一张卡预计 ' + intervalLabel(upcoming.schedule.due) + ' 后到期。'
          : '新的到期卡片会在这里出现。', 'cards', link('返回牌组', deck ? deckRoute(deck) : 'cards', 'small'));
      return;
    }
    area.innerHTML = '<article class="surface flashcard"><span class="muted smaller">' + html(card.deck)
      + '</span><p>' + html(card.front) + '</p>'
      + (shown ? '<p class="answer">' + html(card.back) + '</p>' : '') + '</article>';
    if (!shown) {
      area.insertAdjacentHTML('beforeend', action('显示答案', 'flip', 'primary'));
      area.querySelector('button').onclick = () => {
        shown = true;
        render();
        areaFocus();
      };
      return;
    }
    const now = new Date();
    const choices = reviewChoices(card, now);
    area.insertAdjacentHTML('beforeend', '<div class="review-actions">' + grades.map(([grade, label]) =>
      '<button type="button" class="button ' + (grade === 3 ? 'primary' : '') + '" data-rating="' + grade
      + '">' + html(label) + '<small>' + intervalLabel(choices[grade].card.due, now) + '</small></button>').join('') + '</div>');
    for (const button of area.querySelectorAll('[data-rating]')) {
      button.onclick = async () => {
        if (rating) return;
        rating = true;
        for (const control of area.querySelectorAll('button')) control.disabled = true;
        try {
          const next = reviewCard(card, Number(button.dataset.rating));
          await put('cards', next.id, next);
          Object.assign(card, next);
          if (!signal.aborted) {
            cursor++;
            shown = false;
            render();
            areaFocus();
          }
        } catch (error) {
          report(error);
          for (const control of area.querySelectorAll('button')) control.disabled = false;
        } finally { rating = false; }
      };
    }
  }
  function areaFocus() {
    content.querySelector('.study .primary, .study a')?.focus();
  }
  render();
}
