// ============================================================
// みんなの実績 — メインアプリケーション
// v2.0：1日3患者構造対応 / サンクス修正 / 深掘り症例タブ追加
// ============================================================

let __bundle = null;    // 中継APIから取得したシート束 { "<id>|<name>": [[...]] }
let __readAt = {};      // 中継APIが各シートを実際に読んだ時刻(ms) { "<id>|<name>": 1726...  }（2026-09-14）

// ヒーローの「売上データ更新」＝分析シート「日次達成」タブの見出しにある更新時刻（構築GASが日計表から集計した時刻。
// 2026-09-17: 8〜22時台は毎時更新）。見出しに時刻が無い旧形式なら、中継APIがシートを読んだ時刻で代用。
function renderDataFresh() {
  const el = document.getElementById('dataFresh');
  if (!el) return;
  const title = (kpiDaily && kpiDaily[0] && kpiDaily[0][0]) ? String(kpiDaily[0][0]) : '';
  const m = title.match(/更新\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (m) { el.textContent = `📡 売上データ更新 ${m[1]}/${m[2]} ${m[3].padStart(2, '0')}:${m[4]}`; return; }
  const ts = Object.values(__readAt || {}).map(Number).filter(n => n > 0);
  if (!ts.length) { el.textContent = ''; return; }
  const oldest = new Date(Math.min.apply(null, ts));
  const hh = String(oldest.getHours()).padStart(2, '0'), mm = String(oldest.getMinutes()).padStart(2, '0');
  el.textContent = `📡 データ取得 ${oldest.getMonth() + 1}/${oldest.getDate()} ${hh}:${mm}`;
}
let caseRecords = [];   // 患者単位（1日報3患者を展開）
let dailyRecords = [];  // 日報単位（喜びの声・症状カテゴリ集計用）
let thanksData = [];
let deepDiveData = [];
let activeCategory = 'all';

// ── Google Sign-In（ID token 方式：機密スコープ不要＝未確認アプリ警告なし）──
// 認証は「Googleでログイン」の ID 確認のみ。スプレッドシートの読み取りは
// Apps Script ウェブアプリ経由で行い、ブラウザには spreadsheets 権限を要求しない。
window.onload = function () {
  if (!CONFIG.GOOGLE_CLIENT_ID || CONFIG.GOOGLE_CLIENT_ID.indexOf('YOUR_') === 0) {
    showLoginError('config.js の GOOGLE_CLIENT_ID を設定してください');
    return;
  }
  if (!CONFIG.APPS_SCRIPT_URL || CONFIG.APPS_SCRIPT_URL.indexOf('YOUR_') === 0) {
    showLoginError('config.js の APPS_SCRIPT_URL を設定してください');
    return;
  }

  google.accounts.id.initialize({
    client_id: CONFIG.GOOGLE_CLIENT_ID,
    callback: handleCredential,
    auto_select: false,
  });
  google.accounts.id.renderButton(
    document.getElementById('googleSignInBtn'),
    { theme: 'outline', size: 'large', type: 'standard', text: 'signin_with', shape: 'pill', locale: 'ja' }
  );

  // Tab switching
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
      document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
      document.getElementById(tab.dataset.tab).classList.add('active');
      tab.classList.add('active');
      logView(tab.textContent.trim());   // アクセス解析（2026-08-26）
    });
  });

  // Search listeners（該当タブが無い場合はスキップ）
  const csEl = document.getElementById('caseSearch');
  if (csEl) csEl.addEventListener('input', filterCases);
  const tsEl = document.getElementById('thanksSearch');
  if (tsEl) tsEl.addEventListener('input', filterThanks);
  const tpEl = document.getElementById('thanksPeriod');
  if (tpEl) tpEl.addEventListener('change', filterThanks);
  const ddPeriod = document.getElementById('deepDivePeriod');
  if (ddPeriod) ddPeriod.addEventListener('change', renderDeepDive);
};

// JWT（ID token）のペイロードをデコード（署名検証はサーバー側で実施）
function decodeJwt(token) {
  try {
    const part = token.split('.')[1];
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(b64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')
    );
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

async function handleCredential(response) {
  const credential = response && response.credential;
  if (!credential) {
    showLoginError('ログインに失敗しました。もう一度お試しください。');
    return;
  }

  // クライアント側の早期チェック（正式な検証は Apps Script 側で実施）
  // 2026-08-27: seichiku.org ドメインに加えて個人Gmailホワイトリスト（ALLOWED_EMAILS）を許可
  const claims = decodeJwt(credential);
  if (claims && CONFIG.ALLOWED_DOMAINS.length > 0) {
    const email = (claims.email || '').toLowerCase();
    const domain = email.split('@')[1];
    const whitelisted = (CONFIG.ALLOWED_EMAILS || []).map(e => e.toLowerCase()).includes(email);
    if (!CONFIG.ALLOWED_DOMAINS.includes(domain) && !whitelisted) {
      showLoginError(`このアカウント（${claims.email || ''}）ではログインできません。@seichiku.org アカウントか、登録済みの個人Gmailを使用してください。`);
      google.accounts.id.disableAutoSelect();
      return;
    }
  }

  window.__me = { email: (claims && claims.email) || '', name: (claims && claims.name) || '' };   // アクセス解析用（2026-08-26）

  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('mainApp').style.display = 'block';
  document.getElementById('userInfo').innerHTML = `
    <img src="${(claims && claims.picture) || ''}" alt="" class="user-avatar">
    <span class="user-name">${escHtml((claims && claims.name) || '')}</span>
    <button class="logout-btn" onclick="logout()">ログアウト</button>
  `;

  await loadAllData(credential);
}

function logout() {
  google.accounts.id.disableAutoSelect();
  __bundle = null;
  caseRecords = []; dailyRecords = []; thanksData = []; deepDiveData = [];
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('mainApp').style.display = 'none';
}

function showLoginError(msg) {
  const el = document.getElementById('loginError');
  el.textContent = msg;
  el.style.display = 'block';
}

// ── Data Loading ──
// Apps Script ウェブアプリに ID token を渡し、必要な全シートを一括取得する。
// Content-Type を text/plain にすることで CORS プリフライト（OPTIONS）を回避する。
async function loadAllData(credential) {
  const loading = document.getElementById('loadingIndicator');
  loading.style.display = 'flex';
  hideGlobalError();

  try {
    // 2026-10-02: 中継API側の処理は成功しているのに、Google側で応答の受け渡しに一時的に失敗することがある
    // （エラー応答、または動作確認用のGET応答＝sheets無しにすり替わる）。少し待って最大3回まで自動で取り直す。
    let data = null, lastErr = null;
    for (let attempt = 0; attempt < 3 && !data; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1500));
      try {
        const res = await fetch(CONFIG.APPS_SCRIPT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: credential,
        });
        if (!res.ok) throw new Error('サーバーへの接続に失敗しました');
        const d = await res.json();
        if (d && d.ok && !d.sheets) throw new Error('サーバーからデータを受け取れませんでした');
        data = d;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!data && lastErr) throw lastErr;

    if (!data || !data.ok) {
      const code = data && data.error;
      if (code === 'domain_forbidden' || code === 'aud_mismatch' ||
          code === 'invalid_token' || code === 'email_unverified') {
        // 認証系エラー：ログイン画面へ戻す
        document.getElementById('mainApp').style.display = 'none';
        document.getElementById('loginScreen').style.display = 'flex';
        showLoginError('ログインが確認できませんでした。@seichiku.org アカウントか登録済みGmailで再度お試しください。');
        google.accounts.id.disableAutoSelect();
        return;
      }
      throw new Error(code || 'データの取得に失敗しました');
    }

    __bundle = data.sheets || {};
    __readAt = data.readAt || {};

    // 2026-08-28: loadCaseData（旧日報）は廃止＝中継APIから旧日報3シートを外し高速化
    await Promise.all([loadKpiData(), loadPersonalRanking(), loadRankGrid(), loadGmqf(), loadKahanki()]);
    renderDataFresh();   // 売上データの更新時刻（日次達成タブの見出しから。信頼性の可視化 2026-09-14）
    renderKpi();
    renderPersonalRanking();
    renderGmqf();
    renderKahanki();
    logView('チーム実績');   // 初期表示タブもアクセスログに記録（2026-08-26）
  } catch (err) {
    console.error('Data loading error:', err);
    // 2026-08-19: コンソールだけでなく画面にも失敗を出す（無言の真っ白画面を防ぐ）
    showGlobalError('データの読み込みに失敗しました：' + ((err && err.message) || err));
  } finally {
    loading.style.display = 'none';
  }
}

// ── アクセス解析: タブ閲覧を中継APIへ送信（fire-and-forget・失敗しても無害 2026-08-26）──
function logView(tabName) {
  try {
    if (!window.__me || !window.__me.email) return;
    navigator.sendBeacon(CONFIG.APPS_SCRIPT_URL,
      JSON.stringify({ v: 1, tab: tabName, email: __me.email, name: __me.name }));
  } catch (e) { /* 解析はベストエフォート */ }
}

// ── 読み込み失敗の画面表示（再読み込みボタン付き） ──
function showGlobalError(msg) {
  const el = document.getElementById('globalError');
  if (!el) return;
  el.style.display = 'block';
  el.innerHTML = `
    <div style="border:1px solid #e07070;background:#fdf1f1;color:#8a2f2f;padding:14px 16px;border-radius:10px;font-size:14px;line-height:1.7;">
      ⚠️ ${escHtml(msg)}<br>
      通信状況を確認して再試行してください。直らない場合は竹中さんへ「みんなの実績が読み込みエラー」と一報を。
      <button onclick="location.reload()" style="display:block;margin-top:10px;padding:8px 18px;border-radius:8px;border:1px solid #8a2f2f;background:#fff;color:#8a2f2f;font-weight:600;cursor:pointer;">再読み込み</button>
    </div>`;
}
function hideGlobalError() {
  const el = document.getElementById('globalError');
  if (el) { el.style.display = 'none'; el.innerHTML = ''; }
}

// 中継APIから取得済みの束（__bundle）からシートを返す（旧: Sheets API 直接読み）。
// 読み取り失敗（アクセス不可）は null で返るので、その場合は例外にして
// 呼び出し側の try/catch（「共有してください」表示）に委ねる。range は互換のため受けるが未使用。
async function fetchSheet(spreadsheetId, sheetName, range) {
  const key = spreadsheetId + '|' + sheetName;
  const v = __bundle ? __bundle[key] : undefined;
  if (v == null) throw new Error('シートを取得できませんでした: ' + sheetName);
  return v;
}

// ── 日報データ読み込み（1日3患者を展開） ──
async function loadCaseData() {
  const cfg = CONFIG.SHEETS.DAILY_REPORT;
  const rows = await fetchSheet(CONFIG.SPREADSHEET_ID, cfg.name, cfg.range);

  if (rows.length <= 1) {
    caseRecords = [];
    dailyRecords = [];
    if (document.getElementById('caseGrid')) initCases();
    return;
  }

  const dataRows = rows.slice(1);
  const c = cfg.columns;

  caseRecords = [];
  dailyRecords = [];

  dataRows.forEach(row => {
    const base = {
      timestamp: row[c.timestamp] || '',
      date: row[c.date] || '',
      staff: row[c.staffName] || '',
      clinic: row[c.clinic] || '',
      role: row[c.role] || '',
      category: row[c.symptomCategory] || '未分類',
      joyVoice: row[c.joyVoice] || '',
      closingCount: row[c.closingCount] || '',
    };

    // 1日報1レコード
    if (base.staff) {
      dailyRecords.push(base);
    }

    // 深掘り対象マーカーをパース（チェックボックスの選択値が「患者①, 患者③」のように来る）
    const mark = String(row[c.deepDiveMark] || '');
    const isP1Deep = mark.includes('患者①');
    const isP2Deep = mark.includes('患者②');
    const isP3Deep = mark.includes('患者③');

    // 3患者を展開
    const patients = [
      { idx: 1, name: row[c.p1Name], treatment: row[c.p1Treatment], reaction: row[c.p1Reaction], hypothesis: row[c.p1Hypothesis], nextNote: row[c.p1NextNote], isDeepDive: isP1Deep },
      { idx: 2, name: row[c.p2Name], treatment: row[c.p2Treatment], reaction: row[c.p2Reaction], hypothesis: row[c.p2Hypothesis], nextNote: row[c.p2NextNote], isDeepDive: isP2Deep },
      { idx: 3, name: row[c.p3Name], treatment: row[c.p3Treatment], reaction: row[c.p3Reaction], hypothesis: row[c.p3Hypothesis], nextNote: row[c.p3NextNote], isDeepDive: isP3Deep },
    ];

    patients.forEach(p => {
      if (p.name && p.name.trim() !== '') {
        caseRecords.push({
          ...base,
          patientIdx: p.idx,
          patientName: p.name,
          treatment: p.treatment || '',
          reaction: p.reaction || '',
          hypothesis: p.hypothesis || '',
          nextNote: p.nextNote || '',
          isDeepDive: p.isDeepDive,
        });
      }
    });
  });

  // 日付降順
  caseRecords.sort((a, b) => (b.timestamp || b.date || '').localeCompare(a.timestamp || a.date || ''));
  dailyRecords.sort((a, b) => (b.timestamp || b.date || '').localeCompare(a.timestamp || a.date || ''));

  // 症例/喜びの声タブは非表示のため、要素がある時だけ描画
  if (document.getElementById('caseGrid')) initCases();
  if (document.getElementById('staffRanking')) initRankings();
}

// ── サンクスデータ読み込み（pt対応） ──
async function loadThanksData() {
  const cfg = CONFIG.SHEETS.THANKS;
  try {
    const rows = await fetchSheet(CONFIG.SPREADSHEET_ID, cfg.name, cfg.range);
    if (rows.length <= 1) {
      thanksData = [];
      initThanks();
      return;
    }

    const dataRows = rows.slice(1);
    const c = cfg.columns;

    thanksData = dataRows
      .filter(row => row[c.from] && row[c.to])
      .map(row => ({
        date: row[c.timestamp] || '',
        from: row[c.from] || '',
        to: row[c.to] || '',
        points: parsePoints(row[c.points]),
        message: row[c.message] || '',
      }))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    initThanks();
  } catch (err) {
    console.warn('サンクスデータの読み込みをスキップ:', err.message);
    thanksData = [];
    initThanks();
  }
}

function parsePoints(raw) {
  if (!raw) return 0;
  const m = String(raw).match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

// ── 深掘り3名データ読み込み ──
async function loadDeepDiveData() {
  const cfg = CONFIG.SHEETS.DEEP_DIVE;
  try {
    const rows = await fetchSheet(CONFIG.SPREADSHEET_ID, cfg.name, cfg.range);
    if (rows.length <= 1) {
      deepDiveData = [];
      initDeepDive();
      return;
    }

    const dataRows = rows.slice(1);
    const c = cfg.columns;

    // スタッフ × 月 で最新の宣言を取得
    const latestByStaffMonth = {};
    dataRows.forEach(row => {
      const ts = row[c.timestamp] || '';
      const staff = row[c.staffName] || '';
      const clinic = row[c.clinic] || '';
      const month = (row[c.date] || ts).substring(0, 7); // YYYY-MM or YYYY/MM
      const dd1 = (row[c.deepDive1] || '').trim();
      const dd2 = (row[c.deepDive2] || '').trim();
      const dd3 = (row[c.deepDive3] || '').trim();

      // 3名のいずれかが入力されていれば「宣言レコード」とみなす
      if (!staff || !month || (!dd1 && !dd2 && !dd3)) return;

      const key = `${staff}__${month}`;
      const cur = latestByStaffMonth[key];
      if (!cur || ts > cur.timestamp) {
        latestByStaffMonth[key] = { timestamp: ts, staff, clinic, month, patients: [dd1, dd2, dd3].filter(Boolean) };
      }
    });

    deepDiveData = Object.values(latestByStaffMonth);
    initDeepDive();
  } catch (err) {
    console.warn('深掘りデータの読み込みをスキップ:', err.message);
    deepDiveData = [];
    initDeepDive();
  }
}

// ── 症例実績 ──
function initCases() {
  const categories = [...new Set(caseRecords.map(c => c.category))].filter(Boolean).sort();
  const chipsEl = document.getElementById('categoryChips');

  chipsEl.innerHTML = `<button class="chip active" data-cat="all">すべて</button>` +
    categories.map(c => `<button class="chip" data-cat="${escAttr(c)}">${escHtml(c)}</button>`).join('');

  chipsEl.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      activeCategory = chip.dataset.cat;
      chipsEl.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      filterCases();
    });
  });

  filterCases();
}

function filterCases() {
  const query = document.getElementById('caseSearch').value.toLowerCase();
  const filtered = caseRecords.filter(c => {
    const matchCat = activeCategory === 'all' || c.category === activeCategory;
    const matchQ = !query ||
      (c.patientName || '').toLowerCase().includes(query) ||
      (c.staff || '').toLowerCase().includes(query) ||
      (c.clinic || '').toLowerCase().includes(query) ||
      (c.treatment || '').toLowerCase().includes(query) ||
      (c.reaction || '').toLowerCase().includes(query) ||
      (c.hypothesis || '').toLowerCase().includes(query) ||
      (c.joyVoice || '').toLowerCase().includes(query) ||
      (c.category || '').toLowerCase().includes(query);
    return matchCat && matchQ;
  });

  document.getElementById('resultCount').textContent = `${filtered.length} 件の症例`;
  const grid = document.getElementById('caseGrid');
  const empty = document.getElementById('caseEmpty');

  if (filtered.length === 0) {
    grid.innerHTML = '';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  grid.innerHTML = filtered.map(c => caseCardHtml(c)).join('');
}

function caseCardHtml(c) {
  const joyHtml = c.joyVoice ? `
    <div class="joy-voice">
      <div class="joy-label">💝 患者さまの喜びの声</div>
      <p>${escHtml(c.joyVoice)}</p>
    </div>` : '';

  return `
    <div class="case-card">
      <div class="case-head">
        <span class="category-badge">${escHtml(c.category)}</span>
        <span class="case-meta">${escHtml(c.date)} ｜ ${escHtml(c.staff)}（${escHtml(c.clinic)}）</span>
      </div>
      <h3 class="case-patient">👤 ${escHtml(c.patientName)}</h3>
      <div class="story">
        ${storyStep('🩹 施術内容', c.treatment)}
        ${storyStep('✨ 反応・結果', c.reaction)}
        ${storyStep('💭 仮説の考察', c.hypothesis)}
        ${storyStep('📝 次回への申し送り', c.nextNote)}
      </div>
      ${joyHtml}
    </div>
  `;
}

function storyStep(label, text) {
  if (!text || !text.trim()) return '';
  return `<div class="story-step"><div class="step-label">${label}</div><div class="step-text">${escHtml(text)}</div></div>`;
}

// ── ランキング ──
function initRankings() {
  // スタッフ別：喜びの声件数（joyVoiceが書かれた日報数）
  const staffCounts = {};
  dailyRecords.forEach(d => {
    if (!d.joyVoice || !d.joyVoice.trim()) return;
    if (!staffCounts[d.staff]) staffCounts[d.staff] = { count: 0, clinic: d.clinic };
    staffCounts[d.staff].count++;
  });
  const staffRank = Object.entries(staffCounts)
    .map(([name, d]) => ({ name, count: d.count, clinic: d.clinic }))
    .sort((a, b) => b.count - a.count);

  document.getElementById('staffRanking').innerHTML = staffRank.length === 0
    ? '<div class="empty-state"><p>データがありません</p></div>'
    : staffRank.map((s, i) => rankItem(i, s.name, s.clinic, s.count, '件')).join('');

  // 院別
  const clinicCounts = {};
  dailyRecords.forEach(d => {
    if (!d.joyVoice || !d.joyVoice.trim()) return;
    clinicCounts[d.clinic] = (clinicCounts[d.clinic] || 0) + 1;
  });
  const clinicRank = Object.entries(clinicCounts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  document.getElementById('clinicRanking').innerHTML = clinicRank.length === 0
    ? '<div class="empty-state"><p>データがありません</p></div>'
    : clinicRank.map((c, i) => rankItem(i, c.name, '', c.count, '件')).join('');
}

function rankItem(i, name, detail, count, unit) {
  return `
    <div class="ranking-item">
      <div class="rank">${i + 1}</div>
      <div class="info">
        <div class="name">${escHtml(name)}</div>
        ${detail ? `<div class="detail">${escHtml(detail)}</div>` : ''}
      </div>
      <div style="text-align:right">
        <div class="count">${count}</div>
        <div class="count-label">${unit}</div>
      </div>
    </div>`;
}

// ── サンクス ──
function initThanks() {
  const periods = [...new Set(thanksData.map(t => {
    const d = (t.date || '').substring(0, 7);
    return d.match(/^\d{4}[-/]\d{2}$/) ? d.replace('/', '-') : null;
  }).filter(Boolean))].sort().reverse();

  const sel = document.getElementById('thanksPeriod');
  sel.innerHTML = '<option value="all">全期間</option>' +
    periods.map(p => {
      const [y, m] = p.split('-');
      return `<option value="${p}">${y}年${parseInt(m)}月</option>`;
    }).join('');

  filterThanks();
}

function filterThanks() {
  const query = document.getElementById('thanksSearch').value.toLowerCase();
  const period = document.getElementById('thanksPeriod').value;

  const filtered = thanksData.filter(t => {
    const tDate = (t.date || '').replace(/\//g, '-');
    const matchP = period === 'all' || tDate.startsWith(period);
    const matchQ = !query ||
      (t.from || '').toLowerCase().includes(query) ||
      (t.to || '').toLowerCase().includes(query) ||
      (t.message || '').toLowerCase().includes(query);
    return matchP && matchQ;
  });

  renderThanksSummary(filtered);
  renderThanksRankings(filtered);

  document.getElementById('thanksGrid').innerHTML = filtered.length === 0
    ? '<div class="empty-state" style="grid-column:1/-1;"><div class="icon">💛</div><p>サンクスデータがありません</p></div>'
    : filtered.map(t => `
    <div class="thanks-card">
      <div class="thanks-header">
        <div class="from-to">${escHtml(t.from)}<span class="arrow">→</span>${escHtml(t.to)}</div>
        <div class="date">${escHtml(t.date)}${t.points ? ` <span class="thanks-pt">${t.points}pt</span>` : ''}</div>
      </div>
      <div class="message">${escHtml(t.message)}</div>
    </div>
  `).join('');
}

function renderThanksSummary(data) {
  const receivePts = {};
  data.forEach(t => { receivePts[t.to] = (receivePts[t.to] || 0) + (t.points || 1); });
  const topReceiver = Object.entries(receivePts).sort((a, b) => b[1] - a[1])[0];
  const totalPts = data.reduce((s, t) => s + (t.points || 0), 0);

  document.getElementById('thanksSummary').innerHTML = `
    <div class="summary-card"><div class="number">${data.length}</div><div class="label">サンクス総数</div></div>
    <div class="summary-card"><div class="number">${totalPts}</div><div class="label">合計pt</div></div>
    <div class="summary-card"><div class="number">${topReceiver ? escHtml(topReceiver[0]) : '-'}</div><div class="label">pt最多受賞者</div></div>
    <div class="summary-card"><div class="number">${topReceiver ? topReceiver[1] : 0}</div><div class="label">最多獲得pt</div></div>
  `;
}

function renderThanksRankings(data) {
  const recvBox = document.getElementById('thanksReceiveRanking');
  const sendBox = document.getElementById('thanksSendRanking');
  if (!recvBox || !sendBox) return;

  const recv = {};
  const send = {};
  data.forEach(t => {
    recv[t.to] = (recv[t.to] || 0) + (t.points || 1);
    send[t.from] = (send[t.from] || 0) + (t.points || 1);
  });

  const recvRank = Object.entries(recv).map(([name, pt]) => ({ name, pt })).sort((a, b) => b.pt - a.pt);
  const sendRank = Object.entries(send).map(([name, pt]) => ({ name, pt })).sort((a, b) => b.pt - a.pt);

  recvBox.innerHTML = recvRank.length === 0
    ? '<div class="empty-state"><p>データがありません</p></div>'
    : recvRank.map((r, i) => rankItem(i, r.name, '', r.pt, 'pt')).join('');

  sendBox.innerHTML = sendRank.length === 0
    ? '<div class="empty-state"><p>データがありません</p></div>'
    : sendRank.map((r, i) => rankItem(i, r.name, '', r.pt, 'pt')).join('');
}

// ── 深掘り症例 ──
function initDeepDive() {
  const ddBox = document.getElementById('deepDive');
  if (!ddBox) return;

  const periods = [...new Set(deepDiveData.map(d => d.month).filter(Boolean))].sort().reverse();
  const sel = document.getElementById('deepDivePeriod');
  if (sel) {
    const cur = periods[0] || '';
    sel.innerHTML = periods.length === 0
      ? '<option value="">月のデータなし</option>'
      : periods.map(p => {
          const [y, m] = p.split(/[-/]/);
          return `<option value="${p}">${y}年${parseInt(m)}月</option>`;
        }).join('');
    if (cur) sel.value = cur;
  }

  renderDeepDive();
}

function renderDeepDive() {
  const sel = document.getElementById('deepDivePeriod');
  const period = sel ? sel.value : '';
  const grid = document.getElementById('deepDiveGrid');
  if (!grid) return;

  if (!period || deepDiveData.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div class="icon">🎯</div>
        <p>深掘り3名の宣言データがまだありません。<br>
        プライムタスクフォームの「今月の深掘り3名（初回・変更時のみ）」を入力してください。</p>
      </div>`;
    return;
  }

  const monthDecl = deepDiveData.filter(d => d.month === period);

  grid.innerHTML = monthDecl.map(d => {
    // このスタッフの「深掘り対象マーク済み」だけど名前マッチしない記録を別枠で表示
    const markedOrphans = caseRecords.filter(rec => {
      if (rec.staff !== d.staff || !rec.isDeepDive || !rec.patientName) return false;
      const m = rec.patientName;
      return !d.patients.some(p => m.includes(p) || p.includes(m));
    });

    const threads = d.patients.map(pName => {
      // 患者名マッチ OR 深掘り対象マーク済みでマッチするレコード
      const records = caseRecords.filter(rec => {
        if (rec.staff !== d.staff || !rec.patientName) return false;
        const nameMatch = rec.patientName.includes(pName) || pName.includes(rec.patientName);
        return nameMatch;
      });
      const target = 4;
      const achieved = records.length >= target;
      return `
        <div class="deep-patient">
          <div class="deep-patient-head">
            <h4>👤 ${escHtml(pName)}</h4>
            <span class="deep-progress ${achieved ? 'achieved' : ''}">${records.length} / ${target} 回</span>
          </div>
          ${records.length === 0
            ? '<div class="deep-empty">この患者の経過記録がまだありません</div>'
            : `<div class="deep-thread">${records.map(r => `
                <div class="deep-step">
                  <div class="deep-step-date">${escHtml(r.date)}${r.isDeepDive ? ' <span class="deep-mark">✓深掘り対象マーク</span>' : ''}</div>
                  <div class="deep-step-body">
                    ${r.treatment ? `<p><b>施術：</b>${escHtml(r.treatment)}</p>` : ''}
                    ${r.reaction ? `<p><b>反応：</b>${escHtml(r.reaction)}</p>` : ''}
                    ${r.hypothesis ? `<p><b>仮説：</b>${escHtml(r.hypothesis)}</p>` : ''}
                  </div>
                </div>`).join('')}</div>`
          }
        </div>`;
    }).join('');

    const orphanWarn = markedOrphans.length === 0 ? '' : `
      <div class="deep-orphan">
        <b>⚠️ 注意：</b>${markedOrphans.length} 件の「深掘り対象マーク済み」記録が、宣言した3名の名前と一致していません。
        記録された患者名：${markedOrphans.map(r => escHtml(r.patientName)).join('、')}。
        宣言時の表記と日報の表記を統一すると、自動でこのスレッドに合流します。
      </div>`;

    return `
      <div class="deep-staff-card">
        <div class="deep-staff-head">
          <div>
            <h3>🧑‍⚕️ ${escHtml(d.staff)}</h3>
            <div class="meta">${escHtml(d.clinic)}</div>
          </div>
          <div class="deep-month">${escHtml(d.month)}</div>
        </div>
        ${threads}
        ${orphanWarn}
      </div>
    `;
  }).join('');
}

// ── Utility ──
function escHtml(str) {
  if (str === null || str === undefined) return '';
  const d = document.createElement('div');
  d.textContent = String(str);
  return d.innerHTML;
}
function escAttr(str) {
  return escHtml(str).replace(/"/g, '&quot;');
}

// ============================================================
// チーム実績ダッシュボード（サブスク導線・チームファースト）
// ストック=会員名簿/回数券台帳サマリーからライブ取得
// 院予算/個人余剰=7月日計表稼働後に充填（現状は器）
// ============================================================
let kpiMember = null;   // 会員名簿サマリー grid
let kpiKaisu = null;    // 回数券台帳サマリー grid
let kpiAnalysis = null; // 分析シート「分析」タブ grid（院予算ブロック）
let kpiFlow = null;     // 分析シート「フロー（3院）」タブ grid（予約率）
let kpiDaily = null;    // 分析シート「日次達成」タブ grid（院別・毎日の予算達成）
let kpiTactics = null;  // 分析シート「戦術（先行指標）」タブ grid（転換提案/LINE発信/ロープレ）
let kpiAccessError = false;   // ストック(会員/回数券)共有エラー
let kpiFlowError = false;     // 分析シート共有エラー
let kpiMaster = null;         // 顧客マスタ「顧客マスタ」grid（離客フォローリスト用）
let kpiMasterError = false;   // 顧客マスタ共有エラー
let kpiMeibo = null;          // 分析シート「モニタ_患者名簿」（先月来院・今月まだ の名簿。中継APIが当月の離客1列だけ返す 2026-11-04）
let kpiKuchikomi = null;      // 週次効果測定「GBP(3店舗)」grid（口コミ回収の現状 2026-08-22）
let kpiActLog = null;         // 戦術ダッシュボード「行動ログ」grid（提案/LINE/ロープレの実行 2026-08-27）
let kpiPlan = null;           // 各自の育成シート「N月 行動計画」の統合（月間目標と実績合計 2026-11-12）
let kpiPd = null;             // 分析シート「個人日次」grid（日別×院×施術者の実労働h・コマ・個人売上 2026-09-30）

async function loadKpiData() {
  // ストック（会員名簿・回数券台帳）
  try {
    const [m, k] = await Promise.all([
      fetchSheet(CONFIG.KPI.MEMBER_ID, CONFIG.KPI.MEMBER_SHEET, 'A1:F40'),
      fetchSheet(CONFIG.KPI.KAISU_ID, CONFIG.KPI.KAISU_SHEET, 'A1:D20'),
    ]);
    kpiMember = m;
    kpiKaisu = k;
    kpiAccessError = false;
  } catch (err) {
    console.warn('KPIストックデータ読込失敗（共有未設定の可能性）:', err);
    kpiAccessError = true;
  }
  // フロー（分析シート：院予算・予約率・日次達成）
  try {
    const [an, fl, dl] = await Promise.all([
      fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.ANALYSIS_TAB, 'A1:K140'),
      fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.FLOW_TAB, 'A1:E45'),
      fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.DAILY_TAB, 'A1:AI8'),
    ]);
    kpiAnalysis = an;
    kpiFlow = fl;
    kpiDaily = dl;
    kpiFlowError = false;
  } catch (err) {
    console.warn('分析シート読込失敗（共有未設定の可能性）:', err);
    kpiFlowError = true;
  }
  // 戦術（先行指標）：転換提案/LINE発信/ロープレ（取得できなくても他は出す）
  try {
    kpiTactics = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.TACTICS_TAB, 'A1:F8');
  } catch (err) {
    console.warn('戦術(先行指標)読込失敗:', err);
    kpiTactics = null;
  }
  // 顧客マスタ（離客フォローリスト：氏名×院×最終来院日）
  try {
    kpiMaster = await fetchSheet(CONFIG.RIHAN.MASTER_ID, CONFIG.RIHAN.MASTER_SHEET, 'A:N');
    kpiMasterError = false;
  } catch (err) {
    console.warn('顧客マスタ読込失敗（共有未設定の可能性）:', err);
    kpiMaster = null;
    kpiMasterError = true;
  }
  // 先月来院・今月まだ の名簿（取得できなくても他は出す 2026-11-04）
  try {
    kpiMeibo = await fetchSheet(CONFIG.RIHAN.MEIBO_ID, CONFIG.RIHAN.MEIBO_SHEET);
  } catch (err) {
    console.warn('患者名簿(先月来院・今月まだ)読込失敗:', err);
    kpiMeibo = null;
  }
  // 口コミ回収（週次効果測定ダッシュボードGBPタブ：取得できなくても他は出す 2026-08-22）
  try {
    kpiKuchikomi = await fetchSheet(CONFIG.KUCHIKOMI.ID, CONFIG.KUCHIKOMI.SHEET, 'A:I');
  } catch (err) {
    console.warn('口コミ(週次GBP)読込失敗:', err);
    kpiKuchikomi = null;
  }
  // 行動ログ（育成シート「戦術記録」の統合。取得できなくても他は出す 2026-08-27）
  try {
    kpiActLog = await fetchSheet(CONFIG.ACTIONS.TAC_ID, CONFIG.ACTIONS.LOG_SHEET);
  } catch (err) {
    console.warn('行動ログ読込失敗:', err);
    kpiActLog = null;
  }
  // 個人日次（各院ページの日次 稼働率・コマ単価。取得できなくても他は出す 2026-09-30）
  try {
    kpiPd = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.PD_TAB);
  } catch (err) {
    console.warn('個人日次 読込失敗:', err);
    kpiPd = null;
  }
  // 当月の行動計画（各自の育成シート「N月 行動計画」タブを中継APIが統合。取得できなくても他は出す 2026-11-12）
  try {
    kpiPlan = await fetchSheet(CONFIG.ACTIONS.TAC_ID, CONFIG.ACTIONS.PLAN_SHEET);
  } catch (err) {
    console.warn('行動計画 読込失敗:', err);
    kpiPlan = null;
  }
}

function kpiFindRow(grid, val) {
  if (!grid) return null;
  for (const r of grid) { if (r && String(r[0] || '').trim() === val) return r; }
  return null;
}
function kpiNum(s) { return parseInt(String(s == null ? '' : s).replace(/[^0-9\-]/g, ''), 10) || 0; }
function kpiDisp(s) { return (s == null || s === '') ? '—' : String(s); }

// ============================================================
// ペース計算・過去比較ヘルパー
// 「月予算に対して何%か」ではなく「今日までの予定額に乗れているか」を
// 毎日の信号にする。月の途中でも予定通りなら🟢になる。
// ============================================================
function yenFmt(n) { return '¥' + Number(Math.round(n)).toLocaleString('ja-JP'); }
// 2026-10-17 竹中指示: 🟢100以上／🟡80〜99／🔴79以下（従来は🟡90〜99）
function paceBand(p) { return p >= 100 ? 'green' : (p >= 80 ? 'yellow' : 'red'); }
function paceSig(p) { return p >= 100 ? '🟢' : (p >= 80 ? '🟡' : '🔴'); }

// 院の当月ペース情報（実績・今日までの予定額・着地予測・必要日額）
function clinicPace(name) {
  const fBudget = flowMetric('予算');
  const fActual = flowMetric('現在着地');
  const prog = clinicDayProgress(name);
  if (!fBudget || !fActual || !prog || !prog.total) return null;
  const budget = kpiNum(fBudget[name]);
  const actual = kpiNum(fActual[name]);
  if (!budget) return null;
  const perDay = budget / prog.total;
  const paceTarget = Math.round(perDay * prog.elapsed);   // 今日までに積んでいるはずの額
  const pacePct = paceTarget > 0 ? Math.round(actual / paceTarget * 100) : 0;
  const forecast = prog.elapsed > 0 ? Math.round(actual / prog.elapsed * prog.total) : 0;
  const fcPct = Math.round(forecast / budget * 100);
  const remainDays = Math.max(0, prog.total - prog.elapsed);
  const needPerDay = remainDays > 0 ? Math.max(0, Math.ceil((budget - actual) / remainDays)) : 0;
  const gap = actual - paceTarget;                        // ＋なら貯金、−なら巻き返し分
  return { budget, actual, perDay, paceTarget, pacePct, forecast, fcPct, remainDays, needPerDay, gap, elapsed: prog.elapsed, total: prog.total };
}

// 全社（3院合算）のペース情報
function companyPace() {
  const parts = CONFIG.KPI.CLINICS.map(clinicPace).filter(Boolean);
  if (!parts.length) return null;
  const sum = k => parts.reduce((s, p) => s + p[k], 0);
  const budget = sum('budget'), actual = sum('actual'), paceTarget = sum('paceTarget');
  const forecast = sum('forecast'), needPerDay = sum('needPerDay');
  const remainDays = Math.max.apply(null, parts.map(p => p.remainDays));
  return {
    budget, actual, paceTarget, forecast, needPerDay, remainDays,
    gap: actual - paceTarget,
    pacePct: paceTarget > 0 ? Math.round(actual / paceTarget * 100) : 0,
    fcPct: budget > 0 ? Math.round(forecast / budget * 100) : 0,
  };
}

// 損益分岐額（2026-09-17 竹中指示: 3店舗合計 688万円）
// 全社 = CONFIG.KPI.BREAK_EVEN.TOTAL。院別 = CLINICS に設定があればその値、無ければ TOTAL を月予算比で按分（est=true）
function breakEvenCompany() {
  const be = CONFIG.KPI.BREAK_EVEN || {};
  return be.TOTAL > 0 ? be.TOTAL : null;
}
function breakEvenOf(name) {
  const be = CONFIG.KPI.BREAK_EVEN || {};
  const fixed = be.CLINICS && be.CLINICS[name];
  if (fixed > 0) return { v: fixed, est: false };
  if (!(be.TOTAL > 0)) return null;
  const parts = CONFIG.KPI.CLINICS.map(c => ({ c, p: clinicPace(c) })).filter(x => x.p);
  const total = parts.reduce((s, x) => s + x.p.budget, 0);
  const me = parts.find(x => x.c === name);
  if (!total || !me) return null;
  return { v: Math.round(be.TOTAL * me.p.budget / total), est: true };
}

// 'YYYY-MM' キー（offsetMonths ヶ月ずらし）
function ymKey(offsetMonths) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + (offsetMonths || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
// 昨年同月の院実績（history.js の静的アーカイブから）
function clinicLastYear(name) {
  if (typeof HISTORY === 'undefined') return null;
  const m = HISTORY.clinics[ymKey(-12)];
  return (m && m[name] && m[name].total) || null;
}
// 昨年同月の個人実績（院またぎ合算）
function personLastYear(name) {
  if (typeof HISTORY === 'undefined') return null;
  const m = HISTORY.persons[ymKey(-12)];
  return (m && m[name]) || null;
}
// 個人の過去自己ベスト（アーカイブ25ヶ月中の最高月）
function personBest(name) {
  if (typeof HISTORY === 'undefined') return null;
  let best = null;
  Object.keys(HISTORY.persons).forEach(ym => {
    const v = HISTORY.persons[ym][name];
    if (v && (!best || v > best.v)) best = { v: v, ym: ym };
  });
  return best;
}
// 院の日次累積系列（日次達成タブの % × 日割予算 → 診療日ごとの累積）
// → { points:[{x:経過%, y:予算進捗%}], last:{x,y} } / データ不足なら null
function clinicCumSeries(name) {
  if (!kpiDaily) return null;
  const pace = clinicPace(name);
  if (!pace || !pace.total) return null;
  let hi = -1;
  for (let i = 0; i < kpiDaily.length; i++) {
    if (String((kpiDaily[i] || [])[0]).trim() === '院') { hi = i; break; }
  }
  if (hi < 0) return null;
  for (let i = hi + 1; i < kpiDaily.length; i++) {
    const r = kpiDaily[i] || [];
    if (String(r[0] || '').trim() !== name) continue;
    const points = [{ x: 0, y: 0 }];
    let cum = 0, idx = 0;
    for (let d = 1; d <= 31; d++) {
      const v = r[3 + d];
      const s = (v === undefined || v === null) ? '' : String(v).trim();
      if (s === '') continue;
      const p = parseFloat(s.replace(/[^0-9.\-]/g, '')) || 0;
      cum += p / 100 * pace.perDay;
      idx++;
      points.push({ x: idx / pace.total * 100, y: cum / pace.budget * 100 });
    }
    if (points.length < 2) return null;
    return { points, last: points[points.length - 1] };
  }
  return null;
}

// 全社（3院合算）の累積系列。院ごとに休診日が違うため、
// X軸=「予算消化予定率」（その日までに積む予定だった予算÷全社予算）で合成する。
// これなら予算ペース＝ちょうど対角線になる。
function companyCumSeries() {
  if (!kpiDaily) return null;
  const clinics = CONFIG.KPI.CLINICS.map(name => {
    const pace = clinicPace(name);
    if (!pace || !pace.total) return null;
    let hi = -1;
    for (let i = 0; i < kpiDaily.length; i++) {
      if (String((kpiDaily[i] || [])[0]).trim() === '院') { hi = i; break; }
    }
    if (hi < 0) return null;
    for (let i = hi + 1; i < kpiDaily.length; i++) {
      const r = kpiDaily[i] || [];
      if (String(r[0] || '').trim() !== name) continue;
      return { row: r, perDay: pace.perDay };
    }
    return null;
  }).filter(Boolean);
  if (!clinics.length) return null;
  const totalBudget = CONFIG.KPI.CLINICS.reduce((s, n) => {
    const p = clinicPace(n); return s + (p ? p.budget : 0);
  }, 0);
  if (!totalBudget) return null;
  const points = [{ x: 0, y: 0 }];
  let cumActual = 0, cumTarget = 0;
  for (let d = 1; d <= 31; d++) {
    let any = false;
    clinics.forEach(c => {
      const v = c.row[3 + d];
      const s = (v === undefined || v === null) ? '' : String(v).trim();
      if (s === '') return;
      const p = parseFloat(s.replace(/[^0-9.\-]/g, '')) || 0;
      cumActual += p / 100 * c.perDay;
      cumTarget += c.perDay;
      any = true;
    });
    if (any) points.push({ x: cumTarget / totalBudget * 100, y: cumActual / totalBudget * 100 });
  }
  if (points.length < 2) return null;
  return { points, last: points[points.length - 1] };
}

// SVGペースチャート（依存ライブラリなし）
// seriesList: [{name, color, points:[{x,y}], proj:{x,y}|null, endLabel}]
// opts: {refLines:[{y,label,cls}], height}  cls='be' なら損益分岐（赤の点線）
function paceChartSvg(seriesList, opts) {
  opts = opts || {};
  const W = 640, H = opts.height || 330, L = 44, R = 14, T = 14, B = 28;
  const iw = W - L - R, ih = H - T - B;
  let maxY = 108;
  seriesList.forEach(s => {
    s.points.forEach(p => { if (p.y + 6 > maxY) maxY = p.y + 6; });
    if (s.proj && s.proj.y + 6 > maxY) maxY = s.proj.y + 6;
  });
  (opts.refLines || []).forEach(rl => { if (rl.y + 6 > maxY) maxY = rl.y + 6; });
  const px = x => L + x / 100 * iw;
  const py = y => T + ih - (y / maxY) * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="pace-chart" role="img">`;
  // グリッド（縦軸25%刻み）
  for (let g = 25; g <= Math.floor(maxY / 25) * 25; g += 25) {
    svg += `<line x1="${L}" y1="${py(g)}" x2="${W - R}" y2="${py(g)}" class="pc-grid"/>`;
    svg += `<text x="${L - 6}" y="${py(g) + 4}" class="pc-ylabel">${g}%</text>`;
  }
  // 横軸ラベル
  svg += `<text x="${px(0)}" y="${H - 8}" class="pc-xlabel">月初</text>`;
  svg += `<text x="${px(50)}" y="${H - 8}" class="pc-xlabel" text-anchor="middle">月半ば</text>`;
  svg += `<text x="${px(100)}" y="${H - 8}" class="pc-xlabel" text-anchor="end">月末</text>`;
  // 予算ペースの対角線（斜線はこの1本だけ）
  svg += `<line x1="${px(0)}" y1="${py(0)}" x2="${px(100)}" y2="${py(100)}" class="pc-diagonal"/>`;
  svg += `<text x="${px(72)}" y="${py(72) - 8}" class="pc-diagonal-label" text-anchor="middle">予算ペース</text>`;
  // 参照点（損益分岐・昨年着地）＝線は引かず、月末（右端）の到達点に ◀ の目印とラベルだけ置く（2026-09-17 案A）。
  // 着地予測（点線）の先端がこの目印より上か下かで読む。ラベルが近いときは上下にずらす
  const rls = (opts.refLines || []).map(rl => ({ rl, ly: py(rl.y) + 4 })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < rls.length; i++) {
    if (rls[i].ly - rls[i - 1].ly < 15) rls[i].ly = rls[i - 1].ly + 15;
  }
  rls.forEach(o => {
    const rl = o.rl, cls = rl.cls ? ' ' + rl.cls : '', x = px(100), y = py(rl.y);
    svg += `<polygon points="${x + 2},${y} ${x - 9},${y - 6} ${x - 9},${y + 6}" class="pc-refmark${cls}"/>`;
    svg += `<text x="${x - 13}" y="${o.ly}" class="pc-reflabel${cls}" text-anchor="end">${rl.label}</text>`;
  });
  // 系列
  const endLabels = [];
  seriesList.forEach(s => {
    const pts = s.points.map(p => `${px(p.x).toFixed(1)},${py(p.y).toFixed(1)}`).join(' ');
    if (s.proj) {
      const lp = s.points[s.points.length - 1];
      svg += `<line x1="${px(lp.x)}" y1="${py(lp.y)}" x2="${px(s.proj.x)}" y2="${py(s.proj.y)}" class="pc-proj" style="stroke:${s.color}"/>`;
      svg += `<circle cx="${px(s.proj.x)}" cy="${py(s.proj.y)}" r="3.5" fill="none" style="stroke:${s.color}" stroke-width="1.5" stroke-dasharray="2 2"/>`;
    }
    svg += `<polyline points="${pts}" class="pc-line" style="stroke:${s.color}"/>`;
    const lp = s.points[s.points.length - 1];
    svg += `<circle cx="${px(lp.x)}" cy="${py(lp.y)}" r="4.5" style="fill:${s.color}"/>`;
    if (s.endLabel) endLabels.push({ x: lp.x, y: py(lp.y) - 8, label: s.endLabel, color: s.color });
  });
  // 終端ラベルの重なり回避（近いものを上下にずらす）
  endLabels.sort((a, b) => a.y - b.y);
  for (let i = 1; i < endLabels.length; i++) {
    if (endLabels[i].y - endLabels[i - 1].y < 16) endLabels[i].y = endLabels[i - 1].y + 16;
  }
  endLabels.forEach(el2 => {
    const anchor = el2.x > 78 ? 'end' : 'start';
    const dx = el2.x > 78 ? -10 : 10;
    svg += `<text x="${px(el2.x) + dx}" y="${el2.y}" class="pc-endlabel" text-anchor="${anchor}" style="fill:${el2.color}">${el2.label}</text>`;
  });
  svg += '</svg>';
  return svg;
}

const CLINIC_COLORS = { '南砂': '#2f6fed', '塩浜': '#00a58e', '東砂': '#e07a00' };

function renderKpi() {
  renderKpiHero();       // 全社着地予測ヒーロー
  renderKpiPaceChart();  // 3院ペースチャート
  renderKpiBudget();     // 院別ペースカード
  renderKpiPersonalTable(); // 個人予算と売上（全員・個人ランキングタブ 2026-10-27）
  renderKpiFlowTable();  // 当月フロー指標表
  renderKpiLeading();    // 先行指標
  renderKpiStock();      // ストックタブ：サブスク
  renderKpiAcu();        // ストックタブ：鍼灸保険 受診者数（当月実人数・フロー（3院）から 2026-10-17）
  renderKpiSubStaff();   // ストックタブ：サブスク施術者別（当月サブ消化の担当会員数 2026-08-26）
  renderKpiOrder();      // ストックタブ：オーダー回数券
  renderKpiChurn();      // ストックタブ：離脱（サブスク解約・回数券未更新 2026-08-26）
  renderKpiOpt();        // ストックタブ：オプションチケット（施術者別保有 2026-08-21）
  renderClinicPages();   // 各院ページ（個人の日次2指標・今日の行動・今月の状況・フォローリスト・詳細）
}

// ① 全社ヒーロー：着地予測を主役に（「行けるかも」の起点）
function renderKpiHero() {
  const el = document.getElementById('kpiHero');
  if (!el) return;
  if (kpiFlowError || !kpiFlow) {
    el.innerHTML = `<div class="kpi-note">チーム実績を表示するには、分析シートを @seichiku.org に閲覧共有してください。</div>`;
    return;
  }
  const cp = companyPace();
  if (!cp) { el.innerHTML = `<div class="kpi-note">データが溜まると表示されます。</div>`; return; }
  const band = paceBand(cp.pacePct);
  const gapChip = cp.gap >= 0
    ? `<span class="pace-chip plus">貯金 +${yenFmt(cp.gap)}</span>`
    : `<span class="pace-chip minus">巻き返し ${yenFmt(cp.gap)}</span>`;
  // 昨年同月（3院合算）
  const lySum = CONFIG.KPI.CLINICS.reduce((s, c) => s + (clinicLastYear(c) || 0), 0);
  const lyChip = lySum > 0
    ? `<div class="team-hero-item"><span>昨年同月</span><b>${yenFmt(lySum)} → 昨対 ${Math.round(cp.forecast / lySum * 100)}%</b></div>`
    : '';
  const needLine = cp.remainDays === 0
    ? '今月の診療日は終了しました'
    : (cp.actual >= cp.budget
      ? '全社予算 達成済み！このまま上積みを 💪'
      : `予算100%まで 3院合計 <b>1日 ${yenFmt(cp.needPerDay)}</b> ／ 残り${cp.remainDays}診療日`);
  el.innerHTML = `
    <div class="team-hero band-${band}">
      <div class="team-hero-main">
        <div class="team-hero-label">このペースだと全社着地</div>
        <div class="team-hero-value">${yenFmt(cp.forecast)}</div>
        <div class="team-hero-rate">予算比 ${cp.fcPct}%　／　ペース比 ${cp.pacePct}% ${paceSig(cp.pacePct)} ${gapChip}</div>
      </div>
      <div class="team-hero-sub">
        <div class="team-hero-item"><span>当月実績</span><b>${yenFmt(cp.actual)}</b></div>
        <div class="team-hero-item"><span>全社予算</span><b>${yenFmt(cp.budget)}</b></div>
        ${lyChip}
      </div>
      <div class="team-hero-need">${needLine}</div>
    </div>`;
}

// ② 全社ペースチャート（3店舗合計を1本で。院別は各院ページに表示）
function renderKpiPaceChart() {
  const el = document.getElementById('kpiPaceChart');
  if (!el) return;
  if (kpiFlowError || !kpiDaily) { el.innerHTML = `<div class="kpi-note">日次データが溜まると表示されます。</div>`; return; }
  const s = companyCumSeries();
  const cp = companyPace();
  if (!s || !cp) { el.innerHTML = `<div class="kpi-note">日次データが溜まると表示されます。</div>`; return; }
  const COMPANY_COLOR = '#1f3864';
  const refLines = [];
  const be = breakEvenCompany();
  if (be && cp.budget) refLines.push({ y: be / cp.budget * 100, label: `損益分岐 ${yenFmt(be)}`, cls: 'be' });
  const lySum = CONFIG.KPI.CLINICS.reduce((sum, c) => sum + (clinicLastYear(c) || 0), 0);
  if (lySum > 0 && cp.budget) refLines.push({ y: lySum / cp.budget * 100, label: `昨年着地 ${yenFmt(lySum)}` });
  const svg = paceChartSvg([{
    name: '全社', color: COMPANY_COLOR,
    points: s.points,
    proj: { x: 100, y: cp.fcPct },
    endLabel: `いま ${Math.round(s.last.y)}%`,
  }], { refLines });
  const legend =
    `<span class="pc-legend-item"><i style="background:${COMPANY_COLOR}"></i>全社（3店舗合計）</span>` +
    `<span class="pc-legend-item"><i class="pc-legend-proj"></i>点線＝着地予測</span>` +
    (be ? `<span class="pc-legend-item"><span class="pc-legend-mark be">▶</span>損益分岐 ${yenFmt(be)}（3店舗）＝月末にここを超えれば黒字</span>` : '');
  el.innerHTML = svg + `<div class="pc-legend">${legend}</div>`;
}

// ④ 当月フロー指標表（フロー（3院）タブから主要行を抜粋）
function renderKpiFlowTable() {
  const el = document.getElementById('kpiFlowTable');
  if (!el) return;
  if (kpiFlowError || !kpiFlow) { el.innerHTML = `<div class="kpi-note">分析シートの共有が必要です。</div>`; return; }
  // 2026-08-14: 鍼灸受診率はチーム実績では非表示（各院ページで施術ベースを表示）→代わりにLTV
  // 2026-08-20: 全患者数=実人数／総患者=のべ（旧・患者数(今月)）。既存数は実人数ベースに変更
  // 2026-08-26: フロータブの表示範囲（全患者数〜LTV）を全て表示（竹中要望）
  // 2026-09-30: 客単価・ベッド稼働率は表示しない（主指標＝個人の稼働率・コマ単価と混同しないため。分析シートには残る）
  // 2026-10-29: 離反率（新定義=1ヶ月離反数÷先月全患者数・目標11%）と「目標まであと」を院横並びで追加
  const ROWS = ['全患者数', '総患者', '新患数', '再診数', '既存数', '事前予約(翌日計)',
    '一人生産性', '通院頻度(全患者)', '初再診 通院頻度',
    '鍼灸受診率', '鍼灸受診率(施術ベース)', '人員稼働数',
    '新患リピ率', '再診リピ率', '既存リピ率', 'LTV',
    '離反率', '1ヶ月離反数', '復帰数(新患除く)', '離反 目標まであと(人)'];
  const found = [];
  ROWS.forEach(label => {
    for (const r of kpiFlow) {
      if (r && String(r[0] || '').trim() === label) { found.push(r); return; }
    }
  });
  if (!found.length) { el.innerHTML = `<div class="kpi-note">フロー指標を読み込めませんでした。</div>`; return; }
  let html = `<div class="flow-table-wrap"><table class="flow-table">
    <thead><tr><th>指標</th><th>南砂</th><th>塩浜</th><th>東砂</th><th>全社</th></tr></thead><tbody>`;
  found.forEach(r => {
    html += `<tr><td class="ft-label">${escHtml(String(r[0]))}</td>
      <td>${kpiDisp(r[1])}</td><td>${kpiDisp(r[2])}</td><td>${kpiDisp(r[3])}</td><td class="ft-total">${kpiDisp(r[4])}</td></tr>`;
  });
  html += '</tbody></table></div>';
  el.innerHTML = html;
}

// フロー（3院）タブから指標を院別に取得 → {南砂,塩浜,東砂}
function flowMetric(label) {
  if (!kpiFlow) return null;
  for (const r of kpiFlow) {
    if (r && String(r[0] || '').trim() === label) {
      return { '南砂': r[1], '塩浜': r[2], '東砂': r[3] };
    }
  }
  return null;
}

// ── 離客フォローリスト（顧客マスタの最終来院日から院別に算出） ──
// 顧客マスタの最終来院日（表示文字列）を Date に。パースできなければ null
function parseVisitDate(s) {
  if (!s) return null;
  const str = String(s).trim();
  if (!str) return null;
  const m = str.match(/^(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

// 院ごとの離客リスト（区間）を顧客マスタから算出 → {m1:[{name,days}], m2:[...]}
function rihanBuckets(clinicName) {
  const out = { m1: [], m2: [] };
  if (!kpiMaster || kpiMaster.length < 2) return out;
  const C = CONFIG.RIHAN.COL, R = CONFIG.RIHAN;
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  // 2026-11-16 竹中指示: 他院のほうが最近来ている人は出さない（氏名で照合・統合済の行は見ない）
  const norm = s => String(s || '').replace(/[\s　]/g, '');
  const latest = {};
  for (let i = 1; i < kpiMaster.length; i++) {
    const row = kpiMaster[i] || [];
    const clinic = String(row[C.clinic] || '').trim();
    if (!clinic || clinic === '統合済') continue;
    const d = parseVisitDate(row[C.lastVisit]);
    const k = norm(row[C.name]);
    if (d && k && (!latest[k] || d > latest[k])) latest[k] = d;
  }
  for (let i = 1; i < kpiMaster.length; i++) {
    const row = kpiMaster[i] || [];
    const clinic = String(row[C.clinic] || '').trim();
    if (!clinic || !(clinic === clinicName || clinic.includes(clinicName) || clinicName.includes(clinic))) continue;
    const name = String(row[C.name] || '').trim();
    if (!name) continue;
    const d = parseVisitDate(row[C.lastVisit]);
    if (!d) continue;
    if (latest[norm(name)] > d) continue;
    const days = Math.floor((t0 - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    if (days >= R.M1_MIN && days <= R.M1_MAX) out.m1.push({ name, days });
    else if (days >= R.M2_MIN && days <= R.M2_MAX) out.m2.push({ name, days });
  }
  out.m1.sort((a, b) => a.days - b.days);
  out.m2.sort((a, b) => a.days - b.days);
  return out;
}

// 離反（目標11%）ブロック（1院分・2026-10-29 竹中指示で定義変更）
// 定義=1ヶ月離反数÷先月全患者数（先月来院者のうち今月まだ来ていない割合）。構築GASがフロー（3院）に書く行を名前で引く。
// 「目標まであと N人」＝この人数が月末までに来院すれば目標達成（＝離客フォローリストの1ヶ月離客に声かけ）。
function rihanGoalHtml(clinicName, pace) {
  const T = CONFIG.KPI.RIHAN_TARGET_PCT;
  const title = `離反（目標${T}%以下＝リピート率${100 - T}%）`;
  const rate = flowMetric('離反率'), m1 = flowMetric('1ヶ月離反数'), prev = flowMetric('先月全患者数');
  const gapR = flowMetric('離反 目標まであと(人)'), back = flowMetric('復帰数(新患除く)');
  let goalR = null;
  if (kpiFlow) for (const r of kpiFlow) { if (r && String(r[0] || '').trim().startsWith('離反 目標人数')) { goalR = { '南砂': r[1], '塩浜': r[2], '東砂': r[3] }; break; } }
  if (!rate || !m1 || !prev || !gapR || kpiDisp(gapR[clinicName]) === '—') {
    return `
      <div class="kpi-block">
        <h3 class="kpi-h">${title}</h3>
        <div class="kpi-note">集計待ちです（毎時更新）。</div>
      </div>`;
  }
  const pct = parseFloat(String(rate[clinicName] == null ? '' : rate[clinicName]).replace(/[^0-9.\-]/g, '')) || 0;
  const band = pct <= T ? 'green' : (pct <= T + 4 ? 'yellow' : 'red');
  const sig = band === 'green' ? '🟢' : (band === 'yellow' ? '🟡' : '🔴');
  const gapV = kpiNum(gapR[clinicName]);
  const today = new Date();
  const remainCal = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate();
  const remain = (pace && pace.remainDays != null) ? `診療日あと${pace.remainDays}日` : `月末まで${remainCal}日`;
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">${title}<span class="kpi-tag live">LIVE</span></h3>
      <div class="kpi-card budget-${band} ms-card month-card">
        <div class="kpi-card-label">${escHtml(clinicName)}院<span class="pb-head">${sig} 離反率 ${kpiDisp(rate[clinicName])}</span></div>
        <div class="pb-row"><span>先月来院</span><b>${kpiDisp(prev[clinicName])}</b></div>
        <div class="pb-row"><span>今月まだ</span><b>${kpiDisp(m1[clinicName])}</b><em>＝1ヶ月離反（先月来院・今月未来院）</em></div>
        <div class="pb-row"><span>目標</span><b>${goalR ? kpiDisp(goalR[clinicName]) : '—'}以下</b><em>先月来院×${T}%</em></div>
        ${gapV > 0
          ? `<div class="pb-gap">目標まで あと <b>${gapV}人</b><br><small>この人数が月末までに来院すれば達成（${remain}）</small></div>`
          : `<div class="pb-gap done">目標達成 <b>${sig}</b><small>（${remain}・月末で確定）</small></div>`}
        <div class="kpi-card-sub">復帰 ${back ? kpiDisp(back[clinicName]) : '—'}（先月来ていなかった人が今月来院・新患除く）。離反率は月末に確定、月中は高めに出ます。</div>
      </div>
    </div>`;
}

// 「先月来院・今月まだ」名簿（1院分・2026-11-04 竹中指示）
// 元＝構築GAS rihanCounts_ が毎時（8〜22時台）書く「YYYY-MM|院|離客1」列＝1ヶ月離反数と同じ人。
// 来院すると次の毎時更新で消える。経過日数は顧客マスタ（院|氏名・空白除去で照合）から添える。
function prevMonthListHtml(clinicName) {
  const norm = s => String(s || '').replace(/[\s　]/g, '');
  const title = '先月来院・今月まだ来ていない方';
  const waiting = `
      <div class="kpi-block">
        <h3 class="kpi-h">${title}</h3>
        <div class="kpi-note">集計待ちです（毎時更新）。</div>
      </div>`;
  if (!kpiMeibo || !kpiMeibo.length) return waiting;
  const heads = (kpiMeibo[0] || []).map(h => String(h || '').trim());
  const suffix = '|' + clinicName + '|' + CONFIG.RIHAN.MEIBO_KEY;
  const col = heads.findIndex(h => h.endsWith(suffix));
  if (col < 0) return waiting;
  const ym = heads[col].split('|')[0];
  // 顧客マスタから経過日数（この院の行だけ）
  const daysBy = {};
  if (kpiMaster && kpiMaster.length > 1) {
    const C = CONFIG.RIHAN.COL;
    const today = new Date();
    const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    for (let i = 1; i < kpiMaster.length; i++) {
      const row = kpiMaster[i] || [];
      const clinic = String(row[C.clinic] || '').trim();
      if (!clinic || !(clinic === clinicName || clinic.includes(clinicName) || clinicName.includes(clinic))) continue;
      const d = parseVisitDate(row[C.lastVisit]);
      if (!d) continue;
      daysBy[norm(row[C.name])] = Math.floor((t0 - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    }
  }
  const list = [];
  const seen = {};
  for (let i = 1; i < kpiMeibo.length; i++) {
    const name = String((kpiMeibo[i] || [])[col] || '').trim();
    if (!name || seen[name]) continue;
    seen[name] = 1;
    const days = daysBy[norm(name)];
    list.push({ name, days: (days == null ? null : days) });
  }
  list.sort((a, b) => (a.days == null ? 9999 : a.days) - (b.days == null ? 9999 : b.days));
  const chips = list.length
    ? `<div class="rihan-names">${list.map(x => `<span class="rihan-chip">${escHtml(x.name)}${x.days == null ? '' : `<i>${x.days}日</i>`}</span>`).join('')}</div>`
    : `<div class="rihan-empty">先月来院した方は全員が今月も来院済みです 🎉</div>`;
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  const curM = m ? +m[2] : null, prevM = curM ? (curM === 1 ? 12 : curM - 1) : null;
  const label = curM ? `${prevM}月に来院・${curM}月はまだ` : '今月まだ';
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">${title}<span class="kpi-tag live">LIVE</span></h3>
      <div class="rihan-col rihan-prev">
        <div class="rihan-col-head">${label} <span class="rihan-range">1ヶ月離反の対象者</span><b>${list.length}名</b></div>
        ${chips}
        <div class="rihan-note">来院すると毎時の更新（8〜22時台）で消えます。数字は最終来院からの経過日数。</div>
      </div>
    </div>`;
}

// 離客フォローリストのHTML（1院分）
function rihanListHtml(clinicName) {
  if (kpiMasterError) {
    return `
      <div class="kpi-block">
        <h3 class="kpi-h">離客フォローリスト</h3>
        <div class="kpi-note">顧客マスタを @seichiku.org（中継API実行アカウント）に閲覧共有すると表示されます。</div>
      </div>`;
  }
  const b = rihanBuckets(clinicName);
  const chips = arr => arr.length
    ? `<div class="rihan-names">${arr.map(x => `<span class="rihan-chip">${escHtml(x.name)}<i>${x.days}日</i></span>`).join('')}</div>`
    : `<div class="rihan-empty">現在該当なし</div>`;
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">離客フォローリスト<span class="kpi-tag live">LIVE</span></h3>
      <div class="rihan-lists">
        <div class="rihan-col">
          <div class="rihan-col-head">1ヶ月離客 <span class="rihan-range">最終来院30〜59日</span><b>${b.m1.length}名</b></div>
          ${chips(b.m1)}
        </div>
        <div class="rihan-col">
          <div class="rihan-col-head">2ヶ月離客 <span class="rihan-range">最終来院60〜89日</span><b>${b.m2.length}名</b></div>
          ${chips(b.m2)}
        </div>
      </div>
    </div>`;
}

// 日次達成タブから1院分の日次ストリップHTMLを返す
function dailyStripHtml(clinicName) {
  if (!kpiDaily) return '';
  function band(p) { return p >= 100 ? 'green' : (p >= 80 ? 'yellow' : 'red'); }
  let hi = -1;
  for (let i = 0; i < kpiDaily.length; i++) {
    if (String((kpiDaily[i] || [])[0]).trim() === '院') { hi = i; break; }
  }
  if (hi < 0) return '';
  for (let i = hi + 1; i < kpiDaily.length; i++) {
    const r = kpiDaily[i] || [];
    if (String(r[0] || '').trim() !== clinicName) continue;
    const daily = kpiDisp(r[1]);
    const recent = String(r[3] || '').trim();
    const recentPct = parseInt(recent.replace(/[^0-9\-]/g, ''), 10) || 0;
    const rband = band(recentPct);
    let cells = '';
    let elapsedDays = 0, achievedDays = 0;
    for (let d = 1; d <= 31; d++) {
      const v = r[3 + d];
      const s = (v === undefined || v === null || String(v).trim() === '') ? '' : String(v).trim();
      if (s === '') cells += `<span class="day-cell day-off" title="${d}日 休診/未到来"></span>`;
      else {
        const p = parseInt(s.replace(/[^0-9\-]/g, ''), 10) || 0;
        elapsedDays++; if (p >= 100) achievedDays++;
        cells += `<span class="day-cell day-${band(p)}" title="${d}日 ${p}%">${d}</span>`;
      }
    }
    const sig = rband === 'green' ? '🟢' : (rband === 'yellow' ? '🟡' : '🔴');
    return `<div class="daily-hero band-${rband}">
        <div class="daily-hero-main">
          <div class="daily-hero-label">直近の日次達成</div>
          <div class="daily-hero-value">${recent || '—'} <span>${sig}</span></div>
        </div>
        <div class="daily-hero-sub">
          <div class="daily-hero-item"><span>日割予算</span><b>${daily}</b></div>
          <div class="daily-hero-item"><span>今月の達成日</span><b>${achievedDays}/${elapsedDays}日 🟢</b></div>
        </div>
      </div>
      <div class="day-strip big">${cells}</div>`;
  }
  return '';
}

// 日次達成タブから1院分の「経過診療日数・総診療日数」を数える
// （値が入っている日セル＝営業済みの診療日。空欄＝休診/未到来）
function clinicDayProgress(clinicName) {
  if (!kpiDaily) return null;
  let hi = -1;
  for (let i = 0; i < kpiDaily.length; i++) {
    if (String((kpiDaily[i] || [])[0]).trim() === '院') { hi = i; break; }
  }
  if (hi < 0) return null;
  for (let i = hi + 1; i < kpiDaily.length; i++) {
    const r = kpiDaily[i] || [];
    if (String(r[0] || '').trim() !== clinicName) continue;
    const total = kpiNum(r[2]) || 0;   // 診療日数
    let elapsed = 0;
    for (let d = 1; d <= 31; d++) {
      const v = r[3 + d];
      if (v !== undefined && v !== null && String(v).trim() !== '') elapsed++;
    }
    return { elapsed, total };
  }
  return null;
}

// 月末着地予測：現ペース（実績÷経過診療日数）×総診療日数 ＋ 昨対比
function forecastHtml(name) {
  const p = clinicPace(name);
  if (!p || !p.elapsed || !p.actual) {
    return `
      <div class="kpi-block">
        <h3 class="kpi-h">月末着地予測</h3>
        <div class="kpi-note">データが溜まると表示されます（実績と診療日数から現ペースで予測します）。</div>
      </div>`;
  }
  const band = paceBand(p.pacePct);
  const needLine = p.remainDays === 0
    ? '今月の診療日は終了しました'
    : (p.actual >= p.budget
      ? '予算達成済み！このまま上積みを 💪'
      : `予算まであと ${yenFmt(p.budget - p.actual)} ／ 残り${p.remainDays}診療日 → <b>1日あたり ${yenFmt(p.needPerDay)}</b> で達成`);
  const ly = clinicLastYear(name);
  const lyLine = ly
    ? `<div class="kpi-card-sub">昨年同月 ${yenFmt(ly)} → 着地予測は昨対 <b>${Math.round(p.forecast / ly * 100)}%</b>${p.forecast >= ly ? ' 🎉 昨年超えペース' : ''}</div>`
    : '';
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">月末着地予測<span class="kpi-tag live">LIVE</span></h3>
      <div class="kpi-card budget-${band}">
        <div class="kpi-card-label">このペースだと月末着地</div>
        <div class="kpi-card-big">${yenFmt(p.forecast)} <span class="kpi-card-unit">予算比 ${p.fcPct}%・ペース比 ${p.pacePct}% ${paceSig(p.pacePct)}</span></div>
        <div class="kpi-bar"><div class="kpi-bar-fill ${band}" style="width:${Math.min(100, Math.max(0, p.fcPct))}%"></div></div>
        <div class="kpi-card-sub">${needLine}</div>
        ${lyLine}
        <div class="kpi-card-sub" style="opacity:.7">経過 ${p.elapsed}/${p.total} 診療日</div>
      </div>
    </div>`;
}

// 院テーマ（2026-08-27 竹中指示）→ 2026-09-30: 客単価¥5,000のカードは削除。塩浜の通院頻度だけ「詳細」に残す。
// 数字はフロー（3院）タブから。
function focusKpiHtml(name) {
  const num = v => parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')) || 0;
  const sig = b => b === 'green' ? '🟢' : (b === 'yellow' ? '🟡' : '🔴');
  const cardHtml = (band, label, val, sub) => `
    <div class="kpi-card budget-${band}">
      <div class="kpi-card-label">${label}</div>
      <div class="kpi-card-big">${val} <span class="kpi-card-unit">${sig(band)}</span></div>
      <div class="kpi-card-sub">${sub}</div>
    </div>`;
  const cards = [];
  if (name === '塩浜') {
    const goal = (CONFIG.FOCUS && CONFIG.FOCUS.FREQ_GOAL) || 4;
    const f1 = flowMetric('初再診 通院頻度');
    if (f1 && String(f1[name] || '').trim() !== '' && f1[name] !== '—') {
      const v1 = num(f1[name]);
      const b1 = v1 >= goal ? 'green' : (v1 >= goal * 0.75 ? 'yellow' : 'red');
      cards.push(cardHtml(b1, `新再診の通院頻度（目標 月${goal}回）`, kpiDisp(f1[name]),
        '打ち手＝次回予約のクロージングと通院計画の提示'));
    }
    const f2 = flowMetric('通院頻度(全患者)');
    if (f2 && String(f2[name] || '').trim() !== '' && f2[name] !== '—') {
      const v2 = num(f2[name]);
      const b2 = v2 >= 4.6 ? 'green' : (v2 >= 4.0 ? 'yellow' : 'red');
      cards.push(cardHtml(b2, '通院頻度（全患者）', kpiDisp(f2[name]),
        '参考＝南砂 4.6回/人'));
    }
  }
  if (!cards.length) return '';
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">通院頻度（院テーマ）<span class="kpi-tag live">LIVE</span></h3>
      <div class="kpi-cards" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));">${cards.join('')}</div>
    </div>`;
}

// 院別ペースチャート（1院分＋昨年着地の参照線）
function clinicChartHtml(name) {
  const s = clinicCumSeries(name);
  const p = clinicPace(name);
  if (!s || !p) return '';
  const refLines = [];
  const be = breakEvenOf(name);
  if (be && p.budget) refLines.push({ y: be.v / p.budget * 100, label: `損益分岐 ${yenFmt(be.v)}`, cls: 'be' });
  const ly = clinicLastYear(name);
  if (ly && p.budget) refLines.push({ y: ly / p.budget * 100, label: `昨年着地 ${yenFmt(ly)}` });
  const svg = paceChartSvg([{
    name, color: CLINIC_COLORS[name],
    points: s.points,
    proj: { x: 100, y: p.fcPct },
    endLabel: `いま ${Math.round(s.last.y)}%`,
  }], { refLines });
  const legend =
    `<span class="pc-legend-item"><i style="background:${CLINIC_COLORS[name]}"></i>${name}院</span>` +
    `<span class="pc-legend-item"><i class="pc-legend-proj"></i>点線＝着地予測</span>` +
    (be ? `<span class="pc-legend-item"><span class="pc-legend-mark be">▶</span>損益分岐 ${yenFmt(be.v)}${be.est ? '（3店舗688万円を予算比で按分）' : ''}</span>` : '');
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">ペースチャート<span class="kpi-tag live">LIVE</span></h3>
      <div class="pace-chart-wrap">${svg}<div class="pc-legend">${legend}</div></div>
    </div>`;
}

// 各院ページの「個人予算」ブロック（個人ランキングタブを所属院で絞り込み。詳細の中に表示）
function clinicPersonalHtml(name) {
  // 2026-10-27: 10/8 に kpiPersonalGrid が提案ファネルへ差し替わり、この表が空になっていた → 個人ランキングタブ専用の kpiRankGrid を読む
  if (kpiRankError || !kpiRankGrid) return '';
  const hi = rankHeaderIndex();
  if (hi < 0) return '';
  const prog = clinicDayProgress(name);
  const cards = [];
  for (let i = hi + 1; i < kpiRankGrid.length; i++) {
    const r = kpiRankGrid[i] || [];
    if (!String(r[1] || '').trim()) break;
    const staff = String(r[1]).trim();
    if ((CONFIG.KPI.HIDE_STAFF || []).includes(staff)) continue;   // 2026-08-21: 竹中さんは表示対象外
    const clinic = String(r[2] || '').trim();
    if (!(clinic.includes(name) || name.includes(clinic))) continue;
    const sales = kpiNum(r[3]);
    // 2026-09-17 竹中指示「緑で達成の錯覚を与えない／マイルストーン・120万・残り日数は不要／個人予算に対してあといくら足りないかを現実として」
    // 個人予算＝個人ランキングタブ M列（各院日計表「スタッフマスタ」）。信号＝ペース比（実績 ÷ 今日までの予定額）で🟢100/🟡80〜99/🔴〜79
    const budget = r.length > 12 ? kpiNum(r[12]) : 0;
    const hasBudgetCol = r.length > 12;
    let band = 'gray', head = '', body = '';
    if (budget > 0) {
      const paceTarget = (prog && prog.total > 0) ? Math.round(budget / prog.total * prog.elapsed) : 0;
      const pacePct = paceTarget > 0 ? Math.round(sales / paceTarget * 100) : 0;
      const budPct = Math.round(sales / budget * 100);
      band = paceTarget > 0 ? paceBand(pacePct) : 'gray';
      head = paceTarget > 0 ? `${paceSig(pacePct)} ペース ${pacePct}%` : '';
      const gap = budget - sales;
      body = `
        <div class="pb-row"><span>個人予算</span><b>${yenFmt(budget)}</b></div>
        <div class="pb-row"><span>現在</span><b>${yenFmt(sales)}</b><em>予算比 ${budPct}%</em></div>
        ${gap > 0
          ? `<div class="pb-gap">予算まで あと <b>${yenFmt(gap)}</b></div>`
          : `<div class="pb-gap done">予算達成 <b>+${yenFmt(-gap)}</b></div>`}`;
    } else {
      body = `
        <div class="pb-row"><span>現在</span><b>${yenFmt(sales)}</b></div>
        <div class="pb-gap none">${hasBudgetCol ? '個人予算が未設定（日計表「スタッフマスタ」）' : '個人予算は次回更新後に表示'}</div>`;
    }
    cards.push(`
      <div class="kpi-card budget-${band} ms-card">
        <div class="kpi-card-label">${escHtml(staff)}<span class="pb-head">${head}</span></div>
        ${body}
      </div>`);
  }
  if (cards.length === 0) return '';
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">個人予算（この院）<span class="kpi-tag live">LIVE</span></h3>
      <div class="kpi-cards ms-cards">${cards.join('')}</div>
    </div>`;
}

// 各院ページ（南砂/塩浜/東砂）
function renderClinicPages() {
  const acu = flowMetric('鍼灸受診率(施術ベース)');   // 2026-08-14: 施術ベース（鍼✔or灸✔）に変更
  const churn = flowMetric('離反率');
  const c1 = flowMetric('1ヶ月離反数');
  const c2 = flowMetric('2ヶ月離反数');
  // 2026-08-21: 新フロータブに「日割予算」行は無いため、月予算÷診療日数（clinicPace.perDay）で表示する
  CONFIG.KPI.CLINICS.forEach((name, idx) => {
    const el = document.getElementById('clinicBody' + idx);
    if (!el) return;
    if (kpiFlowError && !kpiDaily) {
      el.innerHTML = `<div class="kpi-note">${name}院の指標を表示するには、分析シートを @seichiku.org に閲覧共有してください。</div>`;
      return;
    }
    // 鍼灸受診率の色（目標60%）／離反率の色（目標11%以下・2026-10-29 定義変更）。離反数は離反率と同じ健全度バンド。
    // ※kpiNumは「43.8%」を438にしてしまうためパーセント値はfloatでパースする（2026-08-14修正）
    const pctNum = v => parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')) || 0;
    const acuV = acu ? pctNum(acu[name]) : 0;
    const acuBand = acuV >= 60 ? 'green' : (acuV >= 40 ? 'yellow' : 'red');
    const chV = churn ? pctNum(churn[name]) : 0;
    const chT = CONFIG.KPI.RIHAN_TARGET_PCT;
    const chBand = chV <= chT ? 'green' : (chV <= chT + 4 ? 'yellow' : 'red');
    const sig = b => b === 'green' ? '🟢' : (b === 'yellow' ? '🟡' : '🔴');
    const card = (band, label, val, sub) => `
      <div class="kpi-card budget-${band}">
        <div class="kpi-card-label">${label}</div>
        <div class="kpi-card-big">${val} <span class="kpi-card-unit">${sig(band)}</span></div>
        <div class="kpi-card-sub">${sub}</div>
      </div>`;
    // 2026-09-30 構成変更: 上＝個人の日次2指標 → 今日の行動 → 今月の状況（予算・現在・差の1ブロック）→ フォローリスト。
    // 着地予測・ペースチャート・日次達成・個人予算・補助指標・件数の記録は「詳細」に畳む（元データと参照は維持）。
    const p = clinicPace(name);
    let month;
    if (p) {
      const band = paceBand(p.pacePct);
      const gap = p.budget - p.actual;
      month = `
      <div class="kpi-block">
        <h3 class="kpi-h">今月の状況（院全体）<span class="kpi-tag live">LIVE</span></h3>
        <div class="kpi-card budget-${band} ms-card month-card">
          <div class="kpi-card-label">${name}院<span class="pb-head">${paceSig(p.pacePct)} ペース ${p.pacePct}%</span></div>
          <div class="pb-row"><span>予算</span><b>${yenFmt(p.budget)}</b></div>
          <div class="pb-row"><span>現在</span><b>${yenFmt(p.actual)}</b><em>予算比 ${Math.round(p.actual / p.budget * 100)}%</em></div>
          ${gap > 0
            ? `<div class="pb-gap">予算まで あと <b>${yenFmt(gap)}</b></div>`
            : `<div class="pb-gap done">予算達成 <b>+${yenFmt(-gap)}</b></div>`}
        </div>
      </div>`;
    } else {
      month = `
      <div class="kpi-block">
        <h3 class="kpi-h">今月の状況（院全体）</h3>
        <div class="kpi-note">今月の売上データが溜まると表示されます。</div>
      </div>`;
    }
    const detail = forecastHtml(name) + clinicChartHtml(name) + `
      <div class="kpi-block">
        <h3 class="kpi-h">日次達成（毎日の予算達成）<span class="kpi-tag live">LIVE</span></h3>
        <div class="daily-row">${dailyStripHtml(name) || '<div class="kpi-note">日次データなし</div>'}</div>
      </div>` + clinicPersonalHtml(name) + focusKpiHtml(name) + `
      <div class="kpi-block">
        <h3 class="kpi-h">月次の補助指標<span class="kpi-tag live">LIVE</span></h3>
        <div class="kpi-cards">
          ${card(acuBand, '鍼灸受診率（施術ベース）', acu ? kpiDisp(acu[name]) : '—', '目標60%')}
          ${card(chBand, '離反率', churn ? kpiDisp(churn[name]) : '—', `目標${chT}%以下（1ヶ月離反÷先月来院）`)}
          ${card(chBand, '1ヶ月離反数', c1 ? kpiDisp(c1[name]) : '—', '')}
          ${card(chBand, '2ヶ月離反数', c2 ? kpiDisp(c2[name]) : '—', '')}
        </div>
      </div>` + tacticsCountsHtml(name);
    // 2026-10-29: 今月の状況の直後に「離反（目標11%）・あと何人」→ その対象者＝離客フォローリスト の順
    // 2026-11-02: 個人の日次2指標の直下に「トライアル枠（今月の残り）」
    // 2026-12-04: トライアル枠の直下に「月1回の方への連絡」（日計表「月1回の方」タブの院×主担当）
    // 2026-12-12: 「紹介の声かけ（目標と実績）」は一旦外す（竹中指示）。戻すときは trialQuotaHtml(name) の後ろに + shokaiGoalHtml(name) を入れる
    // 2026-11-04: 離反カードの直下に「先月来院・今月まだ」名簿（＝目標まであと◯人の対象者・来院すると毎時消える）→ 離客フォローリスト
    el.innerHTML = pdBlockHtml(name, idx) + trialQuotaHtml(name) + tsuki1Html(name) + actionLinksHtml(name) + month + rihanGoalHtml(name, p) + prevMonthListHtml(name) + rihanListHtml(name) + `
      <details class="more">
        <summary>月の推移・補助指標・件数の記録を見る</summary>
        ${detail}
      </details>`;
  });
}

// （旧）①-2 院の日次達成 — チーム実績では非表示。要素があれば描画（後方互換）
// （旧）①-2 院の日次達成 — 各院ページへ移設。kpiDaily要素が残っていれば空にする
function renderKpiDaily() {
  const el = document.getElementById('kpiDaily');
  if (el) el.innerHTML = '';
}

// 分析シートのグリッドから「院予算」テーブルを探す（[院,月予算,当月実績,達成度,残り,信号]）
function kpiFindBudget(grid) {
  if (!grid) return null;
  for (let i = 0; i < grid.length; i++) {
    const row = grid[i] || [];
    if (String(row[0]).trim() === '院' && String(row[1]).indexOf('予算') >= 0) {
      const out = [];
      for (let j = i + 1; j < grid.length; j++) {
        const r = grid[j] || [];
        const nm = String(r[0] || '').trim();
        if (!nm) break;
        out.push({ name: nm, budget: r[1], actual: r[2], rate: r[3], remain: r[4], sig: r[5] });
        if (nm === '全社') break;
      }
      return out;
    }
  }
  return null;
}

// ③ 院別ペースカード：「今日までの予定額」に対する進捗で色分け＋着地予測＋昨対
function renderKpiBudget() {
  const el = document.getElementById('kpiBudget');
  if (!el) return;
  if (kpiFlowError || !kpiFlow) {
    el.innerHTML = `<div class="kpi-note">院別ペースを表示するには、分析シートを @seichiku.org に閲覧共有してください。</div>`;
    return;
  }
  const cards = [];
  CONFIG.KPI.CLINICS.forEach(name => {
    const p = clinicPace(name);
    if (!p) return;
    const band = paceBand(p.pacePct);
    const w = Math.min(100, Math.max(0, p.pacePct));
    // 2026-09-17 竹中指示「細かい説明はなし」: 着地予測・昨年・残り日数・1日必要額・貯金チップを廃止。個人カードと同じ3行（予算/現在/あと）
    const gap = p.budget - p.actual;
    cards.push(`
    <div class="kpi-card budget-${band} ms-card">
      <div class="kpi-card-label">${name}<span class="pb-head">${paceSig(p.pacePct)} ペース ${p.pacePct}%</span></div>
      <div class="kpi-bar"><div class="kpi-bar-fill ${band}" style="width:${w}%"></div></div>
      <div class="pb-row"><span>予算</span><b>${yenFmt(p.budget)}</b></div>
      <div class="pb-row"><span>現在</span><b>${yenFmt(p.actual)}</b><em>予算比 ${Math.round(p.actual / p.budget * 100)}%</em></div>
      ${gap > 0
        ? `<div class="pb-gap">予算まで あと <b>${yenFmt(gap)}</b></div>`
        : `<div class="pb-gap done">予算達成 <b>+${yenFmt(-gap)}</b></div>`}
    </div>`);
  });
  el.innerHTML = cards.length ? cards.join('') : `<div class="kpi-note">データが溜まると表示されます。</div>`;
}

// ② ストック：サブスク（ライブ）
function renderKpiStock() {
  const meter = document.getElementById('kpiSubMeter');
  const clinicEl = document.getElementById('kpiSubClinic');
  if (!meter || !clinicEl) return;

  if (kpiAccessError || !kpiMember) {
    meter.innerHTML = `<div class="kpi-note">会員名簿サマリーを表示するには、@seichiku.org でこのアカウントに会員名簿スプレッドシートの閲覧共有が必要です。</div>`;
    clinicEl.innerHTML = '';
    return;
  }

  // 2026-11-05 竹中指示: 目標（90名ゴール・院別月目標・進捗バー）を外し、現在の契約数とMRRのみ表示
  const totalRow = kpiFindRow(kpiMember, '全社');
  const enrolled = totalRow ? kpiNum(totalRow[1]) : 0;
  const mrr = totalRow ? kpiDisp(totalRow[2]) : '—';

  meter.innerHTML = `
    <div class="kpi-meter-head">
      <span class="kpi-meter-now">${enrolled}</span>
      <span class="kpi-meter-goal">名（3院合計・現在の契約数）</span>
      <span class="kpi-meter-mrr">MRR ${mrr}</span>
    </div>`;

  // 院別 契約数 + MRR
  clinicEl.innerHTML = CONFIG.KPI.CLINICS.map(c => {
    const row = kpiFindRow(kpiMember, c);
    const n = row ? kpiNum(row[1]) : 0;
    const cmrr = row ? kpiDisp(row[2]) : '—';
    return `
      <div class="kpi-card">
        <div class="kpi-card-label">${c}院</div>
        <div class="kpi-card-big">${n}<span class="kpi-card-unit">名</span></div>
        <div class="kpi-card-sub">MRR ${cmrr}</div>
      </div>`;
  }).join('');
}

// ② ストック：鍼灸保険 受診者数（当月に保険種「鍼」で来院した実人数・柔整鍼灸の併用込み）
//   データ元＝分析シート「フロー（3院）」の行「鍼灸保険 受診者数(実人数)」（構築GASが毎時集計 2026-10-17）
//   2026-11-05 竹中指示: 12月末目標（母数）を CONFIG.KPI.ACU_GOAL から表示。全社メーター＋院別カード（現状→目標・あと何人）
function renderKpiAcu() {
  const meter = document.getElementById('kpiAcuMeter');
  const el = document.getElementById('kpiAcuCards');
  if (!el) return;
  const m = flowMetric('鍼灸保険 受診者数(実人数)');
  const G = CONFIG.KPI.ACU_GOAL || { clinics: {} };
  const gc = G.clinics || {};
  const goalSum = CONFIG.KPI.CLINICS.reduce((a, c) => a + ((gc[c] || {}).goal || 0), 0);
  const baseSum = CONFIG.KPI.CLINICS.reduce((a, c) => a + ((gc[c] || {}).base || 0), 0);
  const nowSum = m ? CONFIG.KPI.CLINICS.reduce((a, c) => a + kpiNum(m[c]), 0) : null;

  if (meter) {
    if (nowSum === null) {
      meter.innerHTML = `<div class="kpi-note">集計待ちです（毎時更新）。</div>`;
    } else {
      const remain = Math.max(0, goalSum - nowSum);
      const pct = goalSum ? Math.min(100, Math.round(nowSum / goalSum * 100)) : 0;
      meter.innerHTML = `
        <div class="kpi-meter-head">
          <span class="kpi-meter-now">${nowSum}</span>
          <span class="kpi-meter-goal">/ ${goalSum} 人（${G.label || '目標'}の母数・3院）</span>
          <span class="kpi-meter-mrr">${G.base_label || '基準'} ${baseSum}人 → +${goalSum - baseSum}人</span>
        </div>
        <div class="kpi-bar big"><div class="kpi-bar-fill ${remain === 0 ? 'green' : 'live'}" style="width:${pct}%"></div></div>
        <div class="kpi-meter-foot">${remain === 0 ? '🟢 母数達成' : `あと <b>${remain}</b> 人`}　｜　${G.label || '目標'} 南砂${(gc['南砂'] || {}).goal || '—'} / 塩浜${(gc['塩浜'] || {}).goal || '—'} / 東砂${(gc['東砂'] || {}).goal || '—'} ＝計${goalSum}</div>`;
    }
  }

  if (!m) { el.innerHTML = ''; return; }
  el.innerHTML = CONFIG.KPI.CLINICS.map(c => {
    const g = gc[c] || {};
    const now = kpiNum(m[c]);
    const goal = g.goal || 0;
    const base = g.base || 0;
    const remain = Math.max(0, goal - now);
    const pct = goal ? Math.min(100, Math.round(now / goal * 100)) : 0;
    const done = goal > 0 && remain === 0;
    return `
      <div class="kpi-card">
        <div class="kpi-card-label">${c}院</div>
        <div class="kpi-card-big">${kpiDisp(m[c])}<span class="kpi-card-unit">/ ${goal}人</span></div>
        <div class="kpi-bar"><div class="kpi-bar-fill ${done ? 'green' : 'live'}" style="width:${pct}%"></div></div>
        <div class="kpi-card-sub">${done ? '🟢 母数達成' : 'あと <b>' + remain + '</b>人'} ｜ ${G.base_label || '基準'} ${base}人 → +${goal - base}人</div>
        <div class="kpi-card-sub">柔整鍼灸の併用込み</div>
      </div>`;
  }).join('');
}

// ② ストック：回数券の全体件数メーター（サブスクと同じ形・2026-11-05 竹中指示）
//   データ元＝台帳サマリー上段の券種行（A=券種 / B=保有件数（有効のみ） / C=残回数合計 / D=残高金額＝前受金）
//   院別＝サマリー下部の行「<券種>保有(院別)」「<券種>前受金(院別)」（B=3院合計・C=南砂・D=塩浜・E=東砂。構築GAS updateStockChurn_ が毎日13/21時に書く 2026-11-05）
function renderKaisuMeter(meterId, clinicId, label, title) {
  const meter = document.getElementById(meterId);
  const clinicEl = document.getElementById(clinicId);
  if (!meter) return;
  if (kpiAccessError || !kpiKaisu) { meter.innerHTML = ''; if (clinicEl) clinicEl.innerHTML = ''; return; }
  const row = kpiFindRow(kpiKaisu, label);
  if (!row) { meter.innerHTML = `<div class="kpi-note">台帳サマリーの「${label}」行が見つかりません。</div>`; if (clinicEl) clinicEl.innerHTML = ''; return; }
  meter.innerHTML = `
    <div class="kpi-meter-head">
      <span class="kpi-meter-now">${kpiNum(row[1])}</span>
      <span class="kpi-meter-goal">件（3院合計・${title}）</span>
      <span class="kpi-meter-mrr">前受金 ${kpiDisp(row[3])}</span>
    </div>
    <div class="kpi-meter-foot">残回数合計 <span style="font-weight:700;color:var(--text)">${kpiDisp(row[2])}</span> 回　｜　保有＝有効な券のみ（失効・消化済は除く）</div>`;

  if (!clinicEl) return;
  const cRow = kpiFindRow(kpiKaisu, label + '保有(院別)');
  const aRow = kpiFindRow(kpiKaisu, label + '前受金(院別)');
  if (!cRow) { clinicEl.innerHTML = `<div class="kpi-note">院別は集計待ちです（毎日13/21時更新）。</div>`; return; }
  const idx = { '南砂': 2, '塩浜': 3, '東砂': 4 };
  clinicEl.innerHTML = CONFIG.KPI.CLINICS.map(c => `
      <div class="kpi-card">
        <div class="kpi-card-label">${c}院</div>
        <div class="kpi-card-big">${kpiNum(cRow[idx[c]])}<span class="kpi-card-unit">件</span></div>
        <div class="kpi-card-sub">前受金 ${aRow ? kpiDisp(aRow[idx[c]]) : '—'}</div>
      </div>`).join('');
}

// ② ストック：オーダー回数券（施術者6名/人ゲージ・ライブ）
function renderKpiOrder() {
  renderKaisuMeter('kpiOrderMeter', 'kpiOrderClinic', 'オーダー', '保有中のオーダー回数券');
  const el = document.getElementById('kpiOrderGauges');
  if (!el) return;
  if (kpiAccessError || !kpiKaisu) {
    el.innerHTML = `<div class="kpi-note">回数券残高台帳サマリーの閲覧共有が必要です。</div>`;
    return;
  }
  const goal = CONFIG.KPI.ORDER_GOAL;
  el.innerHTML = CONFIG.KPI.STAFF.map(name => {
    const row = kpiFindRow(kpiKaisu, name);
    const have = row ? kpiNum(row[1]) : 0;
    const remain = Math.max(0, goal - have);
    const pct = Math.min(100, Math.round(have / goal * 100));
    const done = remain === 0;
    return `
      <div class="kpi-gauge ${done ? 'done' : ''}">
        <div class="kpi-gauge-name">${name}</div>
        <div class="kpi-gauge-num">${have}<span class="kpi-card-unit">/${goal}</span></div>
        <div class="kpi-bar"><div class="kpi-bar-fill ${done ? 'green' : 'live'}" style="width:${pct}%"></div></div>
        <div class="kpi-card-sub">${done ? '🟢 達成' : 'あと ' + remain + '名'}</div>
      </div>`;
  }).join('');
}

// ③ 先行指標（次予約クロージングはライブ、他は器）
// ストック: サブスク施術者別 新規成約数（台帳サマリーF列＝日計表「サブ販売」の7月〜累計件数。構築GASが集計 2026-08-26）
function renderKpiSubStaff() {
  const el = document.getElementById('kpiSubStaff');
  if (!el) return;
  if (kpiAccessError || !kpiKaisu) { el.innerHTML = ''; return; }
  const fs = funnelStats();   // 2026-10-09: サブスク提案数は提案ファネル（日計表の提案列）の内訳から（個人ランキングと同じ出どころ）
  let any = false;
  const cards = CONFIG.KPI.STAFF.map(name => {
    const row = kpiFindRow(kpiKaisu, name);
    const n = row ? kpiNum(row[5]) : 0;
    if (row && row[5] !== undefined && String(row[5]).trim() !== '') any = true;
    const bd = fs && fs.byStaff[name] ? fs.byStaff[name].breakdown : '';
    const prop = (bd.match(/サブスク(\d+)/) || [])[1] || 0;
    return `
      <div class="kpi-gauge">
        <div class="kpi-gauge-name">${name}</div>
        <div class="kpi-gauge-num">${n}<span class="kpi-card-unit">件</span></div>
        <div class="kpi-card-sub">提案 ${prop}件（今月）</div>
      </div>`;
  });
  el.innerHTML = any ? cards.join('') : `<div class="kpi-note">当月の集計待ちです（毎日13/21時更新）。</div>`;
}

// ストック: 離脱（サブスク解約・回数券未更新。台帳サマリー下部のラベル行をミラー 2026-08-26）
function renderKpiChurn() {
  const el = document.getElementById('kpiChurnCards');
  if (!el) return;
  if (kpiAccessError || !kpiKaisu) { el.innerHTML = ''; return; }
  const sub = kpiFindRow(kpiKaisu, 'サブスク解約(当月)');
  const od = kpiFindRow(kpiKaisu, 'オーダー未更新');
  const op = kpiFindRow(kpiKaisu, 'オプチケ未更新');
  if (!sub && !od && !op) { el.innerHTML = `<div class="kpi-note">集計待ちです（毎日13/21時更新）。</div>`; return; }
  const n = v => kpiNum(v);
  let html = '';
  if (sub) html += `
    <div class="kpi-card">
      <div class="kpi-card-label">サブスク解約（当月）</div>
      <div class="kpi-card-big">${kpiDisp(sub[1])}<span class="kpi-card-unit">名</span></div>
      <div class="kpi-card-sub">南砂 ${n(sub[2])}・塩浜 ${n(sub[3])}・東砂 ${n(sub[4])}</div>
    </div>`;
  if (od) html += `
    <div class="kpi-card">
      <div class="kpi-card-label">オーダー回数券 未更新</div>
      <div class="kpi-card-big">${n(od[1])}<span class="kpi-card-unit">名</span></div>
      <div class="kpi-card-sub">うち当月使い切り ${n(od[2])}名</div>
    </div>`;
  if (op) html += `
    <div class="kpi-card">
      <div class="kpi-card-label">オプチケ 未更新</div>
      <div class="kpi-card-big">${n(op[1])}<span class="kpi-card-unit">名</span></div>
      <div class="kpi-card-sub">うち当月使い切り ${n(op[2])}名</div>
    </div>`;
  el.innerHTML = html;
}

// ストック: 施術者別オプションチケット保有（台帳サマリーのオプチケ保有列＝E列をミラー。目標なしの現況表示 2026-08-21）
function renderKpiOpt() {
  renderKaisuMeter('kpiOptMeter', 'kpiOptClinic', 'オプチケ', '保有中のオプションチケット');
  const el = document.getElementById('kpiOptCards');
  if (!el) return;
  if (kpiAccessError || !kpiKaisu) {
    el.innerHTML = `<div class="kpi-note">回数券残高台帳サマリーの閲覧共有が必要です。</div>`;
    return;
  }
  let any = false;
  const cards = CONFIG.KPI.STAFF.map(name => {
    const row = kpiFindRow(kpiKaisu, name);
    const have = row ? kpiNum(row[4]) : 0;
    if (row && row[4] !== undefined && String(row[4]).trim() !== '') any = true;
    return `
      <div class="kpi-gauge">
        <div class="kpi-gauge-name">${name}</div>
        <div class="kpi-gauge-num">${have}<span class="kpi-card-unit">件</span></div>
      </div>`;
  });
  el.innerHTML = any ? cards.join('') : `<div class="kpi-note">台帳サマリーのオプチケ列が見つかりません。</div>`;
}

// チーム実績の主要指標（2026-11-12 竹中指示: 提案・LINE・練習・口コミの件数カードから差し替え）
//   上段＝3店舗の離反率（目標11%以下）／全スタッフの稼働率（目標80%）／全スタッフのコマ単価（目標¥2,000）
//   下段＝各店舗の鍼灸保険 獲得数（＝10月に未受診で11月以降に受診した実人数。目標＝ACU_GOAL の goal − base）
//   離反率＝フロー（3院）「離反率」行の全社列（3院合計の1ヶ月離反数÷先月全患者数）。
//   稼働率・コマ単価＝「個人日次」の当月・前日までを全員分合計して割る（当日は入力途中なので含めない）。
function renderKpiLeading() {
  const el = document.getElementById('kpiLeading');
  if (!el) return;
  const pctNum = v => parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
  const sig = b => b === 'green' ? '🟢' : (b === 'yellow' ? '🟡' : '🔴');
  const card = (band, label, val, goal, sub) => `<div class="kpi-card ${band ? 'budget-' + band : ''}">
      <div class="kpi-card-label">${label}</div>
      <div class="kpi-card-big${band ? '' : ' muted'}">${val}<span class="kpi-card-unit"> / 目標 ${goal}</span> ${band ? sig(band) : ''}</div>
      <div class="kpi-card-sub">${sub}</div>
    </div>`;
  const wait = '<span class="kpi-tag wait">集計待ち</span>';

  // ① 離反率（3店舗合計）
  const T = CONFIG.KPI.RIHAN_TARGET_PCT;
  let rihanRow = null;
  if (kpiFlow) for (const r of kpiFlow) { if (r && String(r[0] || '').trim() === '離反率') { rihanRow = r; break; } }
  const rv = rihanRow ? pctNum(rihanRow[4]) : NaN;
  let top = isNaN(rv)
    ? card('', '離反率（3店舗）', '—', `${T}%以下`, wait)
    : card(rv <= T ? 'green' : (rv <= T + 4 ? 'yellow' : 'red'), '離反率（3店舗）', rv + '%', `${T}%以下`,
        `南砂 ${kpiDisp(rihanRow[1])}・塩浜 ${kpiDisp(rihanRow[2])}・東砂 ${kpiDisp(rihanRow[3])}`);

  // ②③ 稼働率・コマ単価（全スタッフ・当月・前日まで）
  const G = CONFIG.KPI.PD_GOAL || { rate: 80, unit: 2000 };
  const pd = pdData();
  const ym = ymKey(0), today = dayKey(0);
  let koma = 0, cap = 0, sales = 0, komaT = 0, last = '';
  if (pd) Object.keys(pd.by).forEach(c => Object.keys(pd.by[c]).forEach(d => {
    if (d.slice(0, 7) !== ym || d >= today) return;
    pd.by[c][d].forEach(x => {
      if (x.hours > 0 && (x.koma > 0 || x.pt > 0)) { koma += x.koma; cap += x.hours * 6; }
      if (x.komaT > 0) { sales += x.sales; komaT += x.komaT; }
      if ((x.koma > 0 || x.pt > 0) && d > last) last = d;
    });
  }));
  const range = last ? `${Number(ym.slice(5))}/1〜${pdDateLabel(last)}の全員分` : '';
  if (cap > 0) {
    const p = Math.round(koma / cap * 1000) / 10;
    top += card(paceBand(p / G.rate * 100), '稼働率（全スタッフ）', p + '%', `${G.rate}%`, range);
  } else top += card('', '稼働率（全スタッフ）', '—', `${G.rate}%`, wait);
  if (komaT > 0) {
    const u = sales / komaT;
    top += card(paceBand(u / G.unit * 100), 'コマ単価（全スタッフ）', yenFmt(u), yenFmt(G.unit), range);
  } else top += card('', 'コマ単価（全スタッフ）', '—', yenFmt(G.unit), wait);

  // ④ 鍼灸保険 獲得数（院別）＝10月に鍼灸保険の来院が無く、11月以降に鍼灸保険で来院した実人数
  //   （フロー（3院）「鍼灸保険 新規獲得数(10月比)」行。構築GASが毎時集計 2026-11-12）
  //   2026-12-30 竹中指示: 獲得数（始めた方の累計）を「母数を増やす人数」の目標と比べていたため、ストックの
  //   受診者数（当月の実人数・目標＝母数）と達成の出方が食い違っていた。→ 獲得数は人数だけ出し、
  //   目標と色はストックと同じ「受診者数 ÷ 母数の目標」にそろえる（数字も同じ行から読む）。
  const A = CONFIG.KPI.ACU_GOAL || { clinics: {} };
  const m = flowMetric('鍼灸保険 新規獲得数(10月比)');
  const mNow = flowMetric('鍼灸保険 受診者数(実人数)');
  const bottom = CONFIG.KPI.CLINICS.map(c => {
    const g = (A.clinics || {})[c] || {};
    const goal = g.goal || 0;
    const hasGot = m && /\d/.test(String(m[c])), hasNow = mNow && /\d/.test(String(mNow[c]));
    if (!hasGot && !hasNow) return card('', `鍼灸保険 獲得数（${c}）`, '—', `${goal}人`, wait);
    const now = hasNow ? kpiNum(mNow[c]) : null;
    const remain = now == null ? null : Math.max(0, goal - now);
    const band = now == null ? '' : (remain === 0 ? 'green' : (now >= goal * 0.8 ? 'yellow' : 'red'));
    const nowLine = now == null ? '' : `<div class="kpi-card-sub">受診者数 <b>${now}人</b> ／ ${escHtml(A.label || '')}の目標 ${goal}人（${remain === 0 ? '達成' : 'あと' + remain + '人'}） ${sig(band)}</div>`;
    return `<div class="kpi-card ${band ? 'budget-' + band : ''}">
      <div class="kpi-card-label">鍼灸保険 獲得数（${c}）</div>
      <div class="kpi-card-big${hasGot ? '' : ' muted'}">${hasGot ? kpiNum(m[c]) + '人' : '—'}</div>
      <div class="kpi-card-sub">11月以降に新しく受け始めた方</div>
      ${nowLine}
    </div>`;
  }).join('');

  el.innerHTML = `<div class="kpi-cards">${top}</div><div class="kpi-cards" style="margin-top:14px">${bottom}</div>`
    + `<div class="kpi-cards" style="margin-top:14px">${kuchikomiCards()}</div>`;   // 口コミ回収は従来どおり（毎月3件目標/店舗・週次効果測定のGBPタブ）
}

// ── 口コミ回収の現状（当月件数＝当月最新のクチコミ累計 − 前月最後のクチコミ累計） ──
function kuchikomiStats() {
  if (!kpiKuchikomi) return null;
  // ヘッダー行（「クチコミ累計」を含む行）を探す
  let hi = -1, ci = -1, si = -1, ei = -1, wi = -1;
  for (let i = 0; i < kpiKuchikomi.length; i++) {
    const r = kpiKuchikomi[i] || [];
    const j = r.findIndex(x => String(x).trim() === 'クチコミ累計');
    if (j >= 0) {
      hi = i; ci = j;
      si = r.findIndex(x => String(x).trim() === '店舗');
      ei = r.findIndex(x => String(x).trim() === '評価');
      wi = r.findIndex(x => String(x).trim() === 'クチコミ週増分');
      break;
    }
  }
  if (hi < 0 || si < 0) return null;
  // 週ラベル＝その週の月曜。週の最終日（月曜+6日）が当月1日より前なら「前月まで」の週。
  // 当月件数＝最新週の累計 − 前月までの最後の週の累計（2026-09-14: 週ラベルの月で判定すると毎月前半が集計待ちになる）
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const out = {};   // 院名（「院」なし）→ {cur, prev, rating, week, weekDate}
  for (let i = hi + 1; i < kpiKuchikomi.length; i++) {
    const r = kpiKuchikomi[i] || [];
    const wk = String(r[0] || '').trim();
    const shop = String(r[si] || '').replace('院', '').trim();
    if (!wk || !shop) continue;
    const d = parseVisitDate(wk);
    if (!d) continue;
    const cum = parseInt(String(r[ci] == null ? '' : r[ci]).replace(/[^0-9]/g, ''), 10);
    if (isNaN(cum)) continue;   // 累計未記録の週（7月中旬以前）はスキップ
    const o = out[shop] || (out[shop] = { cur: null, prev: null, rating: null, week: null, weekDate: null });
    const weekEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6);
    if (weekEnd < monthStart) {
      o.prev = cum;   // 行は週昇順→最後に残るのが「前月までの最終週」
    } else {
      o.cur = cum;    // 当月に1日でもかかる週→最後に残るのが最新週
      if (ei >= 0) o.rating = String(r[ei] || '').trim();
      o.week = wi >= 0 ? parseInt(String(r[wi] == null ? '' : r[wi]).replace(/[^0-9\-]/g, ''), 10) : NaN;
      o.weekDate = (d.getMonth() + 1) + '/' + d.getDate();
    }
  }
  return out;
}
function kuchikomiCards() {
  const goal = (CONFIG.KUCHIKOMI && CONFIG.KUCHIKOMI.GOAL) || 3;
  const st = kuchikomiStats();
  return CONFIG.KPI.CLINICS.map(name => {
    const o = st ? st[name] : null;
    const n = (o && o.cur != null && o.prev != null) ? Math.max(0, o.cur - o.prev) : null;
    const band = n == null ? '' : (n >= goal ? 'green' : (n >= 1 ? 'yellow' : 'red'));
    const sig = n == null ? '' : (band === 'green' ? '🟢' : (band === 'yellow' ? '🟡' : '🔴'));
    const wk = (o && o.cur != null && o.weekDate) ? `・${o.weekDate}週${isNaN(o.week) ? '' : ' +' + o.week}` : '';
    const sub = o && o.cur != null
      ? `累計 ${o.cur}件${o.rating ? '・評価 ' + o.rating : ''}${wk}<span class="kpi-tag live">毎週水曜更新</span>`
      : '<span class="kpi-tag wait">週次集計待ち（毎週水曜更新）</span>';
    return `<div class="kpi-card ${band ? 'budget-' + band : ''}">
        <div class="kpi-card-label">口コミ回収（${name}・今月）</div>
        <div class="kpi-card-big">${n == null ? '—' : n + '件'}<span class="kpi-card-unit"> / 目標 ${goal}件</span> ${sig}</div>
        <div class="kpi-card-sub">${sub}</div>
      </div>`;
  }).join('');
}

// ============================================================
// 行動ログ（2026-08-27 ループ連動 → 2026-09-30 整理）
// 育成シート「戦術記録」＝件数の記録（1行=1アクション）。中継APIが全員分を統合して返す。
// 朝の件数宣言との突合（宣言 vs 実行）は 2026-10-01 の設問改定で外した。
// ============================================================
function dateKeyOf(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function dayKey(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + (offsetDays || 0));
  return dateKeyOf(d);
}
// カテゴリ（行動ログG列＝種別マスタ由来）→ 集計キー
function actCatKey(cat) {
  const c = String(cat || '');
  if (c.includes('オプション')) return 'opt';
  if (c.includes('オーダー')) return 'order';
  if (c.includes('サブスク') || c.includes('筋トレ')) return 'sub';
  if (c.includes('LINE')) return 'line';
  if (c.includes('ロープレ')) return 'rope';
  if (c.includes('鍛錬')) return 'tanren';
  return null;
}
function actZero() { return { opt: 0, order: 0, sub: 0, line: 0, rope: 0, tanren: 0 }; }

// 行動ログの当月分を集計 → { total, byClinic, byStaff: {姓: {month, byDate}} }（ログ未取得なら null）
// 出どころの注記（中継APIの0行目: [ラベル, 読めた人, 読めなかった人]）
function actSourceNote() {
  const label = (CONFIG.ACTIONS && CONFIG.ACTIONS.SOURCE_LABEL) || '戦術記録';
  const head = (kpiActLog && kpiActLog[0]) || [];
  const ok = String(head[1] || '').trim(), ng = String(head[2] || '').trim();
  const okN = ok ? ok.split('・').length : 0;
  let t = `出どころ: ${label}${okN ? `（${okN}人分を統合）` : ''}`;
  if (ng) t += `<span class="kpi-tag wait" style="margin-left:6px;">読めないシート: ${escHtml(ng)}</span>`;
  return `<div class="kpi-note" style="grid-column:1/-1;flex-basis:100%;margin:0;">${t}</div>`;
}

let __actStatsCache;
function actStats() {
  if (__actStatsCache !== undefined) return __actStatsCache;
  // 2026-09-14: 見出し2行があれば「読めている」＝当月0件でも 0 を返す（nullだと分析シートの古い値へ落ちてズレる）
  if (!kpiActLog || kpiActLog.length < 2) return (__actStatsCache = null);
  const C = CONFIG.ACTIONS.LOG_COL;
  const ym = ymKey(0);
  const out = { total: actZero(), byClinic: {}, byStaff: {} };
  CONFIG.KPI.CLINICS.forEach(c => out.byClinic[c] = actZero());
  for (let i = 2; i < kpiActLog.length; i++) {
    const r = kpiActLog[i] || [];
    const d = parseVisitDate(r[C.date]);
    if (!d) continue;
    const dk = dateKeyOf(d);
    if (dk.slice(0, 7) !== ym) continue;
    const catSrc = String(r[C.cat] == null ? '' : r[C.cat]).trim() || r[C.kind];
    const key = actCatKey(catSrc);
    if (!key) continue;
    const raw = String(r[C.count] == null ? '' : r[C.count]).trim();
    const n = raw === '' ? 1 : (kpiNum(raw) || 0);   // 件数 空欄=1件
    if (!n) continue;
    out.total[key] += n;
    const clinic = String(r[C.clinic] || '').replace('院', '').trim();
    if (out.byClinic[clinic]) out.byClinic[clinic][key] += n;
    const staff = String(r[C.staff] || '').trim();
    if (staff) {
      const s = out.byStaff[staff] || (out.byStaff[staff] = { month: actZero(), byDate: {} });
      s.month[key] += n;
      const bd = s.byDate[dk] || (s.byDate[dk] = actZero());
      bd[key] += n;
    }
  }
  return (__actStatsCache = out);
}

// 個人ランキングタブから院所属の施術者リストを取得
function clinicStaffList(name) {
  if (!kpiRankGrid) return [];   // 2026-10-27: 個人ランキングタブ（提案ファネルではない）
  const hi = rankHeaderIndex();
  if (hi < 0) return [];
  const out = [];
  for (let i = hi + 1; i < kpiRankGrid.length; i++) {
    const r = kpiRankGrid[i] || [];
    const staff = String(r[1] || '').trim();
    if (!staff) break;
    if ((CONFIG.KPI.HIDE_STAFF || []).includes(staff)) continue;
    const clinic = String(r[2] || '').trim();
    if (clinic.includes(name) || name.includes(clinic)) out.push(staff);
  }
  return out;
}

// 院の施術者リスト（個人ランキングに当月の実績がまだ無い月初は、個人日次の直近の記録から補う）
function clinicStaffAny(name) {
  const list = clinicStaffList(name);
  if (list.length) return list;
  const pd = pdData();
  const out = [];
  if (pd && pd.by[name]) {
    Object.keys(pd.by[name]).sort().reverse().slice(0, 14).forEach(d => {
      pd.by[name][d].forEach(x => { if (!out.includes(x.staff)) out.push(x.staff); });
    });
  }
  return out;
}

// 各院ページ「今日の行動」ブロック（2026-09-30）
// 朝＝朝の仕込みで今日試すことを決める → 現場 → 夜＝日報で結果と次の修正。技術の返答は育成シート。
// 旧「宣言 vs 実行」の表は外した（10/1の設問改定で朝の件数宣言が無くなったため。未宣言・0件と表示しない）。
function actionLinksHtml(name) {
  const A = CONFIG.ACTIONS;
  const sheets = clinicStaffAny(name).map(s => {
    const url = (A.IKUSEI_URLS || {})[s];
    return url ? `<a href="${url}" target="_blank" rel="noopener">${escHtml(s)}</a>` : '';
  }).join('');
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">今日の行動</h3>
      <div class="act-flow">朝：今日試すことを決める → 現場で実行 → 夜：結果と次の修正を書く</div>
      <div class="dv-actions">
        <a class="dv-btn" href="${A.FORM_URL}" target="_blank" rel="noopener">☀️ 朝の仕込み</a>
        <a class="dv-btn" href="${A.NIPPO_URL}" target="_blank" rel="noopener">🌙 日報（施術スタッフ）</a>
      </div>
      ${sheets ? `<div class="act-sheets"><span>前回の返答を読む（育成シート）</span>${sheets}</div>` : ''}
    </div>`;
}

// 件数の記録（当月）＝各自の育成シート「N月 行動計画」タブ（2026-11-12 竹中指示）。
//   目標＝「行動量」表の自分の月間目標、実績＝「毎日の実績」の月合計。中継APIが全員分を統合して返す
//   （0行目=[ラベル, 読めた人, 読めなかった人, 月]／1行目=見出し／以降 [氏名, 目標×5, 実績×5]）。
//   行動計画タブが無い人・読めない人を 0 と表示しない。
function tacticsCountsHtml(name) {
  const staffList = clinicStaffAny(name);
  if (!staffList.length) return '';
  const by = {};
  if (kpiPlan) for (let i = 2; i < kpiPlan.length; i++) { const r = kpiPlan[i] || []; if (r[0]) by[String(r[0]).trim()] = r; }
  const head = (kpiPlan && kpiPlan[0]) || [];
  const month = String(head[3] || '').trim();
  const A = CONFIG.ACTIONS;
  let rows = '';
  staffList.forEach(s => {
    const r = by[s];
    const url = (A.IKUSEI_URLS || {})[s];
    const nameCell = url ? `<a href="${url}" target="_blank" rel="noopener">${escHtml(s)}</a>` : escHtml(s);
    let cells = '';
    for (let k = 0; k < 5; k++) {
      if (!r) { cells += '<td><span class="dv-muted">計画なし</span></td>'; continue; }
      const goal = String(r[1 + k] == null ? '' : r[1 + k]).trim();
      cells += `<td>${kpiNum(r[6 + k])}<span class="dv-detail"> / ${goal === '' ? '—' : escHtml(goal)}</span></td>`;
    }
    rows += `<tr><td class="ft-label">${nameCell}</td>${cells}</tr>`;
  });
  const ng = String(head[2] || '').trim();
  const note = kpiPlan
    ? `実績 / 自分の月間目標。出どころ: 育成シート「${escHtml(month)} 行動計画」` + (ng ? `<span class="kpi-tag wait" style="margin-left:6px;">読めないシート: ${escHtml(ng)}</span>` : '')
    : '育成シートの行動計画が読めていません。';
  return `
    <div class="kpi-block">
      <h3 class="kpi-h">件数の記録（当月）</h3>
      <div class="flow-table-wrap"><table class="flow-table">
        <thead><tr><th>施術者</th><th>提案</th><th>LINE発信</th><th>ロープレ</th><th>鍛錬</th><th>紹介の声かけ</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="pd-note">${note}</div>
    </div>`;
}

// ============================================================
// 個人の日次2指標（稼働率・コマ単価）— 各院ページ上部（2026-09-30 竹中指示）
// 元データ＝分析シート「個人日次」（構築GASが日計表の施術者パネルと実労働時間グリッドから毎時集計）。
//   稼働率＝その日・その院の実施コマ ÷（実労働h×6）／コマ単価＝同じ範囲の個人売上 ÷ 実施コマ。
//   兼務者は院ごとの行（全院合計は作らない）。月次の値は使わない。
// 区別する状態: 実労働時間が未入力＝稼働率は出さない／勤務あり・施術0コマ＝稼働率0%・コマ単価は出さない／
//   その日その院の施術記録が未入力＝どちらも出さない／記録が無い人は表示しない（未達扱いにしない）。
// ============================================================
let __pdCache;
const pdSel = {};   // 院名 → 選択中の日付（yyyy-mm-dd）
function pdData() {
  if (__pdCache !== undefined) return __pdCache;
  if (!kpiPd || kpiPd.length < 3) return (__pdCache = null);
  const title = String((kpiPd[0] || [])[0] || '');
  const m = title.match(/更新\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  const updated = m ? `${m[1]}/${m[2]} ${m[3].padStart(2, '0')}:${m[4]}` : '';
  const f = v => parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')) || 0;
  const by = {};
  for (const r of kpiPd) {
    const d = String((r || [])[0] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const clinic = String(r[1] || '').trim(), staff = String(r[2] || '').trim();
    if (!clinic || !staff) continue;
    if ((CONFIG.KPI.HIDE_STAFF || []).includes(staff)) continue;
    const c = by[clinic] || (by[clinic] = {});
    const hasT = r.length > 8 && String(r[8] == null ? '' : r[8]).trim() !== '';   // 9列目=単価用コマ（2026-11〜 サブ消化・検査を除いたコマ。無い行は従来どおり）
    (c[d] || (c[d] = [])).push({ staff, hours: f(r[3]), koma: f(r[4]), sales: f(r[5]), ken: f(r[6]), pt: f(r[7]), komaT: hasT ? f(r[8]) : f(r[4]) });
  }
  return (__pdCache = { updated, by });
}
function pdDateLabel(d) {
  const p = d.split('-').map(Number);
  const dt = new Date(p[0], p[1] - 1, p[2]);
  return `${p[1]}/${p[2]}（${'日月火水木金土'[dt.getDay()]}）`;
}
// 1人分の表示値（画面と照合テストで同じ計算を使う）
function pdCalc(x) {
  const recorded = x.pt > 0;           // その日その院に施術記録（患者行）がある
  const cap = x.hours * 6;             // 使える10分枠
  let rate = null, rateNote = '', unit = null, unitNote = '';
  if (x.hours > 0) {
    if (x.koma > 0) rate = x.koma / cap;
    else if (recorded) rate = 0;
    else rateNote = '施術記録が未入力';
  } else {
    rateNote = '実労働時間が未入力';
  }
  const kT = (x.komaT == null ? x.koma : x.komaT);   // コマ単価の分母＝単価用コマ（2026-10-16）
  if (kT > 0) unit = x.sales / kT;
  else unitNote = recorded ? (x.koma > 0 ? '単価対象の施術0コマ' : '施術0コマ') : '施術記録が未入力';
  return { rate, rateNote, unit, unitNote, cap };
}
function pdBlockHtml(name, idx) {
  const G = CONFIG.KPI.PD_GOAL || { rate: 80, unit: 2000 };
  const head = `<h3 class="kpi-h">個人の日次2指標<span class="pd-goal">目安：稼働率 ${G.rate}%・コマ単価 ${yenFmt(G.unit)}</span></h3>`;
  const wrap = inner => `<div class="kpi-block" id="pdBlock${idx}">${head}${inner}</div>`;
  const pd = pdData();
  if (!pd) return wrap('<div class="kpi-note">日次のデータを準備中です（日計表からの集計が終わると表示されます）。</div>');
  const today = dayKey(0);
  const days = pd.by[name] || {};
  const dates = Object.keys(days).filter(d => d <= today).sort().reverse();
  if (!dates.length) return wrap('<div class="kpi-note">この院の日次の記録がまだありません。</div>');
  let sel = pdSel[name];
  if (!sel || !dates.includes(sel)) {
    // 初期表示＝直近の完了した診療日（今日より前で、施術記録がある日）
    sel = dates.find(d => d < today && days[d].some(x => x.pt > 0)) || dates[0];
    pdSel[name] = sel;
  }
  const opts = dates.map(d => `<option value="${d}"${d === sel ? ' selected' : ''}>${pdDateLabel(d)}${d === today ? ' 今日・途中' : ''}</option>`).join('');
  const num = v => (Math.round(v * 10) / 10).toLocaleString('ja-JP');
  const list = days[sel].slice();
  // 2026-11-02 竹中指示: 白田は南砂所属・塩浜/東砂はヘルプ → どの院のページでも常に行を出す。
  //   その院に記録が無い日は、勤務した院の行を合算して出し院名を添える。どこにも記録が無い日は「この日の記録なし」。
  (CONFIG.KPI.PD_ALWAYS || []).forEach(s => {
    if (list.some(x => x.staff === s)) return;
    const others = Object.keys(pd.by).filter(c => c !== name && (pd.by[c][sel] || []).some(x => x.staff === s));
    const agg = { staff: s, hours: 0, koma: 0, sales: 0, ken: 0, pt: 0, komaT: 0, note: others.length ? others.join('・') + 'で勤務' : 'この日の記録なし', none: !others.length };
    others.forEach(c => pd.by[c][sel].filter(x => x.staff === s).forEach(x => {
      agg.hours += x.hours; agg.koma += x.koma; agg.sales += x.sales; agg.ken += x.ken; agg.pt += x.pt; agg.komaT += (x.komaT == null ? x.koma : x.komaT);
    }));
    list.push(agg);
  });
  const rows = list.sort((a, b) => b.sales - a.sales).map(x => {
    if (x.none) return `<tr><td class="ft-label">${escHtml(x.staff)}</td><td><span class="pd-val none">—</span><span class="pd-sub">${x.note}</span></td><td><span class="pd-val none">—</span><span class="pd-sub">${x.note}</span></td></tr>`;
    const c = pdCalc(x);
    const rateCell = c.rate == null
      ? `<span class="pd-val none">—</span><span class="pd-sub">${c.rateNote}</span>`
      : `<span class="pd-val${c.rate * 100 >= G.rate ? ' hit' : ''}">${Math.round(c.rate * 100)}%</span><span class="pd-sub">${num(x.koma)}コマ ÷ ${num(c.cap)}枠（${num(x.hours)}h×6）</span>`;
    const unitCell = c.unit == null
      ? `<span class="pd-val none">—</span><span class="pd-sub">${c.unitNote}</span>`
      : `<span class="pd-val${c.unit >= G.unit ? ' hit' : ''}">${yenFmt(c.unit)}</span><span class="pd-sub">${yenFmt(x.sales)} ÷ ${num(x.komaT == null ? x.koma : x.komaT)}コマ</span>`;
    return `<tr><td class="ft-label">${escHtml(x.staff)}${x.note ? `<span class="pd-sub">${x.note}</span>` : ''}</td><td>${rateCell}</td><td>${unitCell}</td></tr>`;
  }).join('');
  const todayNote = sel === today
    ? `<div class="pd-today">今日の分は途中の数字です（日計表の入力が ${pd.updated || '直近の集計'} 時点まで反映）。</div>`
    : '';
  return wrap(`
      <div class="pd-bar">
        <label for="pdDate${idx}">対象日</label>
        <select id="pdDate${idx}" onchange="pdChange(${idx}, this.value)">${opts}</select>
        <span>${name}院での実績（兼務の方は院ごとに表示）</span>
      </div>
      ${todayNote}
      <div class="flow-table-wrap"><table class="flow-table pd-table">
        <thead><tr><th>施術者</th><th>稼働率（日）</th><th>コマ単価（日）</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="pd-note">稼働率＝実施コマ ÷（実労働時間×6）。コマ単価＝その日の個人売上 ÷ 実施コマ。1コマ＝10分。日計表の入力から集計（新しい入力はありません）。${pd.updated ? `集計 ${pd.updated} 更新。` : ''}</div>`);
}
function pdChange(idx, value) {
  const name = CONFIG.KPI.CLINICS[idx];
  pdSel[name] = value;
  const el = document.getElementById('pdBlock' + idx);
  if (el) el.outerHTML = pdBlockHtml(name, idx);
}

// ============================================================
// 個人ランキングタブ（売上順・M列=個人予算）: チーム実績の個人一覧と各院ページの個人予算カードが読む
//   2026-10-08 に kpiPersonalGrid が提案ファネルへ差し替わって以降、この表を読む変数が無くなっていた（2026-10-27 復旧）
// ============================================================
let kpiRankGrid = null;
let kpiRankError = false;

async function loadRankGrid() {
  try {
    kpiRankGrid = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.PERSONAL_TAB);
    kpiRankError = false;
  } catch (err) {
    console.warn('個人ランキング読込失敗:', err);
    kpiRankError = true;
  }
}

// 見出し行（A列「順位」）の添字。無ければ -1
function rankHeaderIndex() {
  if (!kpiRankGrid) return -1;
  for (let i = 0; i < kpiRankGrid.length; i++) {
    if (String((kpiRankGrid[i] || [])[0]).trim() === '順位') return i;
  }
  return -1;
}

// チーム実績「個人予算と売上（全員）」: 1人1行＝施術者/院/予算/現在/予算比/あと/ペース信号（2026-10-27 竹中指示）
// 列: 1施術者 2所属院（兼務は「南砂・東砂」） 3個人売上(月) 12個人予算（兼務は各院の合算）。竹中は HIDE_STAFF で非表示。
// ペース比＝実績÷(予算÷院の診療日数×経過日)。兼務者は所属院のうち最初に日次達成の行がある院の経過日を使う。
function renderKpiPersonalTable() {
  const el = document.getElementById('kpiPersonalTable');
  if (!el) return;
  if (kpiRankError || !kpiRankGrid) {
    el.innerHTML = `<div class="kpi-note">個人ランキング（分析シート）を読み込めませんでした。</div>`;
    return;
  }
  const hi = rankHeaderIndex();
  if (hi < 0) {
    el.innerHTML = `<div class="kpi-note">今月の個人実績はまだありません（毎時更新）。</div>`;
    return;
  }
  const rows = [];
  let sumBudget = 0, sumSales = 0, nBudget = 0, sumShown = 0;
  for (let i = hi + 1; i < kpiRankGrid.length; i++) {
    const r = kpiRankGrid[i] || [];
    const staff = String(r[1] || '').trim();
    if (!staff) break;
    if ((CONFIG.KPI.HIDE_STAFF || []).includes(staff)) continue;
    const clinicStr = String(r[2] || '').trim();
    const sales = kpiNum(r[3]);
    sumShown += sales;
    const budget = r.length > 12 ? kpiNum(r[12]) : 0;
    let prog = null;
    for (const c of clinicStr.split(/[・,、\/]/)) {
      const name = CONFIG.KPI.CLINICS.find(k => c.includes(k) || k.includes(c));
      if (name) { prog = clinicDayProgress(name); if (prog && prog.total) break; }
    }
    let band = 'gray', sig = '—', budPct = '—', gapHtml = '—';
    if (budget > 0) {
      sumBudget += budget; sumSales += sales; nBudget++;
      budPct = Math.round(sales / budget * 100) + '%';
      const paceTarget = (prog && prog.total > 0) ? Math.round(budget / prog.total * prog.elapsed) : 0;
      if (paceTarget > 0) {
        const pacePct = Math.round(sales / paceTarget * 100);
        band = paceBand(pacePct);
        sig = `${paceSig(pacePct)} ${pacePct}%`;
      }
      const gap = budget - sales;
      gapHtml = gap > 0 ? `<span class="pt-gap">${yenFmt(gap)}</span>` : `<span class="pt-done">達成 +${yenFmt(-gap)}</span>`;
    }
    rows.push(`<tr class="rank-${band}">
      <td class="rank-name">${escHtml(staff)}</td>
      <td class="rank-clinic">${escHtml(clinicStr)}</td>
      <td>${budget > 0 ? yenFmt(budget) : '<span class="pt-none">未設定</span>'}</td>
      <td class="rank-sales">${yenFmt(sales)}</td>
      <td>${budPct}</td>
      <td>${gapHtml}</td>
      <td>${sig}</td>
    </tr>`);
  }
  if (!rows.length) {
    el.innerHTML = `<div class="kpi-note">今月の個人実績はまだありません（毎時更新）。</div>`;
    return;
  }
  // 2026-12-30 竹中指示: 合計行が「院別ペース」の合計と食い違って見えた（予算は同じ・実績は予算のある人だけ）。
  //   → 合計は「予算のあるN名の合計」と名前を付け、その下に「そのほか」（表に出していない売上＝担当なしなど）と
  //     「院の合計」（院別ペースの3院合計と同じ数字）を足して、上から順に足すと院の合計になるようにする。
  const totalGap = sumBudget - sumSales;
  const gapCell = g => g > 0 ? yenFmt(g) : '達成 +' + yenFmt(-g);
  let totalRow = sumBudget > 0 ? `<tr class="rank-total">
      <td class="rank-name">予算のある${nBudget}名の合計</td><td></td>
      <td>${yenFmt(sumBudget)}</td>
      <td class="rank-sales">${yenFmt(sumSales)}</td>
      <td>${Math.round(sumSales / sumBudget * 100)}%</td>
      <td>${gapCell(totalGap)}</td>
      <td></td>
    </tr>` : '';
  const cp = companyPace();
  if (cp && cp.budget > 0) {
    const rest = cp.actual - sumShown;
    if (rest > 0) totalRow += `<tr>
      <td class="rank-name">そのほか</td><td class="rank-clinic">担当なしなど</td>
      <td>—</td><td class="rank-sales">${yenFmt(rest)}</td><td>—</td><td>—</td><td>—</td>
    </tr>`;
    totalRow += `<tr class="rank-total">
      <td class="rank-name">院の合計</td><td class="rank-clinic">3院</td>
      <td>${yenFmt(cp.budget)}</td>
      <td class="rank-sales">${yenFmt(cp.actual)}</td>
      <td>${Math.round(cp.actual / cp.budget * 100)}%</td>
      <td>${gapCell(cp.budget - cp.actual)}</td>
      <td>${paceSig(cp.pacePct)} ${cp.pacePct}%</td>
    </tr>`;
  }
  el.innerHTML = `<div class="rank-table-wrap"><table class="rank-table personal-table">
    <thead><tr><th>施術者</th><th>院</th><th>個人予算</th><th>現在</th><th>予算比</th><th>予算まで あと</th><th>ペース</th></tr></thead>
    <tbody>${rows.join('')}${totalRow}</tbody></table></div>
    <div class="kpi-note" style="margin-top:6px">予算＝日計表「スタッフマスタ」の個人予算（兼務は各院の合算）／現在＝当月の個人売上／院の合計＝上の院別ペースの3院合計／ペース＝今日までの予定額に対する割合 🟢100以上・🟡80〜99・🔴79以下</div>`;
}

// ============================================================
// 個人ランキング（2026-10-08〜 分析シート「提案ファネル」タブをミラー）
//   施術者別の提案数と、行動計画の目標に対する達成度。並びはシートどおり（提案あり件数の降順）。
//   2026-11-28 竹中指示: 提案だけに絞る（実行・成約・成約率・集計中は出さない。分析シート「提案ファネル」には残る）。
//   旧「個人ランキング」タブ（売上順）は各院ページの個人カード（個人予算）で引き続き使う。
// ============================================================
let kpiPersonalGrid = null;
let kpiPersonalError = false;

async function loadPersonalRanking() {
  try {
    kpiPersonalGrid = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.FUNNEL_TAB);
    kpiPersonalError = false;
  } catch (err) {
    console.warn('提案ファネル読込失敗:', err);
    kpiPersonalError = true;
  }
  // 行動チェック（個人ランキングの 次の予約✔・3ステップ✔・1日の来院数／各院ページ「月1回の方への連絡」。取得できなくても他は出す 2026-12-04）
  try {
    kpiKc = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.KC_TAB);
  } catch (err) {
    console.warn('行動チェック 読込失敗:', err);
    kpiKc = null;
  }
}

// 分析シート「行動チェック」タブ（構築GAS kc_write_ が毎時更新 2026-12-04）
//   日別ブロック: 日付 / 院 / 主担当 / 担当来院 / 次の予約✔ / 3ステップ✔　　月1回の方ブロック: 院 / 主担当 / 対象 / 伝えた / 当月に来院 / 月2回になった
let kpiKc = null;
function kcData() {
  const g = kpiKc;
  if (!g) return null;
  const cell = (i, j) => String(((g[i] || [])[j]) == null ? '' : (g[i] || [])[j]).trim();
  const daily = [], tsuki1 = [];
  let mode = '';
  for (let i = 0; i < g.length; i++) {
    const a = cell(i, 0);
    if (a === '日付') { mode = 'd'; continue; }
    if (a.startsWith('月1回の方')) { mode = 't'; continue; }
    if (!a) { mode = ''; continue; }
    if (mode === 'd' && /^\d{4}-\d{2}-\d{2}$/.test(a)) daily.push({ d: a, clinic: cell(i, 1), staff: cell(i, 2), visits: kpiNum(cell(i, 3)), yoyaku: kpiNum(cell(i, 4)), step3: kpiNum(cell(i, 5)) });
    else if (mode === 't') tsuki1.push({ clinic: a, staff: cell(i, 1), target: kpiNum(cell(i, 2)), told: kpiNum(cell(i, 3)), came: kpiNum(cell(i, 4)), twice: kpiNum(cell(i, 5)) });
  }
  const upd = (cell(0, 0).match(/更新\s*([\d\/]+\s+[\d:]+)/) || [])[1] || '';
  return { daily, tsuki1, upd };
}

// 行動計画の末尾3列（決めた個人利益・1日の来院数・必要な稼働率。中継API v26 2026-12-04）
//   → { month:'12月', by:{ 氏名:{ profit(円), visits(人), rate(%) } } }。未入力・読めない値は null。
function planExtra() {
  const out = { month: '', by: {} };
  if (!kpiPlan) return out;
  out.month = String((kpiPlan[0] || [])[3] || '').trim();
  const num = v => {
    const t = String(v == null ? '' : v).replace(/[−△▲]/g, '-').replace(/[^0-9.\-]/g, '');
    if (t === '' || t === '-' || t === '.') return null;
    const n = parseFloat(t);
    return isNaN(n) ? null : n;
  };
  for (let i = 2; i < kpiPlan.length; i++) {
    const r = kpiPlan[i] || [];
    if (!r[0] || r.length < 14) continue;
    const p = num(r[11]), v = num(r[12]);
    let k = num(r[13]);
    if (k != null) { if (k > 0 && k <= 1.5) k *= 100; else if (k > 150) k /= 100; }   // 0.68 や 6800% と入っていても 68% として読む
    out.by[String(r[0]).trim()] = { profit: p == null ? null : Math.round(p * 10000), visits: v, rate: k };
  }
  return out;
}

// 提案ファネルの当月ブロックを集計 → { byStaff:{姓:{teian,clinic,breakdown}}, byClinic:{南砂:…}, total:{…}, monthLabel, upd }
// 読めていなければ null。各院ページ「件数の記録」の提案列とチーム実績「提案数（全社・今月）」が使う
// （2026-10-09 竹中指示「個人ランキングに合わせる」。戦術記録の提案件数とは別物だったため）。
let __funnelCache;
function funnelStats() {
  if (__funnelCache !== undefined) return __funnelCache;
  const g = kpiPersonalGrid;
  if (kpiPersonalError || !g) return (__funnelCache = null);
  const cell = (i, j) => String(((g[i] || [])[j]) || '').trim();
  let hi = -1;
  for (let i = 0; i < g.length; i++) { if (cell(i, 0) === '施術者') { hi = i; break; } }
  if (hi < 0) return (__funnelCache = null);
  const out = {
    byStaff: {}, byClinic: {}, total: null,
    monthLabel: hi > 0 ? cell(hi - 1, 0) : '',
    upd: (cell(0, 0).match(/更新\s*(\S+\s*\S+)/) || [])[1] || '',
  };
  for (let i = hi + 1; i < g.length; i++) {
    const a = cell(i, 0);
    if (!a) break;                                   // 空行＝当月ブロック終端
    const rec = { teian: kpiNum(cell(i, 5)), clinic: cell(i, 1), breakdown: cell(i, 12) };
    if (a === '全社') out.total = rec;
    else if (a === '院 合計') out.byClinic[rec.clinic] = rec;
    else out.byStaff[a] = rec;
  }
  return (__funnelCache = out);
}

// ============================================================
// トライアル枠（今月の残り）— 各院ページ「個人の日次2指標」の直下（2026-11-02 竹中指示）
//   ルール: 施術者1人 月8件＝サブスク無料3件＋鍼灸保険無料5件。オーダー体験(4,400円)は有料なので枠に数えない。
//   元データ＝提案ファネルタブ末尾「トライアル枠（実行日ベース・施術者別）」ブロック（実施月 / 施術者 / 院 / サブスク無料 / 鍼灸保険無料 / オーダー体験 …）。
//   実施した月で数える（提案ファネル本体の「実行」＝提案月ベースとは別）。行が無い人＝今月の実施0件＝残り8件。
// ============================================================
let __tqCache;
function trialQuotaStats() {
  if (__tqCache !== undefined) return __tqCache;
  const g = kpiPersonalGrid;
  if (kpiPersonalError || !g) return (__tqCache = null);
  const cell = (i, j) => String(((g[i] || [])[j]) || '').trim();
  let si = -1;
  for (let i = 0; i < g.length; i++) { if (cell(i, 0).startsWith('トライアル枠')) { si = i; break; } }
  if (si < 0) return (__tqCache = null);
  const now = new Date();
  const label = `${now.getFullYear()}年${now.getMonth() + 1}月実施分`;
  const out = { byStaff: {}, label, found: true };
  for (let i = si + 2; i < g.length; i++) {           // si+1 = 見出し行
    const ym = cell(i, 0);
    if (!ym) break;
    if (ym !== label) continue;
    out.byStaff[cell(i, 1)] = { clinics: cell(i, 2), sub: kpiNum(cell(i, 3)), acu: kpiNum(cell(i, 4)), order: kpiNum(cell(i, 5)) };
  }
  return (__tqCache = out);
}
function trialQuotaHtml(name) {
  const Q = CONFIG.KPI.TRIAL_QUOTA || { total: 8, sub: 3, acu: 5 };
  const head = `<h3 class="kpi-h">トライアル枠（今月の残り）<span class="pd-goal">1人 月${Q.total}件＝サブスク無料${Q.sub}＋鍼灸保険無料${Q.acu}</span></h3>`;
  const wrap = inner => `<div class="kpi-block">${head}${inner}</div>`;
  const tq = trialQuotaStats();
  if (!tq) return wrap('<div class="kpi-note">トライアル枠の集計を準備中です（提案ファネルの毎時更新後に表示されます）。</div>');
  const staff = clinicStaffAny(name).filter(s => !(CONFIG.KPI.HIDE_STAFF || []).includes(s));
  if (!staff.length) return wrap('<div class="kpi-note">この院の施術者の記録がまだありません。</div>');
  const rows = staff.map(s => {
    const x = tq.byStaff[s] || { sub: 0, acu: 0, order: 0 };
    const used = Math.min(x.sub, Q.sub) + Math.min(x.acu, Q.acu);
    const remain = Math.max(0, Q.total - used);
    const cls = remain === 0 ? ' none' : (used > 0 ? ' hit' : '');
    return `<tr><td class="ft-label">${escHtml(s)}</td>
      <td><span class="pd-val${cls}">${remain}</span><span class="pd-sub">/ ${Q.total}件（実施 ${used}）</span></td>
      <td><span class="pd-val">${Math.max(0, Q.sub - x.sub)}</span><span class="pd-sub">/ ${Q.sub}（実施 ${x.sub}）</span></td>
      <td><span class="pd-val">${Math.max(0, Q.acu - x.acu)}</span><span class="pd-sub">/ ${Q.acu}（実施 ${x.acu}）</span></td>
      <td><span class="pd-val">${x.order}</span><span class="pd-sub">件（枠外・4,400円）</span></td></tr>`;
  }).join('');
  return wrap(`
      <div class="flow-table-wrap"><table class="flow-table pd-table">
        <thead><tr><th>施術者</th><th>残り枠</th><th>サブスク無料 残</th><th>鍼灸保険無料 残</th><th>オーダー体験</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="pd-note">${tq.label}。日計表の自費①〜④に入れた「トライアル○○」を実施として数えます（トライアルメンテナンス／美容鍼／エルビオ＝サブスク無料、トライアル鍼灸＝鍼灸保険無料、トライアルオーダー＝枠外）。残った枠は当月で終了。上限超え・同じ人に2回目・別価格は実行前に竹中へ相談。</div>`);
}

// ============================================================
// 紹介の声かけ 目標と実績 — 各院ページ「トライアル枠」の直下（2026-11-11 竹中指示）
//   元データ＝提案ファネルタブ末尾「紹介声かけ 目標と実績」ブロック（構築GAS sg_write_ が毎時書く）。
//   列: 月 / 施術者 / 院 / 月間目標 / 1日の目標 / 出勤日数(今日まで) / ここまでの目標 / 実績 / 今日の実績 / 達成率
//   目標＝行動計画（社員旅行で決めた数字）。実績＝日計表「紹介声かけ」✔。施術者「院合計」＝その院の行。
//   表示は 今月の実績/月間目標・今日/1日の目標・月間目標まであと（出勤日数・ここまでの目標は出さない＝竹中指示）。
// ============================================================
function shokaiGoalHtml(name) {
  const g = kpiPersonalGrid;
  if (kpiPersonalError || !g) return '';
  const cell = (i, j) => String(((g[i] || [])[j]) || '').trim();
  let si = -1;
  for (let i = 0; i < g.length; i++) { if (cell(i, 0).startsWith('紹介声かけ 目標と実績')) { si = i; break; } }
  if (si < 0) return '';
  const upd = (cell(si, 0).match(/更新 ([\d\/]+ [\d:]+)/) || [])[1] || '';
  const by = {}; let total = null;
  for (let i = si + 2; i < g.length; i++) {
    if (!cell(i, 0)) break;
    const x = { clinics: cell(i, 2), month: kpiNum(cell(i, 3)), perDay: cell(i, 4), toDate: kpiNum(cell(i, 6)), act: kpiNum(cell(i, 7)), today: kpiNum(cell(i, 8)), rate: cell(i, 9) };
    if (cell(i, 1) === '院合計') { if (x.clinics === name) total = x; } else by[cell(i, 1)] = x;
  }
  const staff = clinicStaffAny(name).filter(s => by[s]);
  if (!staff.length && !total) return '';
  const tr = (label, x, bold) => {
    const pct = x.month > 0 ? Math.round(x.act / x.month * 100) : 0;
    return `<tr${bold ? ' style="font-weight:700"' : ''}><td class="ft-label">${escHtml(label)}</td>
      <td><span class="pd-val">${escHtml(x.perDay || '—')}</span><span class="pd-sub">件 / 日</span></td>
      <td><span class="pd-val${pct >= 100 ? ' hit' : ''}">${x.act}</span><span class="pd-sub">/ ${x.month}件（${pct}%）</span></td>
      <td><span class="pd-val">${x.today}</span><span class="pd-sub">件</span></td>
      <td><span class="pd-val">${Math.max(0, x.month - x.act)}</span><span class="pd-sub">件</span></td></tr>`;
  };
  // 院合計の1日の目標＝この院を主所属（院欄の先頭）とする人の1日の目標の合計
  if (total) { const sum = Object.values(by).filter(x => x.clinics.split('・')[0] === name).reduce((a, x) => a + (parseFloat(x.perDay) || 0), 0); total.perDay = sum ? String(Math.round(sum * 10) / 10) : ''; }
  const rows = staff.map(s => tr(by[s].clinics.includes('・') ? `${s}（3院計）` : s, by[s], false)).join('') + (total ? tr(`${name} 合計`, total, true) : '');
  return `<div class="kpi-block"><h3 class="kpi-h">紹介の声かけ（目標と実績）<span class="pd-goal">${upd ? `更新 ${escHtml(upd)}・` : ''}毎時更新</span></h3>
      <div class="flow-table-wrap"><table class="flow-table pd-table" style="table-layout:fixed;width:100%"><colgroup><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:20%"></colgroup>
        <thead><tr><th>施術者</th><th>1日の目標</th><th>今月の実績 / 月間目標</th><th>今日</th><th>月間目標まであと</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="pd-note">目標＝社員旅行で決めた行動計画の月間目標・1日の目標。実績＝日計表の「紹介声かけ」✔。声をかけたら✔を入れると、次の毎時更新で数字が動きます。</div></div>`;
}

// 個人ランキング（2026-12-04 竹中指示: 12/2 全社総会で決めた行動計画を反映＝稼働率と、稼働率を上げる行動）
//   各院「件数の記録」（提案・LINE発信・ロープレ・鍛錬・紹介の声かけ）とは重ねない。旧: 提案数と目標（2026-11-28）。
//   期間＝当月1日〜昨日（当日は入力の途中なので入れない）。並び＝稼働率の高い順。
//   稼働率＝「個人日次」の 施術コマ ÷（実労働h×6）。自分の目標・想定着地＝各自の育成シート「N月 行動計画」の 必要な稼働率・1日の来院数（planExtra）。
//   1日の来院数（現在まで）＝担当来院 ÷ 来院のあった日数。担当来院・次の予約✔・3ステップ✔＝分析シート「行動チェック」タブ（kcData）。
function renderPersonalRanking() {
  const el = document.getElementById('personalRankingBody');
  if (!el) return;
  const pd = pdData();
  if (!pd) {
    el.innerHTML = `<div class="kpi-note">個人日次（分析シート）を読み込めませんでした。</div>`;
    return;
  }
  const today = dayKey(0), ym = today.slice(0, 7), mNum = Number(ym.slice(5));
  const hide = (CONFIG.KPI.HIDE_STAFF || []).concat(CONFIG.KPI.GMQF_HIDE || []);
  const ORDER = ['南砂', '塩浜', '東砂'];
  const by = {};
  let lastDay = '';
  Object.keys(pd.by).forEach(clinic => Object.keys(pd.by[clinic]).forEach(d => {
    if (d.slice(0, 7) !== ym || d >= today) return;
    pd.by[clinic][d].forEach(x => {
      if (hide.includes(x.staff) || !(x.hours > 0 || x.koma > 0)) return;
      const p = by[x.staff] || (by[x.staff] = { staff: x.staff, hours: 0, koma: 0, clinics: {}, visits: 0, yoyaku: 0, step3: 0, days: {} });
      p.hours += x.hours; p.koma += x.koma; p.clinics[clinic] = 1;
      if (d > lastDay) lastDay = d;
    });
  }));
  const list = Object.values(by);
  if (!list.length) {
    el.innerHTML = `<div class="kpi-note">今月の実績は、最初の診療日が終わると表示されます（当日分は入力の途中なので入れていません）。</div>`;
    return;
  }
  const kc = kcData();
  if (kc) kc.daily.forEach(x => {
    const p = by[x.staff];
    if (!p || x.d.slice(0, 7) !== ym || x.d >= today) return;
    p.visits += x.visits; p.yoyaku += x.yoyaku; p.step3 += x.step3;
    if (x.visits > 0) p.days[x.d] = 1;
  });
  const plan = planExtra();
  const planOk = plan.month === mNum + '月';
  const r1 = v => Math.round(v * 10) / 10;
  list.forEach(p => {
    p.rate = p.hours > 0 ? p.koma / (p.hours * 6) * 100 : null;
    const nDays = Object.keys(p.days).length;
    p.perDay = (kc && nDays > 0) ? r1(p.visits / nDays) : null;
    const e = planOk ? plan.by[p.staff] : null;
    p.goalRate = (e && e.rate != null) ? Math.round(e.rate) : null;
    p.goalVisits = (e && e.visits != null) ? r1(e.visits) : null;
    p.clinic = ORDER.filter(c => p.clinics[c]).join('・');
  });
  list.sort((a, b) => (b.rate == null ? -1 : b.rate) - (a.rate == null ? -1 : a.rate));
  const dash = '<span class="rk-muted">—</span>';
  const pct = v => Math.round(v) + '%';
  const goalCell = p => {
    if (p.goalRate == null) return `${dash}<span class="rk-sub">行動計画が未入力</span>`;
    if (p.rate == null) return `${p.goalRate}%`;
    const gap = p.goalRate - Math.round(p.rate);
    return `${p.goalRate}%<span class="rk-sub ${gap <= 0 ? 'rk-hit' : 'rk-gap'}">${gap <= 0 ? '達成中' : 'あと' + gap + 'ポイント'}</span>`;
  };
  const diffCell = (cur, goal) => {
    if (cur == null || goal == null) return dash;
    const d = r1(cur - goal);
    return `<span class="rk-big ${d >= 0 ? 'rk-hit' : 'rk-gap'}">${d >= 0 ? '＋' : '−'}${Math.abs(d).toFixed(1)}人</span>`;
  };
  const visitCells = (cur, goal) => `<td class="rk-sep">${cur == null ? dash : `<span class="rk-big">${cur.toFixed(1)}人</span>`}</td>
      <td>${goal == null ? dash : goal.toFixed(1) + '人'}</td>
      <td>${diffCell(cur, goal)}</td>`;
  const checkCells = p => {
    if (!kc || !p.visits) return `<td class="rk-sep">${dash}</td><td>${dash}</td>`;
    return `<td class="rk-sep"><span class="rk-big">${pct(p.yoyaku / p.visits * 100)}</span><span class="rk-sub">予約なしで帰った方 ${p.visits - p.yoyaku}人</span></td>
      <td><span class="rk-big">${pct(p.step3 / p.visits * 100)}</span><span class="rk-sub">${p.step3} / ${p.visits}回</span></td>`;
  };
  let html = `<div class="kpi-note" style="margin-bottom:8px">${ym.slice(0, 4)}年${mNum}月（1日〜${Number(lastDay.slice(8))}日）　並び＝今月の稼働率が高い順　📡 毎時更新</div>
  <div class="kpi-note" style="margin-bottom:8px">想定着地＝${mNum}月行動計画の「1日の来院数」（決めた個人利益に届く人数）／次の予約✔・3ステップ✔＝日計表のチェック／当日分は入力の途中なので入れていません</div>
  <div class="rank-table-wrap"><table class="rank-table rk-table">
    <thead>
      <tr><th rowspan="2">順位</th><th rowspan="2">施術者</th><th rowspan="2">院</th>
        <th class="rk-grp" colspan="2">稼働率</th><th class="rk-grp" colspan="3">1日の来院数</th><th class="rk-grp" colspan="2">稼働率を上げる行動</th></tr>
      <tr><th class="rk-sep">今月</th><th>自分の目標</th>
        <th class="rk-sep">現在まで</th><th>想定着地</th><th>差分</th>
        <th class="rk-sep">次の予約✔</th><th>3ステップ✔</th></tr>
    </thead><tbody>`;
  const tot = { hours: 0, koma: 0, visits: 0, yoyaku: 0, step3: 0, cur: 0, goal: 0, curN: 0, goalN: 0 };
  list.forEach((p, k) => {
    const pos = k + 1;
    const medal = pos === 1 ? '🥇' : pos === 2 ? '🥈' : pos === 3 ? '🥉' : String(pos);
    const hit = p.rate != null && p.goalRate != null && Math.round(p.rate) >= p.goalRate;
    tot.hours += p.hours; tot.koma += p.koma; tot.visits += p.visits; tot.yoyaku += p.yoyaku; tot.step3 += p.step3;
    if (p.perDay != null) { tot.cur += p.perDay; tot.curN++; }
    if (p.goalVisits != null) { tot.goal += p.goalVisits; tot.goalN++; }
    html += `<tr>
      <td class="rank-pos">${medal}</td>
      <td class="rank-name">${escHtml(p.staff)}</td>
      <td class="rank-clinic">${escHtml(p.clinic)}</td>
      <td class="rk-sep">${p.rate == null ? dash : `<span class="rk-big${hit ? ' rk-hit' : ''}">${pct(p.rate)}</span>`}</td>
      <td>${goalCell(p)}</td>
      ${visitCells(p.perDay, p.goalVisits)}
      ${checkCells(p)}
    </tr>`;
  });
  const n = list.length;
  html += `<tr class="rank-total">
      <td></td><td class="rank-name">${n}名</td><td class="rank-clinic"></td>
      <td class="rk-sep">${tot.hours > 0 ? `<span class="rk-big">${pct(tot.koma / (tot.hours * 6) * 100)}</span>` : dash}</td>
      <td>${dash}</td>
      ${visitCells(tot.curN === n ? r1(tot.cur) : null, tot.goalN === n ? r1(tot.goal) : null)}
      ${checkCells(tot)}
    </tr>`;
  html += `</tbody></table></div>`;
  el.innerHTML = html;
}

// 月1回の方への連絡 — 各院ページ「紹介の声かけ」の直下（2026-12-04 竹中指示）
//   元データ＝分析シート「行動チェック」タブの「月1回の方」ブロック（各院の日計表「月1回の方」タブを 院×主担当 で数えたもの）。
//   日計表にタブが無い月はブロックごと出さない。HIDE_STAFF・「他」は「そのほか」にまとめる（院の合計は日計表のタブと同じ人数）。
function tsuki1Html(name) {
  const kc = kcData();
  if (!kc) return '';
  const rows = kc.tsuki1.filter(x => x.clinic === name);
  if (!rows.length) return '';
  const hide = CONFIG.KPI.HIDE_STAFF || [];
  const keys = ['target', 'told', 'came', 'twice'];
  const list = [], other = { staff: 'そのほか', target: 0, told: 0, came: 0, twice: 0 }, tot = { target: 0, told: 0, came: 0, twice: 0 };
  rows.forEach(x => {
    keys.forEach(k => { tot[k] += x[k]; });
    if (hide.includes(x.staff) || x.staff === '他' || x.staff === '（担当なし）') keys.forEach(k => { other[k] += x[k]; });
    else list.push(x);
  });
  list.sort((a, b) => b.target - a.target);
  if (other.target) list.push(other);
  const tr = (label, x, bold) => `<tr${bold ? ' style="font-weight:700"' : ''}><td class="ft-label">${escHtml(label)}</td>
      <td><span class="pd-val">${x.target}</span><span class="pd-sub">人</span></td>
      <td><span class="pd-val${x.target > 0 && x.told >= x.target ? ' hit' : ''}">${x.told}</span><span class="pd-sub">人</span></td>
      <td><span class="pd-val">${x.came}</span><span class="pd-sub">人</span></td>
      <td><span class="pd-val">${x.twice}</span><span class="pd-sub">人</span></td></tr>`;
  return `<div class="kpi-block"><h3 class="kpi-h">月1回の方への連絡<span class="pd-goal">${kc.upd ? `更新 ${escHtml(kc.upd)}・` : ''}毎時更新</span></h3>
      <div class="flow-table-wrap"><table class="flow-table pd-table" style="table-layout:fixed;width:100%"><colgroup><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:20%"></colgroup>
        <thead><tr><th>主担当</th><th>対象</th><th>伝えた</th><th>今月 来院した</th><th>月2回になった</th></tr></thead>
        <tbody>${list.map(x => tr(x.staff, x, false)).join('')}${tr(`${name} 合計`, tot, true)}</tbody>
      </table></div>
      <div class="pd-note">対象＝先月の来院が1回だけの既存の方。日計表の「月1回の方」タブで、次回の目安を伝えた日を「伝えた日」に入れると、次の毎時更新で数字が動きます。</div></div>`;
}

// ============================================================
// 個人利益（G=MQ-F）ランキング（2026-11-20 竹中指示）
//   表示元＝分析シート「G=MQ-F」タブ（構築GAS buildGmqfTab_ が毎時更新）。式と入力値（M率・F）はシート側が正本。
//   列: 0施術者 1所属院 2 G(着地予測) 6稼働率 7コマ単価 11個人売上(着地予測)。並びは G(着地予測) の高い順。
//   予想稼働率・予想コマ単価＝今のペースが月末まで続いた場合の値（着地予測は売上を日数で伸ばす計算なので、今月の累計と同じ値になる）。
// ============================================================
let kpiGmqfGrid = null;
let kpiGmqfError = false;

async function loadGmqf() {
  try {
    kpiGmqfGrid = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.GMQF_TAB);
    kpiGmqfError = false;
  } catch (err) {
    console.warn('G=MQ-F 読込失敗:', err);
    kpiGmqfError = true;
  }
}

function renderGmqf() {
  const el = document.getElementById('gmqfBody');
  if (!el) return;
  if (kpiGmqfError || !kpiGmqfGrid) {
    el.innerHTML = `<div class="kpi-note">G=MQ-F（分析シート）を読み込めませんでした。</div>`;
    return;
  }
  const g = kpiGmqfGrid;
  const cell = (i, j) => String(((g[i] || [])[j]) == null ? '' : (g[i] || [])[j]).trim();
  let hi = -1;
  for (let i = 0; i < g.length; i++) { if (cell(i, 0) === '施術者') { hi = i; break; } }
  if (hi < 0) {
    el.innerHTML = `<div class="kpi-note">G=MQ-F のデータがまだありません（毎時更新）。</div>`;
    return;
  }
  const hide = (CONFIG.KPI.HIDE_STAFF || []).concat(CONFIG.KPI.GMQF_HIDE || []);
  const goal = CONFIG.KPI.GMQF_GOAL || 200000;
  const list = [];
  for (let i = hi + 1; i < g.length; i++) {
    const staff = cell(i, 0);
    if (!staff || /名合計$/.test(staff)) break;
    if (hide.includes(staff)) continue;
    list.push({ staff, clinic: cell(i, 1), g: kpiNum(cell(i, 2)), rate: cell(i, 6), unit: cell(i, 7), proj: kpiNum(cell(i, 11)) });
  }
  if (!list.length) {
    el.innerHTML = `<div class="kpi-note">今月の個人実績はまだありません（毎時更新）。</div>`;
    return;
  }
  list.sort((a, b) => b.g - a.g);
  const signed = n => (n < 0 ? '−' : '') + yenFmt(Math.abs(n));
  const title = cell(0, 0).replace(/^.*｜/, '');
  const mRate = cell(4, 1), fixed = cell(5, 1);
  // N月に決めた個人利益（各自の育成シート「N月 行動計画」・12/2 全社総会）2026-12-04 竹中指示。表の月と行動計画の月が同じときだけ出す
  const plan = planExtra();
  const planOn = !!plan.month && title.includes('年' + plan.month);
  const kime = st => (planOn && plan.by[st] && plan.by[st].profit != null) ? plan.by[st].profit : null;
  const withK = list.filter(x => kime(x.staff) != null);
  let kimeHtml = '';
  if (withK.length) {
    const sumK = withK.reduce((t, x) => t + kime(x.staff), 0), sumG = withK.reduce((t, x) => t + x.g, 0), gapK = sumK - sumG;
    kimeHtml = `<div class="kpi-block"><h3 class="kpi-h">${escHtml(plan.month)}に決めた個人利益（${withK.length}名合計）</h3>
    <div class="kpi-cards" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
      <div class="kpi-card"><div class="kpi-card-label">決めた額（${withK.length}名合計）</div><div class="kpi-card-big">${signed(sumK)}</div><div class="kpi-card-sub">各自が行動計画で決めた額の合計</div></div>
      <div class="kpi-card budget-${gapK <= 0 ? 'green' : (sumG >= 0 ? 'yellow' : 'red')}"><div class="kpi-card-label">着地予想（${withK.length}名合計）</div><div class="kpi-card-big">${signed(sumG)}</div><div class="kpi-card-sub">今のペースで月末まで進んだ場合</div></div>
      <div class="kpi-card"><div class="kpi-card-label">決めた額まで</div><div class="kpi-card-big">${gapK <= 0 ? '達成' : 'あと ' + yenFmt(gapK)}</div><div class="kpi-card-sub">${withK.length}名合計</div></div>
    </div></div>`;
  }
  // 冒頭＝表示している人数の平均（目標と着地予想）2026-11-20 竹中指示
  const avgG = Math.round(list.reduce((t, x) => t + x.g, 0) / list.length);
  const avgProj = Math.round(list.reduce((t, x) => t + x.proj, 0) / list.length);
  const avgGap = goal - avgG;
  const avgBand = avgGap <= 0 ? 'green' : (avgG >= 0 ? 'yellow' : 'red');
  let html = kimeHtml + `<div class="kpi-block"><h3 class="kpi-h">${list.length}人平均の個人利益</h3>
    <div class="kpi-cards" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
      <div class="kpi-card"><div class="kpi-card-label">目標</div><div class="kpi-card-big">${yenFmt(goal)}</div><div class="kpi-card-sub">個人利益 1人あたり</div></div>
      <div class="kpi-card budget-${avgBand}"><div class="kpi-card-label">着地予想（${list.length}人平均）</div><div class="kpi-card-big">${signed(avgG)}</div><div class="kpi-card-sub">個人売上の着地予想 平均 ${yenFmt(avgProj)}</div></div>
      <div class="kpi-card"><div class="kpi-card-label">目標まで</div><div class="kpi-card-big">${avgGap <= 0 ? '達成' : 'あと ' + yenFmt(avgGap)}</div><div class="kpi-card-sub">${avgGap <= 0 ? '平均で目標を ' + yenFmt(-avgGap) + ' 上回る予想' : '1人あたりの平均'}</div></div>
    </div></div>
  <div class="kpi-note" style="margin-bottom:8px">${escHtml(title)}　📡 毎時更新</div>
  <div class="kpi-note" style="margin-bottom:8px">個人利益（G）＝個人売上 × ${escHtml(mRate || '87%')} − 固定費 ${escHtml(fixed || '¥1,000,000')}。月の途中なので、今のペースで月末まで進んだ場合の予想で並べています。目標は個人利益 ${yenFmt(goal)}。</div>
  <div class="rank-table-wrap"><table class="rank-table">
    <thead><tr><th>順位</th><th>施術者</th><th>院</th><th>個人利益（予想）</th>${withK.length ? `<th class="rk-sep">${escHtml(plan.month)}に決めた額</th><th>決めた額まで</th>` : ''}<th${withK.length ? ' class="rk-sep"' : ''}>20万円まで</th><th>個人売上（予想）</th><th>予想稼働率</th><th>予想コマ単価</th></tr></thead><tbody>`;
  list.forEach((x, k) => {
    const pos = k + 1;
    const medal = pos === 1 ? '🥇' : pos === 2 ? '🥈' : pos === 3 ? '🥉' : String(pos);
    const gap = goal - x.g;
    const kk = kime(x.staff);
    html += `<tr class="${gap <= 0 ? 'rank-green' : ''}">
      <td class="rank-pos">${medal}</td>
      <td class="rank-name">${escHtml(x.staff)}</td>
      <td class="rank-clinic">${escHtml(x.clinic)}</td>
      <td class="rank-sales"${x.g < 0 ? ' style="color:#b91c1c"' : ''}>${signed(x.g)}</td>
      ${withK.length ? (kk == null ? '<td class="rk-sep">—</td><td>—</td>' : `<td class="rk-sep" style="font-weight:700">${signed(kk)}</td><td>${kk - x.g <= 0 ? '達成' : 'あと ' + yenFmt(kk - x.g)}</td>`) : ''}
      <td${withK.length ? ' class="rk-sep"' : ''}>${gap <= 0 ? '達成' : 'あと ' + yenFmt(gap)}</td>
      <td>${yenFmt(x.proj)}</td>
      <td>${escHtml(x.rate || '—')}</td>
      <td>${escHtml(x.unit || '—')}</td>
    </tr>`;
  });
  html += `</tbody></table></div>
  <div class="kpi-note" style="margin-top:6px">予想稼働率・予想コマ単価＝今月ここまでの累計の値（このペースが月末まで続いた場合）。稼働率＝施術コマ ÷（実労働時間×6コマ）／コマ単価＝個人売上 ÷ コマ数（サブスク消化・検査のコマは除く）。</div>`;
  el.innerHTML = html;
}

// ============================================================
// 上半期（2027-01-01 竹中指示で下半期から入れ替え。変数名は kahanki のまま）＝分析シート「上半期」タブ（構築GAS kh_build_ が毎時更新）をそのまま表示
//   列（院・個人とも同じ）: 0名前 1所属院 2月予算 3〜8＝1〜6月 9月平均（確定した月） 10月平均の予算比 11半期予算 12半期実績 13半期達成度
//   色＝月平均の予算比（🟢100以上／🟡80〜99／🔴79以下＝ほかの表と同じ区切り）。今月（途中）は予算比を出さない。
// ============================================================
let kpiKahankiGrid = null;
let kpiKahankiError = false;

async function loadKahanki() {
  try {
    kpiKahankiGrid = await fetchSheet(CONFIG.KPI.ANALYSIS_ID, CONFIG.KPI.KAHANKI_TAB);
    kpiKahankiError = false;
  } catch (err) {
    console.warn('上半期 読込失敗:', err);
    kpiKahankiError = true;
  }
}

function renderKahanki() {
  const el = document.getElementById('kahankiBody');
  if (!el) return;
  if (kpiKahankiError || !kpiKahankiGrid) {
    el.innerHTML = `<div class="kpi-note">上半期（分析シート）を読み込めませんでした。</div>`;
    return;
  }
  const g = kpiKahankiGrid;
  const cell = (i, j) => String(((g[i] || [])[j]) == null ? '' : (g[i] || [])[j]).trim();
  const block = first => {
    let hi = -1;
    for (let i = 0; i < g.length; i++) { if (cell(i, 0) === first) { hi = i; break; } }
    if (hi < 0) return null;
    const rows = [];
    for (let i = hi + 1; i < g.length && cell(i, 0); i++) rows.push((g[i] || []).map(x => String(x == null ? '' : x).trim()));
    return { head: (g[hi] || []).map(x => String(x == null ? '' : x).trim()), rows };
  };
  const bc = block('院'), bp = block('施術者');
  if (!bc || !bp) {
    el.innerHTML = `<div class="kpi-note">上半期のデータがまだありません（毎時更新）。</div>`;
    return;
  }
  const man = s => (s === '' || s == null) ? '—' : (Math.round(kpiNum(s) / 1000) / 10).toFixed(1) + '万';
  const pctNum = s => parseFloat(String(s).replace(/[^0-9.\-]/g, '')) || 0;   // 「83.5%」→ 83.5（kpiNum は小数点を落とすので使わない）
  const bandOf = (r) => /合計$/.test(r[0]) ? 'total' : (r[10] ? paceBand(pctNum(r[10])) : 'gray');

  const cards = b => `<div class="kpi-cards" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">` + b.rows.map(r => {
    const band = r[10] ? paceBand(pctNum(r[10])) : 'gray';
    return `<div class="kpi-card budget-${band}"><div class="kpi-card-label">${escHtml(r[0])}</div>
      <div class="kpi-card-big">${escHtml(r[10] || '—')}</div>
      <div class="kpi-card-sub">月平均 ${man(r[9])} ／ 月予算 ${man(r[2])}</div></div>`;
  }).join('') + `</div>`;

  const table = (b, withClinic) => {
    const h = b.head;
    let html = `<div class="rank-table-wrap"><table class="rank-table personal-table kh-table"><thead><tr><th>${escHtml(h[0])}</th>${withClinic ? '<th>院</th>' : ''}<th>月予算</th>`;
    for (let c = 3; c <= 8; c++) html += `<th>${escHtml(h[c])}</th>`;
    html += `<th>${escHtml(h[9])}</th><th>予算比</th><th>半期の実績 ／ 予算</th><th>半期達成度</th></tr></thead><tbody>`;
    b.rows.forEach(r => {
      const bud = kpiNum(r[2]);
      html += `<tr class="rank-${bandOf(r)}"><td class="rank-name">${escHtml(r[0])}</td>${withClinic ? `<td class="rank-clinic">${escHtml(r[1])}</td>` : ''}<td>${man(r[2])}</td>`;
      for (let c = 3; c <= 8; c++) {
        const live = /途中/.test(h[c]);
        const p = (!live && r[c] && bud > 0) ? Math.round(kpiNum(r[c]) / bud * 100) + '%' : '';
        html += `<td${live ? ' class="kh-live"' : ''}>${man(r[c])}${p ? `<span class="kh-pct">${p}</span>` : ''}</td>`;
      }
      html += `<td class="kh-avg">${man(r[9])}</td><td class="rank-sales kh-avg">${escHtml(r[10] || '—')}</td><td>${man(r[12])} ／ ${man(r[11])}</td><td>${escHtml(r[13] || '—')}</td></tr>`;
    });
    return html + `</tbody></table></div>`;
  };

  const avgLab = bc.head[9] || '月平均';
  const liveLab = bc.head.slice(3, 9).find(x => /途中/.test(x));
  el.innerHTML = `<div class="kpi-block"><h3 class="kpi-h">院の${escHtml(avgLab)}÷ 月予算</h3>${cards(bc)}</div>
  <div class="kpi-block"><h3 class="kpi-h">院の予算と実績</h3>${table(bc, false)}</div>
  <div class="kpi-block"><h3 class="kpi-h">個人の予算と実績</h3>${table(bp, true)}</div>
  <div class="kpi-note">月ごとの数字の下の％は、その月の予算比です。月平均は確定した月だけで計算しています${liveLab ? '（' + escHtml(liveLab.replace('（途中）', '')) + 'は今日までの累計）' : ''}。院の実績にはサブスクの引き落とし分を含みます（個人には含みません）。色は月平均の予算比 🟢100以上・🟡80〜99・🔴79以下。📡 毎時更新</div>`;
}
