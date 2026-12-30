export const FONT_OPTIONS = [
  { val: 'Source Han Sans CN', label: '思源黑体', css: '"Source Han Sans CN","PingFang SC","Microsoft YaHei",sans-serif' },
  { val: '汉仪瑞意宋X 45W', label: '瑞意宋体', css: '"汉仪瑞意宋X 45W","Songti SC","STSong",serif' },
  { val: 'PingFang SC', label: '苹方黑体', css: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' },
  { val: 'Microsoft YaHei', label: '微软雅黑', css: '"Microsoft YaHei","PingFang SC",sans-serif' },
  { val: 'STSong', label: '经典宋体', css: '"Songti SC","STSong","SimSun",serif' },
  { val: 'STKaiti', label: '雅致楷体', css: '"Kaiti SC","STKaiti","KaiTi",serif' },
  { val: 'Georgia', label: 'Georgia 衬线', css: 'Georgia,"Times New Roman",serif' },
  { val: 'Helvetica Neue', label: 'Helvetica 无衬线', css: '"Helvetica Neue",Arial,sans-serif' },
];

export const PT_TO_PX = 1.283;
export const IMG_WRAP_SELECTOR = '.crop-box, .t06-img-wrap, .t07a-bg-wrap, .t07b-img-wrap, .t08-cell, .t11a-tile, .t11b-photo, .t14-map-wrap, .t14-table-wrap, .t15-img-wrap, .t16-plan-wrap, .t16-det-img, .t-imp-pic';

export function fontCssFor(name) {
  const found = FONT_OPTIONS.find((f) => f.val === name);
  return found ? found.css : (name || '');
}

export function applyElementOverridesIn(root, slide) {
  if (!root || !slide?.data) return;
  const layouts = slide.data._elLayout || {};
  const styles = slide.data._elStyle || {};

  root.querySelectorAll('[data-bind]').forEach((node) => {
    const bindKey = node.dataset.bind;
    const key = `text:${bindKey}`;
    const lay = layouts[key];
    const st = styles[key];
    if (lay) {
      if (lay.hidden) node.style.visibility = 'hidden';
      const dx = Number(lay.dx || 0);
      const dy = Number(lay.dy || 0);
      const rot = Number(lay.rot || 0);
      if (dx || dy || rot) {
        node.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)${rot ? ` rotate(${rot}deg)` : ''}`;
      }
      if (lay.w > 20) node.style.width = `${Math.round(lay.w)}px`;
      if (lay.h > 14) node.style.minHeight = `${Math.round(lay.h)}px`;
      if (lay.z != null) node.style.zIndex = String(lay.z);
    }
    if (st) applyTextStyleToNode(node, st);
  });

  root.querySelectorAll('img[data-img-path]').forEach((img) => {
    const imgPath = img.dataset.imgPath;
    if (imgPath === 'bg') return;
    const key = `img:${imgPath}`;
    const targetBox = img.closest(IMG_WRAP_SELECTOR) || img;
    const lay = layouts[key];
    const st = styles[key];
    if (lay) {
      if (lay.hidden) targetBox.style.visibility = 'hidden';
      const dx = Number(lay.dx || 0);
      const dy = Number(lay.dy || 0);
      const rot = Number(lay.rot || 0);
      if (dx || dy || rot) {
        targetBox.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)${rot ? ` rotate(${rot}deg)` : ''}`;
      }
      if (lay.w > 24) { targetBox.style.width = `${Math.round(lay.w)}px`; targetBox.style.flex = 'none'; }
      if (lay.h > 24) { targetBox.style.height = `${Math.round(lay.h)}px`; targetBox.style.flex = 'none'; }
      if (lay.z != null) targetBox.style.zIndex = String(lay.z);
    }
    if (st) {
      if (st.radius != null && st.radius > 0) targetBox.style.borderRadius = `${st.radius}px`;
      if (st.border) targetBox.style.border = `2px solid ${st.borderColor || 'rgba(249, 209, 119, 0.78)'}`;
      if (st.fit) img.style.objectFit = st.fit;
    }
  });
}

export function applyTextStyleToNode(node, st) {
  if (!node || !st) return;
  if (st.font) node.style.fontFamily = fontCssFor(st.font);
  if (st.sizePt != null) node.style.fontSize = `${(Number(st.sizePt) * PT_TO_PX).toFixed(1)}px`;
  if (st.bold !== undefined) node.style.fontWeight = st.bold ? '700' : '400';
  if (st.italic !== undefined) node.style.fontStyle = st.italic ? 'italic' : 'normal';
  if (st.color) node.style.color = st.color;
  if (st.bgColor) {
    node.style.backgroundColor = st.bgColor;
    if (!node.style.padding) node.style.padding = '4px 10px';
  }
  if (st.opacity != null && st.opacity < 100) node.style.opacity = (st.opacity / 100).toFixed(2);
  if (st.align) {
    if (st.align === 'dist') {
      node.classList.add('dist-chars');
      node.style.textAlign = 'left';
    } else {
      node.classList.remove('dist-chars');
      node.style.letterSpacing = st.letterSpc != null ? `${st.letterSpc}px` : '0px';
      node.style.marginRight = '0px';
      node.style.textAlign = st.align === 'ctr' ? 'center' : (st.align === 'r' ? 'right' : 'left');
    }
  }
  if (st.letterSpc != null && !node.classList.contains('dist-chars')) {
    node.style.letterSpacing = `${st.letterSpc}px`;
  }
  if (st.lineHeight != null) node.style.lineHeight = String(st.lineHeight);
  if (st.uppercase !== undefined) node.style.textTransform = st.uppercase ? 'uppercase' : 'none';
}
