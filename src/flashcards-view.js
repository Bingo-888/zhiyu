import {
  action, empty, heading, html, icon, iconButton, link, modal, notice, options,
  progressBar, report, searchField,
} from './ui.js';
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

function deckCard(name, items) {
  const due = dueCards(items).length;
  const total = items.length;
  const share = total ? Math.round((due / total) * 100) : 0;
  return '<article class="deck surface interactive"><div class="deck-head">'
    + '<span class="tile">' + icon('cards') + '</span>'
    + '<div class="deck-title"><h2>' + html(name) + '</h2><p>共 ' + total + ' 张卡片</p></div>'
    + '<span class="due-ring" style="--due: ' + share + '%" role="img" aria-label="'
    + html(name + '：' + due + ' 张到期，共 ' + total + ' 张') + '"><span>' + due + '</span></span>'
    + '</div><p class="deck-caption">' + (due ? due + ' 张到期' : '没有到期的卡片') + '</p>'
    + '<div class="deck-actions">' + link('查看卡片', deckRoute(name), 'small')
    + link('开始复习', studyRoute(name), 'small soft') + '</div></article>';
}

export function cardsView(content, state, refresh, deck) {
  const displayed = deck ? state.cards.filter(card => card.deck === deck) : state.cards;
  const due = dueCards(displayed).length;
  const controls = (due ? link('复习到期卡片', studyRoute(deck), 'primary', 'clock') : '')
    + action('导入 Anki', 'anki-import', 'small', 'upload')
    + action('导出', 'anki-export', 'small', 'download')
    + action('新建卡片', 'new-card', due ? '' : 'primary', 'plus');
  const detail = due + ' 张到期 · 共 ' + displayed.length + ' 张卡片';
  let body = '';
  if (!displayed.length) {
    body = empty('还没有抽认卡', '新建问答卡，或从 Anki 导入牌组。', 'cards');
  } else if (!deck) {
    body = '<div class="deck-grid">' + groups(displayed)
      .map(name => deckCard(name, displayed.filter(card => card.deck === name))).join('') + '</div>';
  } else {
    body = '<section class="section">' + searchField('搜索问答卡', '搜索正面或背面') + '</section>'
      + '<div class="surface list" data-list></div>';
  }
  content.innerHTML = '<div class="page">'
    + heading(deck || '抽认卡', detail, (deck ? link('所有牌组', 'cards', 'small') : '') + controls)
    + body + '</div>';
  content.querySelector('[data-command=new-card]').onclick = () => cardEditor(state, refresh, null, deck);
  content.querySelector('[data-command=anki-export]').onclick = () => modal('导出抽认卡',
    '<label>文件格式<select name="format"><option value="apkg">Anki 牌组包 (.apkg)</option>'
    + '<option value="tsv">Anki 制表符文本 (.tsv)</option></select></label>'
    + '<p class="muted smaller">将导出当前范围内的 ' + displayed.length + ' 张卡片。</p>',
    '导出', values => exportCards(displayed, values.get('format')));
  if (!displayed.length) return;
  if (!deck) return;
  const output = content.querySelector('[data-list]');
  const search = content.querySelector('input[type=search]');
  function renderRows() {
    const searchTerm = search.value.toLocaleLowerCase().trim();
    const selected = displayed.filter(card => (card.front + ' ' + card.back).toLocaleLowerCase().includes(searchTerm));
    output.innerHTML = selected.length ? selected.map(card =>
      '<div class="row"><button class="row-title" type="button" data-edit="' + html(card.id)
      + '"><strong>' + html(card.front) + '</strong><small>' + (card.suspended ? '已暂停'
        : '到期 ' + new Date(card.schedule.due).toLocaleDateString('zh-CN')) + '</small></button>'
      + iconButton('删除 ' + card.front, 'trash', 'data-delete="' + html(card.id) + '"')
      + '</div>').join('')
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
    const progress = snapshot.length ? Math.round((cursor / snapshot.length) * 100) : 0;
    let body;
    if (!card) {
      const upcoming = state.cards.filter(item => !item.suspended && (!deck || item.deck === deck)).filter(item => {
        const due = new Date(item.schedule.due);
        return due > new Date() && due.getTime() - Date.now() < day;
      }).sort((a, b) => new Date(a.schedule.due) - new Date(b.schedule.due))[0];
      body = empty(snapshot.length ? '本轮复习完成' : '没有到期的卡片',
        upcoming ? '下一张卡预计 ' + intervalLabel(upcoming.schedule.due) + ' 后到期。'
          : '新的到期卡片会在这里出现。', 'cards', link('返回牌组', deck ? deckRoute(deck) : 'cards', 'small'));
    } else {
      body = '<div class="study-progress"><span>已完成 ' + cursor + ' / ' + snapshot.length + '</span>'
        + progressBar(progress, '本轮复习进度') + '</div>'
        + '<article class="surface flashcard"><span class="deck-label">' + html(card.deck) + '</span>'
        + '<p class="question">' + html(card.front) + '</p>'
        + (shown ? '<p class="answer">' + html(card.back) + '</p>' : '') + '</article>';
      if (!shown) {
        body += action('显示答案', 'flip', 'primary');
      } else {
        const now = new Date();
        const choices = reviewChoices(card, now);
        body += '<div class="review-actions">' + grades.map(([grade, label]) =>
          '<button type="button" class="button ' + (grade === 3 ? 'primary' : '') + '" data-rating="' + grade
          + '">' + html(label) + '<small>' + intervalLabel(choices[grade].card.due, now) + '</small></button>').join('')
          + '</div>';
      }
    }
    content.innerHTML = '<div class="page study-page">'
      + heading(deck || '复习抽认卡', snapshot.length ? '本轮共 ' + snapshot.length + ' 张卡片' : '',
        link('返回牌组', deck ? deckRoute(deck) : 'cards', 'small'))
      + (card ? '<div class="study">' + body + '</div>' : body) + '</div>';
    if (!card) return;
    if (!shown) {
      content.querySelector('[data-command=flip]').onclick = () => {
        shown = true;
        render();
        areaFocus();
      };
      return;
    }
    for (const button of content.querySelectorAll('[data-rating]')) {
      button.onclick = async () => {
        if (rating) return;
        rating = true;
        for (const control of content.querySelectorAll('.study button')) control.disabled = true;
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
          for (const control of content.querySelectorAll('.study button')) control.disabled = false;
        } finally { rating = false; }
      };
    }
  }
  function areaFocus() {
    content.querySelector('.study .primary, .study a')?.focus();
  }
  render();
}
