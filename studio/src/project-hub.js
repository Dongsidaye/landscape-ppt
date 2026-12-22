/* ==========================================================================
   方案大厅 (Project Hub)、可视化新建向导、跨方案抽页 & 多语言派生 (studio/src/project-hub.js)
   - 点击左上角品牌标识 (.brand-lockup) 即可呼出整块液态玻璃方案大厅，零顶栏膨胀
   - Tab 1: 本机方案大厅（封面缩略图卡片墙、一键切换项目）
   - Tab 2: 可视化新建向导（前期策略册 / 概念全套 / 自定义模块勾选）
   - Tab 3: 跨方案抽页器（浏览另一项目或 .lppt 包页面缩略图，勾选抽入并自动适配皮肤）
   - Tab 4: 一键多语言派生（港台繁体 / 中英双语 / 国际竞赛纯英独立副本，不改中文母稿）
   ========================================================================== */

import { attachLensToElement, syncOpticalLenses } from './optical-lens.js';
import { syncGlassGlider } from './glass-fx.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const THEME_DOTS = {
  'black-gold': ['#0E0E10', '#F9D177'],
  'sandstone-gold': ['#E7E2DB', '#8C7355'],
  'emerald-gold': ['#0D1D18', '#F9D177'],
  'obsidian-amber': ['#19171A', '#FFCC66'],
  'deep-teal-gold': ['#0D1D25', '#C1AA81'],
  'obsidian-green': ['#0D0D0D', '#70AD47'],
};

const WIZARD_ARCHETYPES = [
  ['T01', '封面页'], ['T02', '目录页'], ['T03', '章节扉页'], ['T04', '二级分区'],
  ['T05A', '纯文纪要'], ['T05B', '图文闭环'], ['T06', '调整对比'],
  ['T07A', '概念海报'], ['T07B', '文化基因'], ['T08', '客群分析'],
  ['T09', '总图与分析'], ['T10', '节点效果图'], ['T11A', '材质拼板'],
  ['T11B', '苗木矩阵'], ['T12', '成本概算'], ['T13', '封底致谢'],
  ['T14', '区位解读'], ['T15', '策略价值柱'], ['T16', '节点放大平'],
];

const WIZARD_T09_MODES = [
  ['plan', '总平面'], ['structure', '结构'], ['vehicle', '车行'], ['pedestrian', '人行'],
  ['fire', '消防'], ['boundary', '围墙'], ['green', '绿地'], ['elevation', '竖向'],
  ['utility', '管井'], ['sightline', '视线'], ['scale', '尺度'], ['visit', '参观动线'],
];

export function initProjectHub(hooks) {
  const { getDeck, getCurrentIdx, flushSave, pushUndo, replaceDeck, setDeckRevision, showToast, openVariablesModal } = hooks;

  const backdrop = document.createElement('div');
  backdrop.id = 'projectHubModal';
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-box modal-hub">
      <div class="hub-head">
        <div class="hub-head-l">
          <strong>Landscape Studio 方案大厅</strong>
          <span id="hubCountBadge" class="hub-badge">加载中...</span>
        </div>
        <div class="lg-segmented hub-tabs" role="tablist">
          <div class="lg-glider" aria-hidden="true"></div>
          <button type="button" class="modal-tab active" data-hub-tab="projects">方案大厅</button>
          <button type="button" class="modal-tab" data-hub-tab="wizard">新建向导</button>
          <button type="button" class="modal-tab" data-hub-tab="cherry">跨方案抽页</button>
          <button type="button" class="modal-tab" data-hub-tab="localize">多语言派生</button>
        </div>
        <button type="button" id="hubBtnClose" class="qa-btn icon-pill" title="关闭">✕</button>
      </div>

      <div class="hub-body">
        <!-- Tab 1: 本机方案大厅 -->
        <div id="hubPaneProjects" class="hub-pane">
          <div class="hub-toolbar">
            <input id="hubSearchInput" type="text" class="hub-inp" placeholder="搜索本机方案名称、目录或汇报阶段..." />
            <button type="button" id="hubBtnRefresh" class="qa-btn">刷新大厅</button>
            <button type="button" id="hubBtnOpenVars" class="qa-btn">全局指标台账 ({{}})</button>
          </div>
          <div id="hubProjectGrid" class="hub-grid"></div>
        </div>

        <!-- Tab 2: 可视化新建方案向导 -->
        <div id="hubPaneWizard" class="hub-pane" hidden>
          <div class="hub-card hub-wizard-card">
            <div class="hub-wiz-grid">
              <label class="hub-field">
                <span>项目全称</span>
                <input id="wizTitle" type="text" class="hub-inp" value="云栖东方 · 住宅景观方案" />
              </label>
              <label class="hub-field">
                <span>汇报阶段</span>
                <input id="wizStage" type="text" class="hub-inp" value="概念方案汇报" />
              </label>
              <label class="hub-field">
                <span>气候带 / 本土苗木库</span>
                <select id="wizRegion" class="hub-select">
                  <option value="east">华东 · 江浙沪</option>
                  <option value="south">华南 · 闽粤琼</option>
                  <option value="north">华北 · 京津鲁</option>
                  <option value="southwest">西南 · 川渝滇</option>
                  <option value="central">华中 · 两湖中原</option>
                  <option value="northeast">东北 · 严寒地区</option>
                </select>
              </label>
              <label class="hub-field">
                <span>视觉皮肤预设</span>
                <select id="wizTheme" class="hub-select">
                  <option value="sandstone-gold">2026 暖沙雅韵（轻奢浅暖沙）</option>
                  <option value="black-gold">2026 黑金鎏光（经典暗金）</option>
                  <option value="emerald-gold">2025 深翠鎏金</option>
                  <option value="obsidian-amber">2025 玄墨暖金</option>
                  <option value="deep-teal-gold">2025 深海青金</option>
                  <option value="obsidian-green">2025 炭黑森绿</option>
                </select>
              </label>
              <label class="hub-field">
                <span>品牌标识</span>
                <select id="wizLogo" class="hub-select">
                  <option value="great-landscape">Great+Landscape 大风景集</option>
                  <option value="topd">TOPD</option>
                  <option value="none">隐藏品牌标识</option>
                </select>
              </label>
              <label class="hub-field">
                <span>目录名（留空按项目名自动生成）</span>
                <input id="wizSlug" type="text" class="hub-inp" placeholder="如：yunqi_dongfang_v1" />
              </label>
            </div>

            <div class="hub-field">
              <span>骨架模式</span>
              <div class="lg-segmented hub-preset-seg" id="wizPresetSeg">
                <div class="lg-glider" aria-hidden="true"></div>
                <button type="button" class="modal-tab active" data-wiz-preset="strategy-minimal">前期意向 + 平面碰撞（7页极简）</button>
                <button type="button" class="modal-tab" data-wiz-preset="concept-full">概念方案全套（18页标准）</button>
                <button type="button" class="modal-tab" data-wiz-preset="custom">自由勾选母版模块</button>
              </div>
            </div>

            <div id="wizCustomPool" class="hub-custom-pool" hidden>
              <div class="hub-pool-label">勾选需要包含的母版模块：</div>
              <div id="wizTypeChips" class="hub-chip-grid"></div>
              <div class="hub-pool-label" style="margin-top:6px;">T09 矢量分析子类型：</div>
              <div id="wizT09Chips" class="hub-chip-grid"></div>
            </div>

            <div class="hub-wiz-foot">
              <span class="insp-hint">将自动在当前工程同级目录创建完整工程（含 deck.json、assets/、默认指标台账与 V1 里程碑）并切换打开。</span>
              <button type="button" id="wizBtnCreate" class="qa-btn primary">立即创建并打开新方案</button>
            </div>
          </div>
        </div>

        <!-- Tab 3: 跨方案抽页器 -->
        <div id="hubPaneCherry" class="hub-pane" hidden>
          <div class="hub-toolbar">
            <select id="cherrySourceSelect" class="hub-select" style="max-width:360px;">
              <option value="">选择本机已有方案作为源...</option>
            </select>
            <button type="button" id="cherryBtnLoadDir" class="qa-btn">读取页面</button>
            <label class="qa-btn" style="cursor:pointer;">
              导入 .lppt 抽页
              <input id="cherryLpptInput" type="file" accept=".lppt,.zip" style="display:none" />
            </label>
            <label class="hub-check-inline">
              <input id="cherryAdaptTheme" type="checkbox" checked />
              <span>自动适配当前皮肤底图</span>
            </label>
          </div>
          <div id="cherrySlideGrid" class="hub-cherry-grid">
            <div class="hub-empty">请先在上方选择一个本机方案或导入 .lppt 便携包，浏览其全部页面后勾选抽入当前方案。</div>
          </div>
          <div class="hub-cherry-foot">
            <span id="cherrySelStat" class="insp-hint">已勾选 0 页</span>
            <div style="display:flex;gap:8px;">
              <button type="button" id="cherryBtnSelectAll" class="qa-btn" disabled>全选 / 取消</button>
              <button type="button" id="cherryBtnCommit" class="qa-btn primary" disabled>抽入当前方案（自动拷贝素材）</button>
            </div>
          </div>
        </div>

        <!-- Tab 4: 整套方案一键多语言派生 -->
        <div id="hubPaneLocalize" class="hub-pane" hidden>
          <div class="hub-card hub-loc-card">
            <div class="hub-loc-intro">
              <strong>整套方案一键多语言派生（独立副本 · 绝不破坏中文母稿）</strong>
              <p class="insp-hint">自动完整克隆当前工程的 assets/ 图片与版本基线，按景观建筑专业术语库转换标题、图例、指标表与汇报讲稿；纯英版自动收敛标题字号防止爆框。</p>
            </div>
            <div class="hub-loc-modes" id="locModeGrid">
              <button type="button" class="hub-loc-opt active" data-loc-mode="zh-TW">
                <strong>港台繁体专业版 (zh-TW)</strong>
                <span>景观专词精确转换（总平→總平、铺装→鋪裝、示范区→示範區），零延迟离线完成</span>
              </button>
              <button type="button" class="hub-loc-opt" data-loc-mode="bilingual">
                <strong>中英双语国际版 (Bilingual)</strong>
                <span>保留中文主叙事，自动为标题、图例、指标与表头补全专业英文对照</span>
              </button>
              <button type="button" class="hub-loc-opt" data-loc-mode="en">
                <strong>国际竞赛纯英版 (English)</strong>
                <span>ArchDaily / ASLA 专业建筑景观英文，自动调节字号缩放避免撑爆版式</span>
              </button>
            </div>
            <div class="hub-wiz-grid" style="margin-top:4px;">
              <label class="hub-field">
                <span>派生副本目录名（留空自动追加 _zhTW / _bilingual / _en）</span>
                <input id="locTargetName" type="text" class="hub-inp" placeholder="留空自动命名" />
              </label>
              <label class="hub-check-inline" style="align-self:end;height:34px;">
                <input id="locSwitchAfter" type="checkbox" checked />
                <span>派生完成后立即切换打开该语言副本</span>
              </label>
            </div>
            <div id="locResultBox" class="hub-result-box" hidden></div>
            <div class="hub-wiz-foot">
              <span class="insp-hint">中文母稿目录保持原样，可随时通过方案大厅切回。</span>
              <button type="button" id="locBtnRun" class="qa-btn primary">立即派生多语言副本</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const modalBox = backdrop.querySelector('.modal-box');
  attachLensToElement(modalBox);

  let projectsCache = [];
  let activeTab = 'projects';
  let wizPreset = 'strategy-minimal';
  let cherrySource = { sourceDir: '', packageBase64: '', slides: [] };
  let cherrySelected = new Set();
  let locMode = 'zh-TW';

  // Populate custom wizard chips
  const typeChipsWrap = backdrop.querySelector('#wizTypeChips');
  const t09ChipsWrap = backdrop.querySelector('#wizT09Chips');
  const selectedTypes = new Set(['T01', 'T02', 'T03', 'T07A', 'T08', 'T09', 'T10', 'T11A', 'T11B', 'T12', 'T13']);
  const selectedT09 = new Set(['plan', 'structure', 'vehicle', 'pedestrian']);

  WIZARD_ARCHETYPES.forEach(([code, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `insp-chip${selectedTypes.has(code) ? ' active' : ''}`;
    b.textContent = `${code} ${label}`;
    b.addEventListener('click', () => {
      if (selectedTypes.has(code)) selectedTypes.delete(code); else selectedTypes.add(code);
      b.classList.toggle('active', selectedTypes.has(code));
    });
    typeChipsWrap.appendChild(b);
  });

  WIZARD_T09_MODES.forEach(([mode, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `insp-chip${selectedT09.has(mode) ? ' active' : ''}`;
    b.textContent = label;
    b.addEventListener('click', () => {
      if (selectedT09.has(mode)) selectedT09.delete(mode); else selectedT09.add(mode);
      b.classList.toggle('active', selectedT09.has(mode));
    });
    t09ChipsWrap.appendChild(b);
  });

  function switchTab(tab) {
    activeTab = tab;
    backdrop.querySelectorAll('[data-hub-tab]').forEach((b) => b.classList.toggle('active', b.dataset.hubTab === tab));
    backdrop.querySelector('#hubPaneProjects').hidden = tab !== 'projects';
    backdrop.querySelector('#hubPaneWizard').hidden = tab !== 'wizard';
    backdrop.querySelector('#hubPaneCherry').hidden = tab !== 'cherry';
    backdrop.querySelector('#hubPaneLocalize').hidden = tab !== 'localize';
    requestAnimationFrame(() => {
      syncGlassGlider(backdrop.querySelector('.hub-tabs'));
      if (tab === 'wizard') syncGlassGlider(backdrop.querySelector('#wizPresetSeg'));
    });
  }

  function renderProjectCards(query = '') {
    const grid = backdrop.querySelector('#hubProjectGrid');
    const q = String(query || '').trim().toLowerCase();
    const list = projectsCache.filter((p) => !q || `${p.title} ${p.folderName} ${p.stage}`.toLowerCase().includes(q));
    grid.innerHTML = '';
    if (!list.length) {
      grid.innerHTML = '<div class="hub-empty">未匹配到本机方案。你可以切到「新建向导」一键创建新方案。</div>';
      return;
    }
    list.forEach((p) => {
      const dots = THEME_DOTS[p.theme] || ['#111', '#F9D177'];
      const thumbUrl = p.coverImg
        ? `/api/hub/thumb?dir=${encodeURIComponent(p.dir)}&src=${encodeURIComponent(p.coverImg)}`
        : '';
      const card = document.createElement('div');
      card.className = `hub-proj-card${p.isCurrent ? ' is-current' : ''}`;
      card.innerHTML = `
        <div class="hub-proj-thumb">
          ${thumbUrl ? `<img src="${esc(thumbUrl)}" alt="" loading="lazy" />` : '<div class="hub-proj-blank">无封面</div>'}
          ${p.isCurrent ? '<span class="hub-cur-tag">当前打开</span>' : ''}
          ${p.openRevisions > 0 ? `<span class="hub-rev-tag">${p.openRevisions} 待改稿</span>` : ''}
        </div>
        <div class="hub-proj-meta">
          <div class="hub-proj-title" title="${esc(p.title)}">${esc(p.title)}</div>
          <div class="hub-proj-sub">
            <span class="hub-skin-dot" style="background:linear-gradient(135deg,${dots[0]} 50%,${dots[1]} 50%)"></span>
            <span>${p.slideCount} 页 · ${esc(p.stage)}</span>
            <span style="margin-left:auto;">${(p.updatedAt || '').slice(5, 16).replace('T', ' ')}</span>
          </div>
          <div class="hub-proj-ops">
            <button type="button" class="qa-btn hub-sm-btn" data-act="open" ${p.isCurrent ? 'disabled' : ''}>${p.isCurrent ? '正在编辑' : '切换打开'}</button>
            <button type="button" class="qa-btn hub-sm-btn" data-act="cherry" ${p.isCurrent ? 'disabled' : ''}>抽页复用</button>
          </div>
        </div>
      `;
      card.querySelector('[data-act="open"]').addEventListener('click', async () => {
        try {
          await flushSave?.();
          const res = await fetch('/api/project/switch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deckDir: p.dir }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
          const dr = await fetch('/api/deck', { cache: 'no-store' });
          setDeckRevision?.(dr.headers.get('X-Deck-Revision') || '');
          const nextDeck = await dr.json();
          replaceDeck(nextDeck);
          close();
          showToast(`已切换至方案「${p.title}」`, 2800);
        } catch (err) {
          showToast(`切换方案失败：${err.message}`, 3600);
        }
      });
      card.querySelector('[data-act="cherry"]').addEventListener('click', () => {
        backdrop.querySelector('#cherrySourceSelect').value = p.dir;
        switchTab('cherry');
        inspectCherrySource({ sourceDir: p.dir });
      });
      grid.appendChild(card);
    });
  }

  async function refreshProjects() {
    try {
      const res = await fetch('/api/hub/projects');
      const data = await res.json();
      projectsCache = data.projects || [];
      backdrop.querySelector('#hubCountBadge').textContent = `共 ${projectsCache.length} 个方案`;
      renderProjectCards(backdrop.querySelector('#hubSearchInput').value);

      const sel = backdrop.querySelector('#cherrySourceSelect');
      const prevVal = sel.value;
      sel.innerHTML = '<option value="">选择本机已有方案作为源...</option>';
      projectsCache.filter((p) => !p.isCurrent).forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.dir;
        opt.textContent = `${p.title} (${p.slideCount}页 · ${p.folderName})`;
        sel.appendChild(opt);
      });
      if (prevVal) sel.value = prevVal;
    } catch (err) {
      showToast(`加载方案大厅失败：${err.message}`, 3600);
    }
  }

  async function inspectCherrySource({ sourceDir = '', packageBase64 = '' }) {
    const grid = backdrop.querySelector('#cherrySlideGrid');
    grid.innerHTML = '<div class="hub-empty">正在读取源方案页面...</div>';
    cherrySelected.clear();
    updateCherryFooter();
    try {
      const res = await fetch('/api/hub/cherry-pick/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceDir, packageBase64 }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      cherrySource = { sourceDir: data.sourceDir || sourceDir, packageBase64, slides: data.slides || [] };
      grid.innerHTML = '';
      if (!cherrySource.slides.length) {
        grid.innerHTML = '<div class="hub-empty">源方案中没有可抽取的页面。</div>';
        return;
      }
      cherrySource.slides.forEach((s) => {
        const thumbUrl = (cherrySource.sourceDir && s.previewImg)
          ? `/api/hub/thumb?dir=${encodeURIComponent(cherrySource.sourceDir)}&src=${encodeURIComponent(s.previewImg)}`
          : '';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'hub-cherry-card';
        card.dataset.idx = String(s.index);
        card.innerHTML = `
          <div class="hub-cherry-thumb">
            ${thumbUrl ? `<img src="${esc(thumbUrl)}" alt="" loading="lazy" />` : `<div class="hub-proj-blank">${esc(s.type)}</div>`}
            <span class="hub-cherry-type">${esc(s.type)}</span>
            <span class="hub-cherry-chk">✓</span>
          </div>
          <div class="hub-cherry-cap">P${String(s.index + 1).padStart(2, '0')} · ${esc(s.title)}</div>
        `;
        card.addEventListener('click', () => {
          if (cherrySelected.has(s.index)) cherrySelected.delete(s.index);
          else cherrySelected.add(s.index);
          card.classList.toggle('selected', cherrySelected.has(s.index));
          updateCherryFooter();
        });
        grid.appendChild(card);
      });
      backdrop.querySelector('#cherryBtnSelectAll').disabled = false;
      updateCherryFooter();
    } catch (err) {
      grid.innerHTML = `<div class="hub-empty">读取失败：${esc(err.message)}</div>`;
    }
  }

  function updateCherryFooter() {
    backdrop.querySelector('#cherrySelStat').textContent = `已勾选 ${cherrySelected.size} 页`;
    backdrop.querySelector('#cherryBtnCommit').disabled = cherrySelected.size === 0;
  }

  function open(tab = 'projects') {
    backdrop.classList.add('open');
    switchTab(tab);
    refreshProjects();
    syncOpticalLenses();
    setTimeout(() => syncOpticalLenses(), 280);
  }

  function close() {
    backdrop.classList.remove('open');
  }

  // Trigger from top-left brand lockup (zero extra top-bar button!)
  const brandLockup = document.querySelector('.brand-lockup');
  if (brandLockup) {
    brandLockup.style.cursor = 'pointer';
    brandLockup.title = '打开方案大厅 · 新建向导 / 跨方案抽页 / 多语言派生';
    brandLockup.addEventListener('click', () => open('projects'));
  }
  document.getElementById('btnOpenLocalize')?.addEventListener('click', () => {
    document.getElementById('exportMenu')?.classList.remove('open');
    open('localize');
  });

  backdrop.querySelector('#hubBtnClose').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  backdrop.querySelectorAll('[data-hub-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.hubTab)));
  backdrop.querySelector('#hubBtnRefresh').addEventListener('click', refreshProjects);
  backdrop.querySelector('#hubSearchInput').addEventListener('input', (e) => renderProjectCards(e.target.value));
  backdrop.querySelector('#hubBtnOpenVars').addEventListener('click', () => { close(); openVariablesModal?.(); });

  // Wizard preset switching & creation
  backdrop.querySelectorAll('[data-wiz-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      wizPreset = b.dataset.wizPreset;
      backdrop.querySelectorAll('[data-wiz-preset]').forEach((x) => x.classList.toggle('active', x === b));
      backdrop.querySelector('#wizCustomPool').hidden = wizPreset !== 'custom';
      requestAnimationFrame(() => syncGlassGlider(backdrop.querySelector('#wizPresetSeg')));
    });
  });

  backdrop.querySelector('#wizBtnCreate').addEventListener('click', async () => {
    const btn = backdrop.querySelector('#wizBtnCreate');
    btn.disabled = true; btn.textContent = '正在创建工程...';
    try {
      await flushSave?.();
      const res = await fetch('/api/hub/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: backdrop.querySelector('#wizTitle').value.trim() || '新建住宅景观方案',
          stage: backdrop.querySelector('#wizStage').value.trim() || '概念方案',
          region: backdrop.querySelector('#wizRegion').value,
          theme: backdrop.querySelector('#wizTheme').value,
          logo: backdrop.querySelector('#wizLogo').value,
          name: backdrop.querySelector('#wizSlug').value.trim(),
          preset: wizPreset,
          selectedTypes: [...selectedTypes],
          t09Modes: [...selectedT09],
          switchTo: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.revision) setDeckRevision?.(data.revision);
      replaceDeck(data.deck);
      close();
      showToast(`已创建并打开新方案（${data.slideCount} 页）`, 3200);
    } catch (err) {
      showToast(`创建方案失败：${err.message}`, 4000);
    } finally {
      btn.disabled = false; btn.textContent = '立即创建并打开新方案';
    }
  });

  // Cherry-pick events
  backdrop.querySelector('#cherryBtnLoadDir').addEventListener('click', () => {
    const dir = backdrop.querySelector('#cherrySourceSelect').value;
    if (!dir) { showToast('请先选择一个本机方案', 2400); return; }
    inspectCherrySource({ sourceDir: dir });
  });
  backdrop.querySelector('#cherryLpptInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const b64 = await new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onload = () => resolve(rd.result);
      rd.onerror = reject;
      rd.readAsDataURL(file);
    });
    inspectCherrySource({ packageBase64: b64 });
  });
  backdrop.querySelector('#cherryBtnSelectAll').addEventListener('click', () => {
    const allSel = cherrySelected.size === cherrySource.slides.length && cherrySource.slides.length > 0;
    cherrySelected.clear();
    if (!allSel) cherrySource.slides.forEach((s) => cherrySelected.add(s.index));
    backdrop.querySelectorAll('.hub-cherry-card').forEach((c) => c.classList.toggle('selected', cherrySelected.has(Number(c.dataset.idx))));
    updateCherryFooter();
  });
  backdrop.querySelector('#cherryBtnCommit').addEventListener('click', async () => {
    const btn = backdrop.querySelector('#cherryBtnCommit');
    btn.disabled = true; btn.textContent = '抽页拷贝中...';
    try {
      await flushSave?.();
      pushUndo?.();
      const res = await fetch('/api/hub/cherry-pick/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceDir: cherrySource.sourceDir,
          packageBase64: cherrySource.packageBase64,
          slideIndices: [...cherrySelected].sort((a, b) => a - b),
          adaptTheme: backdrop.querySelector('#cherryAdaptTheme').checked,
          insertAt: (getCurrentIdx ? getCurrentIdx() : 0) + 1,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.revision) setDeckRevision?.(data.revision);
      replaceDeck(data.deck, data.insertAt);
      close();
      showToast(`已成功抽入 ${data.extractedCount} 页（自动拷贝 ${data.copiedAssets} 个独立图片素材）`, 3600);
    } catch (err) {
      showToast(`跨方案抽页失败：${err.message}`, 4000);
    } finally {
      btn.disabled = false; btn.textContent = '抽入当前方案（自动拷贝素材）';
    }
  });

  // Multi-language localization derivation
  backdrop.querySelectorAll('[data-loc-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      locMode = b.dataset.locMode;
      backdrop.querySelectorAll('[data-loc-mode]').forEach((x) => x.classList.toggle('active', x === b));
    });
  });
  backdrop.querySelector('#locBtnRun').addEventListener('click', async () => {
    const btn = backdrop.querySelector('#locBtnRun');
    const resultBox = backdrop.querySelector('#locResultBox');
    btn.disabled = true; btn.textContent = '正在派生多语言副本...';
    try {
      await flushSave?.();
      const switchTo = backdrop.querySelector('#locSwitchAfter').checked;
      const res = await fetch('/api/project/localize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: locMode,
          targetName: backdrop.querySelector('#locTargetName').value.trim(),
          switchTo,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (switchTo && data.deck) {
        if (data.revision) setDeckRevision?.(data.revision);
        replaceDeck(data.deck, 0);
        close();
        showToast(`已派生并切换至多语言副本「${data.title}」（转换 ${data.transformedFields} 处文本）`, 3800);
      } else {
        resultBox.hidden = false;
        resultBox.textContent = `✓ 已生成独立多语言副本「${data.title}」（${data.slideCount} 页，转换 ${data.transformedFields} 处），中文母稿未受影响。`;
        refreshProjects();
        showToast('多语言独立副本派生完成', 3000);
      }
    } catch (err) {
      showToast(`多语言派生失败：${err.message}`, 4000);
    } finally {
      btn.disabled = false; btn.textContent = '立即派生多语言副本';
    }
  });

  return { open, close, refreshProjects };
}
