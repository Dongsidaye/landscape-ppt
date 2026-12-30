/* ==========================================================================
   全局经济技术指标台账 ({{变量}}) & 全册数字一致性体检 UI (studio/src/variables-ui.js)
   - 零顶栏膨胀：挂入「体检」弹窗（全册数字打架审查 + 一键打开指标台账）与方案大厅
   - 修改任意指标立即全册 30 页实时联动更新，并 1:1 导出至原生 PPTX 与高清 PDF
   ========================================================================== */

import { attachLensToElement, syncOpticalLenses } from './optical-lens.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const DEFAULT_VARS = [
  { key: '总用地面积', value: '32800', unit: '㎡' },
  { key: '景观面积', value: '24600', unit: '㎡' },
  { key: '绿地率', value: '35.2', unit: '%' },
  { key: '示范区面积', value: '3800', unit: '㎡' },
  { key: '单方造价', value: '680', unit: '元/㎡' },
];

export function initVariablesAndConsistency(hooks) {
  const { getDeck, pushUndo, scheduleAutoSave, renderAll, goTo, showToast } = hooks;

  // 1) 全局指标台账整块液态玻璃弹窗 (#variablesModal)
  const backdrop = document.createElement('div');
  backdrop.id = 'variablesModal';
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-box modal-vars">
      <div class="vm-head">
        <div>
          <strong>全局经济技术指标台账（单源真理 · 全册联动）</strong>
          <div class="insp-hint">在任意文本框、表格或汇报讲稿中写入 <code>{{指标名}}</code>，修改此处即全册同步更新并导出至 PPTX/PDF。</div>
        </div>
        <button type="button" id="vmBtnClose" class="qa-btn icon-pill" title="关闭">✕</button>
      </div>

      <div class="vm-toolbar">
        <button type="button" id="vmBtnAdd" class="qa-btn">+ 新增指标变量</button>
        <label class="qa-btn" style="cursor:pointer;">
          导入 Excel / CSV 指标表
          <input id="vmExcelInput" type="file" accept=".xlsx,.csv,.txt" style="display:none" />
        </label>
        <button type="button" id="vmBtnAudit" class="qa-btn" style="margin-left:auto;">立即复核全册数字一致性</button>
      </div>

      <div id="vmRows" class="vm-rows"></div>

      <div id="vmAuditInline" class="vm-audit-box" hidden></div>

      <div class="vm-foot">
        <span class="insp-hint">内置保留变量：<code>{{项目名}}</code>、<code>{{汇报阶段}}</code> 自动跟随项目元数据。</span>
        <button type="button" id="vmBtnDone" class="qa-btn primary">完成并同步画布</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);
  attachLensToElement(backdrop.querySelector('.modal-box'));

  const rowsWrap = backdrop.querySelector('#vmRows');
  const auditInline = backdrop.querySelector('#vmAuditInline');

  function readVariables() {
    const deck = getDeck();
    return Array.isArray(deck?.variables) ? deck.variables : [];
  }

  function ensureVariables() {
    const deck = getDeck();
    if (!deck) return [];
    if (!Array.isArray(deck.variables)) deck.variables = [];
    return deck.variables;
  }

  function renderRows() {
    const vars = readVariables();
    rowsWrap.innerHTML = '';
    if (!vars.length) {
      rowsWrap.innerHTML = '<div class="vm-empty">暂无自定义指标变量，点击上方「+ 新增指标变量」或导入 Excel 指标表。<button type="button" id="vmBtnSeedDefaults" class="qa-btn" style="margin-left:10px;">填入 5 项常用示范指标</button></div>';
      rowsWrap.querySelector('#vmBtnSeedDefaults')?.addEventListener('click', () => {
        pushUndo();
        const target = ensureVariables();
        DEFAULT_VARS.forEach((v) => target.push({ ...v }));
        scheduleAutoSave();
        renderRows();
        renderAll();
      });
      return;
    }
    vars.forEach((v, idx) => {
      const row = document.createElement('div');
      row.className = 'vm-row';
      row.innerHTML = `
        <input type="text" class="vm-inp vm-k" value="${esc(v.key)}" placeholder="指标名（如：绿地率）" />
        <input type="text" class="vm-inp vm-v" value="${esc(v.value)}" placeholder="数值（如：35.2）" />
        <input type="text" class="vm-inp vm-u" value="${esc(v.unit || '')}" placeholder="单位（如：%）" />
        <button type="button" class="qa-btn vm-copy" title="复制变量引用语法">复制 {{}}</button>
        <button type="button" class="qa-btn danger vm-del" title="删除">✕</button>
      `;
      const kInp = row.querySelector('.vm-k');
      const vInp = row.querySelector('.vm-v');
      const uInp = row.querySelector('.vm-u');
      const sync = () => {
        v.key = kInp.value.trim();
        v.value = vInp.value.trim();
        v.unit = uInp.value.trim();
        scheduleAutoSave();
        renderAll();
      };
      kInp.addEventListener('change', () => { pushUndo(); sync(); });
      for (const field of [vInp,uInp]) {
        let editing=false;
        field.addEventListener('blur',()=>{ editing=false; });
        field.addEventListener('input',()=>{
          if(!editing) { pushUndo(); editing=true; }
          sync();
        });
      }
      row.querySelector('.vm-copy').addEventListener('click', async () => {
        const token = `{{${v.key || '指标名'}}}`;
        try { await navigator.clipboard.writeText(token); } catch (_) {}
        showToast(`已复制变量引用 ${token}，粘贴到任意页面即可全册联动`, 2600);
      });
      row.querySelector('.vm-del').addEventListener('click', () => {
        pushUndo();
        vars.splice(idx, 1);
        scheduleAutoSave();
        renderRows();
        renderAll();
      });
      rowsWrap.appendChild(row);
    });
  }

  async function runAudit() {
    const res = await fetch('api/project/consistency-audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck: getDeck() }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function open() {
    backdrop.classList.add('open');
    auditInline.hidden = true;
    renderRows();
    syncOpticalLenses();
    setTimeout(() => syncOpticalLenses(), 280);
  }

  function close() {
    backdrop.classList.remove('open');
  }

  backdrop.querySelector('#vmBtnClose').addEventListener('click', close);
  backdrop.querySelector('#vmBtnDone').addEventListener('click', () => { close(); renderAll(); });
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

  backdrop.querySelector('#vmBtnAdd').addEventListener('click', () => {
    pushUndo();
    ensureVariables().push({ key: '新指标', value: '', unit: '' });
    scheduleAutoSave();
    renderRows();
  });

  backdrop.querySelector('#vmExcelInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      let body;
      if (/\.(csv|txt)$/i.test(file.name)) {
        body = { text: await file.text() };
      } else {
        const b64 = await new Promise((resolve, reject) => {
          const rd = new FileReader();
          rd.onload = () => resolve(rd.result);
          rd.onerror = reject;
          rd.readAsDataURL(file);
        });
        body = { dataBase64: b64 };
      }
      const res = await fetch('api/project/variables/from-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (!data.variables?.length) {
        showToast('未在文件中识别到有效的两列指标数据', 3000);
        return;
      }
      pushUndo();
      const vars = ensureVariables();
      data.variables.forEach((nv) => {
        const hit = vars.find((x) => x.key === nv.key);
        if (hit) { hit.value = nv.value; if (nv.unit) hit.unit = nv.unit; }
        else vars.push(nv);
      });
      scheduleAutoSave();
      renderRows();
      renderAll();
      showToast(`已从表格同步 ${data.count} 项全局经济技术指标`, 3200);
    } catch (err) {
      showToast(`导入指标表失败：${err.message}`, 3600);
    }
  });

  backdrop.querySelector('#vmBtnAudit').addEventListener('click', async () => {
    try {
      const data = await runAudit();
      auditInline.hidden = false;
      if (!data.issues.length) {
        auditInline.className = 'vm-audit-box ok';
        auditInline.textContent = `✓ 全册一致性通过：已交叉检查 ${data.checkedMetrics} 类核心经济指标与 ${data.variableCount} 个变量，未发现数字打架或未定义变量。`;
      } else {
        auditInline.className = 'vm-audit-box warn';
        auditInline.innerHTML = `<strong>发现 ${data.issueCount} 项数字一致性告警：</strong>` + data.issues.map((it) => (
          `<div class="vm-audit-item"><span>${esc(it.title)} — ${esc(it.desc)}</span><button type="button" class="qa-btn" data-jump="${it.slideIdx}">定位 P${String(it.slideNum).padStart(2, '0')}</button></div>`
        )).join('');
        auditInline.querySelectorAll('[data-jump]').forEach((b) => {
          b.addEventListener('click', () => { close(); goTo(Number(b.dataset.jump)); });
        });
      }
    } catch (err) {
      showToast(`一致性检查失败：${err.message}`, 3600);
    }
  });

  // 2) 在现有体检弹窗 (#preflightModal) 内注入「全册数字一致性体检 + 指标台账入口」卡片
  const preflightModal = document.getElementById('preflightModal');
  const preflightSummary = document.getElementById('preflightSummary');
  let consBox = null;

  function ensurePreflightConsistencyCard() {
    if (!preflightModal || !preflightSummary) return null;
    if (consBox && consBox.isConnected) return consBox;
    consBox = document.createElement('div');
    consBox.id = 'pfConsistencyCard';
    consBox.className = 'dh-card';
    consBox.innerHTML = `
      <div class="dh-row">
        <div class="dh-info">
          <strong>全册经济技术指标一致性体检（防面积 / 绿地率 / 造价数字打架）</strong>
          <div id="pfConsStatus" class="dh-sub">正在交叉核验全册可见页与讲稿中的核心数字...</div>
        </div>
        <div class="dh-actions">
          <button type="button" id="pfBtnOpenVars" class="qa-btn">打开指标台账 ({{}})</button>
        </div>
      </div>
      <div id="pfConsList" class="dh-list" hidden></div>
    `;
    const anchor = document.getElementById('pfHygieneCard') || preflightSummary;
    anchor.insertAdjacentElement('afterend', consBox);
    consBox.querySelector('#pfBtnOpenVars').addEventListener('click', () => {
      preflightModal.classList.remove('open');
      open();
    });
    return consBox;
  }

  async function refreshPreflightConsistency() {
    const box = ensurePreflightConsistencyCard();
    if (!box) return;
    const statusEl = box.querySelector('#pfConsStatus');
    const listEl = box.querySelector('#pfConsList');
    try {
      const data = await runAudit();
      if (!data.issues.length) {
        statusEl.textContent = `✓ 全册数字一致：已交叉核验 ${data.checkedMetrics} 类经济指标与 ${data.variableCount} 个全局变量，0 处数字打架。`;
        listEl.hidden = true;
      } else {
        statusEl.textContent = `发现 ${data.issueCount} 项数字冲突或未定义变量，建议点击定位统一改用 {{变量}}。`;
        listEl.hidden = false;
        listEl.innerHTML = data.issues.map((it) => `
          <div class="dh-orphan-row">
            <span><strong>${esc(it.title)}</strong> · ${esc(it.desc)}</span>
            <button type="button" class="qa-btn" style="height:22px;padding:0 8px;font-size:11px;" data-cons-jump="${it.slideIdx}">定位 P${String(it.slideNum).padStart(2, '0')}</button>
          </div>
        `).join('');
        listEl.querySelectorAll('[data-cons-jump]').forEach((b) => {
          b.addEventListener('click', () => {
            preflightModal.classList.remove('open');
            goTo(Number(b.dataset.consJump));
          });
        });
      }
    } catch (err) {
      statusEl.textContent = `一致性核验失败：${err.message}`;
    }
  }

  document.getElementById('btnPreflight')?.addEventListener('click', () => setTimeout(refreshPreflightConsistency, 90));
  document.getElementById('btnRerunPreflight')?.addEventListener('click', () => setTimeout(refreshPreflightConsistency, 90));

  return { open, close, refreshPreflightConsistency };
}
