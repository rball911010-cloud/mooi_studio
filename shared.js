/* =========================================================
 * MOOI｜沐意美睫  前台(index.html)與後台(admin.html)共用程式
 * ---------------------------------------------------------
 * 要改設定（時段、緩衝時間、LINE、店址…）只要改最上面的 CONFIG，
 * 前台和後台會一起生效。
 * ========================================================= */
(function (global) {
  'use strict';

  const CONFIG = {
    // 🔗 Supabase 連線設定
    SUPABASE_URL: 'https://tlnodsjkpvupuxlbkuoy.supabase.co',
    SUPABASE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRsbm9kc2prcHZ1cHV4bGJrdW95Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0MTk2NzUsImV4cCI6MjEwMTk5NTY3NX0.czGHw2bokxTWga5wvxKlQdUAogkRZV6PkYmMPaYFPEE',

    // 🟢 LINE 設定
    LIFF_ID: 'Y2011072988-Nzr1UAfi',
    LINE_OA_ID: '@525kfdtx',
    LINE_PUSH_FUNCTION_URL: 'https://tlnodsjkpvupuxlbkuoy.functions.supabase.co/send-line-confirmation',
    // 👉 店家自己的 LINE userId（取得方法：用 LINE 打開預約頁網址後面加 ?debug=1）
    ADMIN_LINE_USER_ID: 'YOUR-ADMIN-LINE-USER-ID',

    // 🏠 店家資訊（填了會帶進客人的行事曆提醒；空白就不顯示）
    SHOP_NAME: 'MOOI 沐意美睫',
    SHOP_ADDRESS: '',

    // ⏰ 時段設定
    DEFAULT_SLOTS: ['9:00', '9:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00'],
    // 每筆預約「前後各留 2 小時」：有人訂 11:00 → 9:30～12:30 不能訂，前一個可訂 9:00、下一個可訂 13:00
    BUFFER_BEFORE_MINUTES: 120,
    BUFFER_AFTER_MINUTES: 120,
    // 客人加入行事曆時，事件長度（分鐘）
    EVENT_DURATION_MINUTES: 120,
    // 預約前幾小時內，客人不能自己修改／取消
    MODIFY_CUTOFF_HOURS: 24,
    // 舊客折扣（0.9 = 9 折）
    RETURNING_DISCOUNT: 0.9
  };

  const SOURCE_LABELS = { line: 'LINE', instagram: 'Instagram', facebook: 'Facebook', direct: '直接連結', referral: '其他連結', admin: '後台新增' };

  const STATUS_INFO = {
    cancelled: { label: '已取消', cls: 'st-cancelled' },
    completed: { label: '已到店完成', cls: 'st-completed' },
    no_show:   { label: '未到', cls: 'st-noshow' }
  };
  function statusInfo(status) {
    return STATUS_INFO[status] || { label: '已預約', cls: 'st-booked' };
  }

  // ---------- 日期（一律用台灣本地時間，不用 toISOString 以免差 8 小時） ----------
  const pad2 = n => String(n).padStart(2, '0');
  function localDateStr(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  function parseDateStr(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function addDays(dateStr, n) {
    const d = parseDateStr(dateStr);
    d.setDate(d.getDate() + n);
    return localDateStr(d);
  }
  function toMinutes(t) {
    const [h, m] = String(t).split(':').map(Number);
    return h * 60 + (m || 0);
  }
  function minutesToTime(min) {
    return `${Math.floor(min / 60)}:${pad2(min % 60)}`;
  }
  function toDateTime(dateStr, timeStr) {
    const d = parseDateStr(dateStr);
    const m = toMinutes(timeStr);
    d.setHours(Math.floor(m / 60), m % 60, 0, 0);
    return d;
  }
  function canModify(dateStr, timeStr) {
    return toDateTime(dateStr, timeStr).getTime() - Date.now() >= CONFIG.MODIFY_CUTOFF_HOURS * 3600 * 1000;
  }
  const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
  function prettyDate(dateStr) {
    const d = parseDateStr(dateStr);
    return `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAYS[d.getDay()]}）`;
  }
  function monthRange(year, month) {
    const days = new Date(year, month + 1, 0).getDate();
    return {
      start: `${year}-${pad2(month + 1)}-01`,
      end: `${year}-${pad2(month + 1)}-${pad2(days)}`,
      days,
      startWeekday: new Date(year, month, 1).getDay()
    };
  }

  // ---------- 時段與重疊判斷 ----------
  function isActive(b) { return !!b && b.status !== 'cancelled'; }

  // newTime 會不會跟 existingTime 的預約撞到（前後各留緩衝）
  function timesConflict(newTime, existingTime) {
    const d = toMinutes(newTime) - toMinutes(existingTime);
    const inExistingWindow = d > -CONFIG.BUFFER_BEFORE_MINUTES && d < CONFIG.BUFFER_AFTER_MINUTES;
    const existingInNewWindow = -d > -CONFIG.BUFFER_BEFORE_MINUTES && -d < CONFIG.BUFFER_AFTER_MINUTES;
    return inExistingWindow || existingInNewWindow;
  }
  function hasConflict(bookings, time, excludeId) {
    return (bookings || []).some(b => isActive(b) && b.id !== excludeId && timesConflict(time, b.booking_time));
  }

  // 後台顯示用：每個時段是「預約本身」、「前置緩衝」還是「服務／後置緩衝」
  function slotRoles(bookings) {
    const roles = {};
    const active = (bookings || []).filter(isActive);
    active.forEach(b => { roles[b.booking_time] = { type: 'booked', booking: b }; });
    active.forEach(b => {
      const t = toMinutes(b.booking_time);
      CONFIG.DEFAULT_SLOTS.forEach(s => {
        if (roles[s] && roles[s].type === 'booked') return;
        const m = toMinutes(s);
        if (m > t && m < t + CONFIG.BUFFER_AFTER_MINUTES) roles[s] = { type: 'after', booking: b };
        else if (!roles[s] && m > t - CONFIG.BUFFER_BEFORE_MINUTES && m < t) roles[s] = { type: 'before', booking: b };
      });
    });
    return roles;
  }

  /**
   * 算出某天可以預約的時段
   * opts: { dateStr, schedules, bookings, excludeId, keepTime, includeClosed, now }
   */
  function computeOpenSlots(opts) {
    const now = opts.now || new Date();
    const todayStr = localDateStr(now);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const schedules = opts.schedules || [];
    return CONFIG.DEFAULT_SLOTS.filter(t => {
      if (opts.keepTime && t === opts.keepTime) return true;
      const sch = schedules.find(s => s.time_slot === t);
      const open = opts.includeClosed || (sch && sch.is_available === true);
      if (!open) return false;
      if (opts.dateStr < todayStr) return false;
      if (opts.dateStr === todayStr && toMinutes(t) <= nowMin) return false;
      return !hasConflict(opts.bookings, t, opts.excludeId);
    });
  }

  // 這天有沒有開放任何時段（區分「公休」和「額滿」）
  function hasAnyOpenSchedule(schedules) {
    return (schedules || []).some(s => s.is_available === true);
  }

  // ---------- 舊客判斷 ----------
  // 曾經「已到店完成」，或過去日期的預約（沒有取消、沒有標未到）→ 算舊客
  function isReturningCustomer(bookings, opts = {}) {
    const today = opts.today || localDateStr();
    return (bookings || []).some(b =>
      b.id !== opts.excludeId &&
      (b.status === 'completed' ||
        (b.status !== 'cancelled' && b.status !== 'no_show' && b.booking_date < today))
    );
  }

  function calcTotal(style, addons, returning) {
    let subtotal = style ? Number(style.price) || 0 : 0;
    (addons || []).forEach(a => { subtotal += Number(a.price) || 0; });
    const total = returning ? Math.round(subtotal * CONFIG.RETURNING_DISCOUNT) : subtotal;
    return { subtotal, total };
  }

  // ---------- 電話 ----------
  function normalizePhone(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (d.startsWith('886')) d = '0' + d.slice(3);
    return d;
  }
  function isValidMobile(raw) {
    return /^09\d{8}$/.test(normalizePhone(raw));
  }
  // 舊資料的電話可能存成 0912-345-678、0912 345 678… 查詢時把常見寫法都帶上
  function phoneVariants(raw) {
    const t = String(raw || '').trim();
    const d = normalizePhone(raw);
    const set = new Set([t, d]);
    if (d.length === 10) {
      set.add(`${d.slice(0, 4)}-${d.slice(4, 7)}-${d.slice(7)}`);
      set.add(`${d.slice(0, 4)}-${d.slice(4)}`);
      set.add(`${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`);
      set.add('+886' + d.slice(1));
      set.add('886' + d.slice(1));
    }
    return [...set].filter(Boolean);
  }

  // ---------- 安全輸出（防 XSS） ----------
  function escapeHtml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---------- 提示訊息與對話框（取代 alert / confirm / prompt） ----------
  let uiReady = false;
  function ensureUi() {
    if (uiReady) return;
    uiReady = true;
    const css = `
      .m-toast-wrap{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:3000;display:flex;flex-direction:column;gap:8px;align-items:center;width:calc(100% - 32px);max-width:420px;pointer-events:none}
      .m-toast{pointer-events:auto;background:#5A4038;color:#fff;padding:12px 18px;border-radius:16px;font-size:14px;font-weight:600;box-shadow:0 12px 28px -12px rgba(0,0,0,.4);animation:mToastIn .2s ease;line-height:1.5;white-space:pre-line}
      .m-toast.success{background:#3E9A7E}.m-toast.error{background:#C9564B}
      @keyframes mToastIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
      .m-dialog-overlay{position:fixed;inset:0;background:rgba(90,64,56,.55);z-index:2500;display:flex;align-items:center;justify-content:center;padding:20px}
      .m-dialog{background:#fff;border-radius:22px;padding:24px 22px 20px;max-width:400px;width:100%;max-height:85vh;overflow-y:auto;box-shadow:0 24px 60px -20px rgba(90,64,56,.5);color:var(--ink,#5A4038);animation:mToastIn .18s ease}
      .m-dialog h4{margin:0 0 10px;font-size:17px}
      .m-dialog .m-dialog-body{font-size:14px;line-height:1.75;color:var(--ink,#5A4038)}
      .m-dialog .m-dialog-body input{width:100%;margin-top:10px;padding:11px 13px;border:2px solid var(--line,#FFDCCF);border-radius:12px;font:inherit;font-size:15px}
      .m-dialog-actions{display:flex;gap:10px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap}
      .m-dialog-actions button{border:none;border-radius:999px;padding:10px 18px;font:inherit;font-weight:700;font-size:14px;cursor:pointer;background:var(--bg-alt,#FFE6DC);color:var(--accent-deep,#C6852E)}
      .m-dialog-actions button.primary{background:linear-gradient(135deg,var(--accent,#E0A458),var(--accent-deep,#C6852E));color:#fff}
      .m-dialog-actions button.danger{background:var(--coral,#FF8177);color:#fff}
      .sr-only{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    `;
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    const wrap = document.createElement('div');
    wrap.className = 'm-toast-wrap';
    wrap.id = 'mToastWrap';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    document.body.appendChild(wrap);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensureUi);
  else ensureUi();

  function toast(message, type = 'info', ms = 3200) {
    ensureUi();
    const el = document.createElement('div');
    el.className = `m-toast ${type}`;
    el.textContent = message;
    document.getElementById('mToastWrap').appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  /**
   * dialog({ title, html, text, input:{placeholder,value,type}, buttons:[{label,value,variant}] })
   * 回傳 Promise：按下的按鈕 value（有 input 時回傳 {value, input}），按 Esc / 背景 → null
   */
  function dialog(opts) {
    ensureUi();
    return new Promise(resolve => {
      const prevFocus = document.activeElement;
      const overlay = document.createElement('div');
      overlay.className = 'm-dialog-overlay';
      const titleId = 'mdlg' + Date.now();
      const buttons = opts.buttons || [{ label: '好', value: true, variant: 'primary' }];
      overlay.innerHTML = `
        <div class="m-dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
          <h4 id="${titleId}">${escapeHtml(opts.title || '')}</h4>
          <div class="m-dialog-body"></div>
          <div class="m-dialog-actions"></div>
        </div>`;
      const body = overlay.querySelector('.m-dialog-body');
      if (opts.html) body.innerHTML = opts.html;
      else if (opts.text) { body.textContent = opts.text; body.style.whiteSpace = 'pre-line'; }
      let input = null;
      if (opts.input) {
        input = document.createElement('input');
        input.type = opts.input.type || 'text';
        input.placeholder = opts.input.placeholder || '';
        input.value = opts.input.value || '';
        input.setAttribute('aria-label', opts.input.label || opts.title || '輸入');
        body.appendChild(input);
      }
      const actions = overlay.querySelector('.m-dialog-actions');
      const close = val => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        if (prevFocus && prevFocus.focus) prevFocus.focus();
        resolve(val);
      };
      buttons.forEach(b => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = b.label;
        if (b.variant) btn.className = b.variant;
        btn.onclick = () => close(input ? (b.value ? { value: b.value, input: input.value } : null) : b.value);
        actions.appendChild(btn);
      });
      const onKey = e => {
        if (e.key === 'Escape') close(null);
        if (e.key === 'Enter' && input && document.activeElement === input) {
          const primary = buttons.find(b => b.variant === 'primary') || buttons[buttons.length - 1];
          close({ value: primary.value, input: input.value });
        }
      };
      document.addEventListener('keydown', onKey);
      overlay.addEventListener('click', e => { if (e.target === overlay) close(null); });
      document.body.appendChild(overlay);
      (input || actions.querySelector('.primary') || actions.querySelector('button')).focus();
    });
  }
  function confirmDialog(title, text, okLabel = '確定', variant = 'primary') {
    return dialog({ title, text, buttons: [{ label: '取消', value: false }, { label: okLabel, value: true, variant }] })
      .then(v => v === true);
  }

  // ---------- 彈窗（頁面上既有的 modal）：開關＋Esc＋焦點 ----------
  const openModals = [];
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = 'flex';
    el._prevFocus = document.activeElement;
    if (!openModals.includes(id)) openModals.push(id);
    const focusable = el.querySelector('button, [href], input, select, textarea');
    if (focusable) setTimeout(() => focusable.focus(), 30);
  }
  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = 'none';
    const i = openModals.indexOf(id);
    if (i >= 0) openModals.splice(i, 1);
    if (el._prevFocus && el._prevFocus.focus) el._prevFocus.focus();
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !openModals.length) return;
    if (document.querySelector('.m-dialog-overlay')) return; // 先關小對話框
    const top = openModals[openModals.length - 1];
    const el = document.getElementById(top);
    if (el && el.dataset.escClose !== 'false') closeModal(top);
  });

  // ---------- 月曆（前台、後台、修改視窗共用） ----------
  /**
   * renderCalendar(gridEl, { year, month, selected, getDay(dateStr) -> {cls,label,clickable,aria}, onSelect })
   */
  function renderCalendar(gridEl, opts) {
    const { start, days, startWeekday } = monthRange(opts.year, opts.month);
    const today = localDateStr();
    let html = '';
    for (let i = 0; i < startWeekday; i++) html += '<div class="calendar-day empty" aria-hidden="true"></div>';
    for (let day = 1; day <= days; day++) {
      const dateStr = start.slice(0, 8) + pad2(day);
      const info = opts.getDay(dateStr) || {};
      let cls = 'calendar-day ' + (info.cls || '');
      if (dateStr === today) cls += ' today';
      if (dateStr === opts.selected) cls += ' selected';
      const aria = `${opts.month + 1}月${day}日 ${info.aria || info.label || ''}${dateStr === opts.selected ? '（已選）' : ''}`;
      html += `<button type="button" class="${cls}" data-date="${dateStr}" ${info.clickable ? '' : 'disabled'} aria-pressed="${dateStr === opts.selected}" aria-label="${escapeHtml(aria)}">
          <span class="day-num">${day}</span>
          <span class="day-status">${escapeHtml(info.label || '')}</span>
        </button>`;
    }
    gridEl.innerHTML = html;
    gridEl.onclick = e => {
      const btn = e.target.closest('button[data-date]');
      if (btn && !btn.disabled) opts.onSelect(btn.dataset.date);
    };
  }
  function monthLabel(year, month) { return `${year} 年 ${month + 1} 月`; }

  // ---------- 加入行事曆 ----------
  function calStamp(d) {
    return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}00Z`;
  }
  function eventTimes(dateStr, timeStr) {
    const start = toDateTime(dateStr, timeStr);
    const end = new Date(start.getTime() + CONFIG.EVENT_DURATION_MINUTES * 60000);
    return { start, end };
  }
  function googleCalendarUrl({ title, dateStr, timeStr, details }) {
    const { start, end } = eventTimes(dateStr, timeStr);
    const p = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${calStamp(start)}/${calStamp(end)}`, details: details || '', ctz: 'Asia/Taipei' });
    if (CONFIG.SHOP_ADDRESS) p.set('location', CONFIG.SHOP_ADDRESS);
    return 'https://calendar.google.com/calendar/render?' + p.toString();
  }
  function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;'); }
  function downloadIcs({ title, dateStr, timeStr, details }) {
    const { start, end } = eventTimes(dateStr, timeStr);
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MOOI//Booking//ZH-TW', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:mooi-${dateStr}-${timeStr.replace(':', '')}-${Date.now()}@mooi`,
      `DTSTAMP:${calStamp(new Date())}`,
      `DTSTART:${calStamp(start)}`,
      `DTEND:${calStamp(end)}`,
      `SUMMARY:${icsEscape(title)}`,
      `DESCRIPTION:${icsEscape(details)}`
    ];
    if (CONFIG.SHOP_ADDRESS) lines.push(`LOCATION:${icsEscape(CONFIG.SHOP_ADDRESS)}`);
    lines.push('BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape('明天' + timeStr + '有美睫預約')}`, 'END:VALARM',
      'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape('2 小時後有美睫預約')}`, 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR');
    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `MOOI-${dateStr}.ics`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- LINE 推播（透過既有的 Edge Function） ----------
  function adminLineConfigured() {
    return !!CONFIG.ADMIN_LINE_USER_ID && CONFIG.ADMIN_LINE_USER_ID !== 'YOUR-ADMIN-LINE-USER-ID';
  }
  function linePush(userId, message) {
    if (!userId || !CONFIG.LINE_PUSH_FUNCTION_URL) return Promise.resolve(false);
    return fetch(CONFIG.LINE_PUSH_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, message })
    }).then(r => r.ok).catch(e => { console.warn('LINE 推播失敗：', e); return false; });
  }

  function createSupabase() {
    return global.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY);
  }

  global.Mooi = {
    CONFIG, SOURCE_LABELS, statusInfo,
    pad2, localDateStr, parseDateStr, addDays, toMinutes, minutesToTime, toDateTime, canModify, prettyDate, monthRange, monthLabel,
    isActive, timesConflict, hasConflict, slotRoles, computeOpenSlots, hasAnyOpenSchedule,
    isReturningCustomer, calcTotal,
    normalizePhone, isValidMobile, phoneVariants,
    escapeHtml, toast, dialog, confirmDialog, openModal, closeModal,
    renderCalendar, googleCalendarUrl, downloadIcs,
    adminLineConfigured, linePush, createSupabase
  };
})(window);
