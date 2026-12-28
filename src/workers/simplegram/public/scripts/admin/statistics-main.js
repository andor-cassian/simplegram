// Страница «Statistics» (docs/specs/statistics.md): дни → день → вызов. Только чтение.

import { statisticsEn as texts } from '../../i18n/statistics-en.js';
import { loadUser } from '../account-api.js';
import { setupSignOut, showUser } from '../account-header.js';
import { applyTexts } from '../chat-view.js';
import { setupLetteringToggle } from '../lettering.js';
import { setupThemeToggle } from '../theme.js';
import { createLoader, showOneOf } from './list-views.js';
import { loadCall, loadCalls, loadDay, loadDays } from './statistics-api.js';
import {
  renderCall,
  renderCallHead,
  renderDay,
  renderDayHead,
  renderDays,
} from './statistics-view.js';

const byId = (id) => document.getElementById(id);
const load = createLoader();
const showView = (name, options) => showOneOf(['days', 'day', 'call'], name, options);

let dailyLimit = 0;
let openedDay = null;
// Загруженный день: итоги, вызовы, nextCursor. null — ещё не загружен.
let dayBody = null;
let openedCall = null;

async function refreshDays() {
  const result = await load('days', loadDays);
  if (!result) return;
  dailyLimit = result.body.dailyLimitNeurons;
  renderDays(result.body, texts, openDay);
}

const showDay = () => renderDay(dayBody, texts, openCall);

async function refreshDay() {
  dayBody = null;
  showDay();
  const result = await load('day', () => loadDay(openedDay.day));
  if (!result) return;
  dayBody = result.body;
  showDay();
}

function openDay(day) {
  openedDay = day;
  renderDayHead(day, dailyLimit, texts);
  showView('day');
  return refreshDay();
}

async function loadMoreCalls({ currentTarget }) {
  const shown = dayBody;
  currentTarget.disabled = true;
  const result = await loadCalls(openedDay.day, shown.nextCursor);
  currentTarget.disabled = false;
  if (result.status === 'denied') window.location.replace('/');
  // Пока страница загружалась, открыт другой день.
  if (shown !== dayBody) return;
  byId('calls-status').textContent = result.status === 'ok' ? '' : texts.loadFailed;
  if (result.status !== 'ok') return;
  const { calls, nextCursor } = result.body;
  dayBody = { ...dayBody, calls: [...dayBody.calls, ...calls], nextCursor };
  showDay();
}

async function refreshCall() {
  renderCall(null, texts);
  // У вызова эмбеддингов текста нет: он лежит в документе (docs/specs/manage-documents.md, FR-246).
  // Поиск по документам показан в вызове ответа (FR-262).
  const noText = { embed: texts.documentCall, search: texts.searchCall }[openedCall.kind];
  byId('call-gone').textContent = noText ?? texts.callGone;
  const result = await load('call', () =>
    noText ? { status: 'notFound' } : loadCall(openedCall.id),
  );
  if (!result) return;
  if (result.status === 'notFound') renderCall(null, texts, { isGone: true });
  else renderCall(result.body, texts);
}

function openCall(call) {
  openedCall = call;
  renderCallHead(call, texts);
  showView('call');
  return refreshCall();
}

// Возврат ко дню не загружает его заново: список и место в нём те же.
function backToDay() {
  showView('day');
}

function backToDays() {
  byId('calls-status').textContent = '';
  showView('days');
  return refreshDays();
}

// Шапка: сбой её загрузки не мешает странице.
async function loadAccount() {
  const result = await loadUser();
  if (result.status === 'ok') showUser(result.user);
}

applyTexts(document, texts);
setupThemeToggle(byId('theme-toggle'), texts);
setupLetteringToggle(byId('lettering-toggle'), texts);
setupSignOut();

byId('days-retry').addEventListener('click', refreshDays);
byId('day-retry').addEventListener('click', refreshDay);
byId('call-retry').addEventListener('click', refreshCall);
byId('calls-more').addEventListener('click', loadMoreCalls);
byId('day-back').addEventListener('click', backToDays);
byId('call-back').addEventListener('click', backToDay);

showView('days', { focus: false });
loadAccount();
refreshDays();
