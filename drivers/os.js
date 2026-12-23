'use strict';
/**
 * os 驱动 —— 桌面软件「像真人一样逐功能验证」（真实鼠标 / 键盘操作）
 *
 * 与 browser/electron/appium 的差别：
 *   browser/electron : 无头浏览器 DOM 点击（不碰 OS，验 Web 前端逻辑）
 *   os               : **OS 级真实输入**（真实鼠标点击、真实键盘键入/快捷键），
 *                      目标是「桌面软件（含自绘/非 Web 应用）按功能点逐个走查」。
 *                      能力核来自 D:\屏幕视觉（screen_sense_mcp/action_impl.py、
 *                      preset_sequence/live_adapter.py、macro/macro_player.py）。
 *
 * 硬边界（不可协商，fail-closed）：
 *   1) 默认禁止：仅当 verify.cjs 传 `--os-input`（→ SV_OS_INPUT=1）才允许真实输入；
 *      未开启时 clickSel/clickText/fillSel/sendKeys 一律返回 { ok:false, err:'os-input-disabled' }，
 *      绝不降级为"假装点过"（防假绿）。
 *   2) 只在目标窗口内操作：launch 时把 target 窗口标题/句柄记下；clickAt 前校验坐标 ∈ 目标窗口矩形，
 *      越界 → TARGET_MISMATCH，绝不盲点屏幕其他位置。
 *   3) 步骤语义：clickAt(step.at) 走真实坐标点击；clickText/clickSel 用 UIA 树（units）
 *      找元素的 bounds 中心 → 仍走**真实鼠标点击**（不是 UIA wrapper.click）；
 *      typeText(step.text) 走真实键盘输入（非 set_edit_text）；sendKeys(step.keys) 支持
 *      {ENTER}/^s 等键序列；scroll / wait / screenshot / assert{sel|notSel|visible|min} 均可用。
 *
 * 依赖：Windows + Python(pywinauto, pynput, Pillow, pywin32)。桥：os-input-bridge.py。
 */
const { connect } = require('./os-input.cjs');
const { healClickSel } = require('./heal.cjs');

function createOsDriver() {
  let bridge = null;
  let target = null;          // { title?, hwnd? } —— 只在目标窗口内操作
  let lastFocus = null;
  let heals = [];
  let featureErrors = [];
  let optsRef = null;
  let rawUnits = [];          // 最近一次 UIA 层（供 clickText/clickSel 找 bounds）
  let layerAsset = null;      // 当前窗口的层资产（v1.12.2：造层/复用层，点击坐标来自层 bbox）
  let layerOpt = { build: true }; // { build:boolean } —— 是否允许造层/重造（对应 --layer / --layer-build）

  function _hint(name, fallback) {
    const n = name || '';
    if (n) return n;
    return fallback || '';
  }

  // 决策记录：每步如无视觉树且无坐标→明确失败，不静默通过（反"假绿"）
  async function launch(opts) {
    optsRef = opts || {};
    bridge = connect({});
    if (!bridge.enabled) {
      throw new Error(bridge.reason || 'os-input 未开启（需 --os-input）');
    }
    const targetSpec = (opts && opts.target) || (opts && opts.app) || null;
    if (targetSpec) target = { title: targetSpec, hwnd: null };
    // 目标：如果用 --app 给了窗口标题子串，先 focus 一次（失败不致命，后续 clickAt 会校验）
    if (target && target.title) {
      const r = await bridge.call('focus', { title: target.title });
      if (r && r.result && r.result.hwnd) { target.hwnd = r.result.hwnd; lastFocus = r.result; }
    }
    return { ok: true };
  }

  // 归一化 target：字符串标题 → { title, hwnd:null }；对象原样保留；空 → null
  // （verify 启动段传的是 string「记事本」，若直接存 string，ensureLayer 里 target.title 为
  //  undefined → 报 LAYER_NO_TARGET；所以这里统一成对象形状。）
  function setTarget(t) {
    if (!t) { target = null; return; }
    if (typeof t === 'string') { target = { title: t, hwnd: null }; return; }
    if (typeof t === 'object') { target = { title: t.title || null, hwnd: t.hwnd || null }; return; }
    target = null;
  }

  // 层资产选项：build=true 允许无资产时造层/重造；build=false 只复用（缺层即失败，不盲点）
  function setLayerOpt(o) { layerOpt = Object.assign({ build: true }, o || {}); }

  // 桥连接是幂等的：captureLayer/clickAt 可能在 launch 之前被调用（verify 启动即造层），
  // 所以任何入口先 ensureBridge，不依赖 launch 的时序。
  function ensureBridge() {
    if (bridge && bridge.enabled) return bridge;
    bridge = connect({});
    return bridge;
  }

  // ---- 层结构（v1.12.2：造层先于操作，点击坐标来自层 bbox） ----
  // 与 D:\屏幕视觉 宪章口径一致：进入未见界面先造层；已有层资产且命中则复用；
  // 尺寸/结构失配（stale）触发重造。缺层且不允许造层 → 明确失败（不静默退回写死坐标）。
  async function ensureLayer() {
    if (!ensureBridge().enabled) return { ok: false, err: 'os-input-disabled' };
    if (!target || (!target.title && !target.hwnd)) return { ok: false, err: 'LAYER_NO_TARGET: 未指定目标窗口（--target）' };
    const r = await bridge.call('layer', {
      target: target.title || '',
      hwnd: target.hwnd || 0,
      register: !!layerOpt.build,
    });
    if (!r || !r.ok) return { ok: false, err: (r && (r.error || (r.result && r.result.error))) || 'layer 失败' };
    layerAsset = r.result || null;
    return { ok: true, layer: layerAsset };
  }

  // 按层号取该层全部区域（L1 大区块 / L2 区块内元素 / L3 叶子）
  function layerRegions(lv) {
    const rs = (layerAsset && layerAsset.regions) || [];
    if (!lv) return rs;
    const n = parseInt(lv, 10);
    if (isNaN(n)) return rs;
    return rs.filter((x) => parseInt(x.layer, 10) === n);
  }

  // 在层资产里按「sel 选择器 / text 文本」找区域；找层失败时返回 null（调用方退回 UIA 树）
  function _layerMatch(sel, text) {
    const rs = layerRegions(0);
    if (!rs.length) return null;
    const hit = rs.filter((r) => {
      const nm = r.name || '';
      if (sel) {
        if (sel.startsWith('aid:')) return (r.automation_id || '') === sel.slice(4);
        if (sel.startsWith('name:')) return nm.includes(sel.slice(5));
        if (sel.startsWith('cls:')) return (r.class_name || '') === sel.slice(4);
        if (sel.startsWith('#')) return (r.automation_id || '') === sel.slice(1);
        if (sel.startsWith('layer:')) return String(r.layer) === sel.slice(6);
      }
      if (text) return nm.includes(text);
      return false;
    });
    // 优先叶子层（L3），没有则退化到任意层（同名的区块也能点）
    const leaf = hit.filter((r) => parseInt(r.layer, 10) === 3);
    const pick = leaf.length ? leaf : hit;
    if (!pick.length) return null;
    // 选面积最小的那块（同名元素里点最精确的）
    pick.sort((a, b) => ((a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1])) - ((b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1])));
    return pick[0];
  }

  // 层 bbox 中心 → 屏幕绝对坐标（bbox 已是屏幕绝对；保留按窗口 origin 换算的入口，便于将来相对坐标资产）
  function _layerCenter(region) {
    const b = region && region.bbox;
    if (!b || b.length < 4) return null;
    const scale = (layerAsset && layerAsset.scale) || [1, 1];
    const origin = (layerAsset && layerAsset.origin) || [0, 0];
    const x = Math.round(origin[0] + ((b[0] + b[2]) / 2) * scale[0]);
    const y = Math.round(origin[1] + ((b[1] + b[3]) / 2) * scale[1]);
    return [x, y];
  }

  async function focus(title) {
    const r = await bridge.call('focus', { title: title || (target && target.title) || '' });
    if (!r || !r.ok) return { ok: false, err: (r && r.error) || 'focus 失败' };
    lastFocus = r.result;
    return { ok: true, hwnd: r.result.hwnd };
  }

  // 真实鼠标点击（坐标，OS 级注入）。target 存在时桥会校验坐标落在目标窗口矩形内（越界拒绝）。
  async function clickAt(x, y, opt) {
    if (!bridge || !bridge.enabled) return { ok: false, err: 'os-input-disabled' };
    const params = { x: int(x), y: int(y), button: (opt && opt.button) || 'left', double: !!(opt && opt.double) };
    if (target && (target.hwnd || target.title)) params.targets = [{ hwnd: target.hwnd || undefined, title: target.title || undefined }];
    const r = await bridge.call('clickAt', params);
    if (!r || !r.ok) return { ok: false, err: (r && (r.error || (r.result && r.result.error))) || 'clickAt 失败' };
    return { ok: true, clicked: (r.result && r.result.clicked) || null };
  }

  // 原始 UIA 单元读取（供 e2e / 断言使用；不派发输入）。
  // 注意：Win11 记事本的编辑区 UIA "name" 只是空占位（"文本编辑器"），
  // 真实内容要另走 win32 WM_GETTEXT 或读取；本函数只返回结构层。
  async function rawUnitsFor(title) {
    if (!bridge || !bridge.enabled) return { ok: false, err: 'os-input-disabled', units: [] };
    const r = await bridge.call('units', { target: title || (target && target.title) || '' });
    if (!r || !r.ok) return { ok: false, err: (r && (r.error || (r.result && r.result.error))) || 'units 失败', units: [] };
    const us = (r.result && r.result.units) || [];
    return { ok: true, units: us };
  }

  // 真实键盘键入（逐字符 send_keys；非剪贴板/非 DOM setValue）
  async function typeText(text) {
    if (!bridge || !bridge.enabled) return { ok: false, err: 'os-input-disabled' };
    const tr = await bridge.call('type', { text: String(text == null ? '' : text) });
    return tr && tr.ok ? { ok: true } : { ok: false, err: (tr && (tr.error || (tr.result && tr.result.error))) || 'type 失败' };
  }

  // ---- UI 树（找 bounds 中心）：真实鼠标点击的"眼睛" ----
  async function refreshTree() {
    if (!bridge || !bridge.enabled) return { ok: false, err: 'os-input-disabled' };
    const r = await bridge.call('units', { target: target && (target.title || undefined) });
    if (!r || !r.ok) return { ok: false, err: (r && r.error) || '取 UI 树失败' };
    rawUnits = (r.result && r.result.units) || [];
    return { ok: true, count: rawUnits.length };
  }

  function _matchUnits(sel, text) {
    return rawUnits.filter((u) => {
      if (sel) {
        if (sel.startsWith('aid:')) return (u.automation_id || '') === sel.slice(4);
        if (sel.startsWith('name:')) return (u.name || '').includes(sel.slice(5));
        if (sel.startsWith('cls:')) return (u.class_name || '') === sel.slice(4);
        if (sel.startsWith('#')) return (u.automation_id || '') === sel.slice(1);
      }
      if (text) return (u.name || '').includes(text) || (u.automation_id || '').includes(text);
      return false;
    });
  }

  async function clickSel(sel, nth) {
    // v1.12.2 层结构：先查/造层资产（造层先于操作），坐标取自层 bbox；无层才退回 UIA 树
    const lr = await ensureLayer();
    if (lr.ok) {
      const region = _layerMatch(sel, null);
      if (region) {
        const c = _layerCenter(region);
        if (c) {
          const r2 = await clickAt(c[0], c[1], {});
          if (r2.ok) return { ok: true, via: 'real-mouse', coord_source: 'layer_bbox', layer: region.layer, ref: region.ref || null, coords: c };
          return r2;
        }
      }
    }
    const t = await refreshTree();
    if (!t.ok) return { ok: false, err: t.err };
    const cands = _matchUnits(sel, null);
    const u = cands[nth || 0];
    if (!u) return { ok: false, err: 'os 层未找到: ' + sel };
    const b = u.bounds || u.rect;
    if (!b) return { ok: false, err: '元素无 bounds，不能真实点击: ' + sel };
    const x = Math.round(b[0] + b[2] / 2), y = Math.round(b[1] + b[3] / 2);
    const r = await clickAt(x, y, {});
    if (r.ok) return { ok: true, via: 'real-mouse', coord_source: 'uia_bounds', ref: u.ref || null, coords: [x, y] };
    return r;
  }

  async function clickText(text, nth) {
    const lr = await ensureLayer();
    if (lr.ok) {
      const region = _layerMatch(null, text);
      if (region) {
        const c = _layerCenter(region);
        if (c) {
          const r2 = await clickAt(c[0], c[1], {});
          if (r2.ok) return { ok: true, via: 'real-mouse', coord_source: 'layer_bbox', layer: region.layer, ref: region.ref || null, coords: c };
          return r2;
        }
      }
    }
    const t = await refreshTree();
    if (!t.ok) return { ok: false, err: t.err };
    const cands = _matchUnits(null, text);
    const u = cands[nth || 0];
    if (!u) return { ok: false, err: 'os 层未找到文本: ' + text };
    const b = u.bounds || u.rect;
    if (!b) return { ok: false, err: '元素无 bounds: ' + text };
    return await clickAt(Math.round(b[0] + b[2] / 2), Math.round(b[1] + b[3] / 2), {});
  }

  async function fillSel(sel, value) {
    // 真实键入：先真实点击获取焦点，再真实键盘输入（非 set_edit_text 直接改值）
    const r = await clickSel(sel, 0);
    if (!r.ok) return r;
    const tr = await bridge.call('type', { text: String(value == null ? '' : value) });
    return tr && tr.ok ? { ok: true, via: 'real-keyboard' } : { ok: false, err: (tr && (tr.error || tr.result && tr.result.error)) || 'type 失败' };
  }

  async function typeText(text) {
    const tr = await bridge.call('type', { text: String(text == null ? '' : text) });
    return tr && tr.ok ? { ok: true } : { ok: false, err: (tr && (tr.error || tr.result && tr.result.error)) || 'type 失败' };
  }

  async function sendKeys(keys) {
    const r = await bridge.call('sendKeys', { keys: String(keys || '') });
    return r && r.ok ? { ok: true } : { ok: false, err: (r && (r.error || r.result && r.result.error)) || 'sendKeys 失败' };
  }

  async function scroll(x, y, delta) {
    const r = await bridge.call('scroll', { x: int(x), y: int(y), delta: int(delta) });
    return r && r.ok ? { ok: true } : { ok: false, err: (r && (r.error || r.result && r.result.error)) || 'scroll 失败' };
  }

  async function goto() { return { ok: true }; }
  async function wait(ms) { await new Promise((r) => setTimeout(r, ms || 500)); return { ok: true }; }

  async function screenshot(p) {
    // 目标窗口截图：优先窗口矩形；没有目标 → 全屏
    let rect = null;
    if (target) {
      const fs = require('fs');
      const r1 = await bridge.call('windows');
      if (r1 && r1.ok) {
        for (const w of r1.result.windows) {
          if ((target.hwnd && w.hwnd === target.hwnd) || (target.title && w.title.includes(target.title))) { rect = w.rect; break; }
        }
      }
    }
    const params = rect ? { x: rect[0], y: rect[1], w: rect[2] - rect[0], h: rect[3] - rect[1], path: p } : { path: p };
    const r = await bridge.call('screenshot', params);
    return r && r.ok ? { ok: true } : { ok: false, err: (r && (r.error || r.result && r.result.error)) || 'screenshot 失败' };
  }

  async function countSel(sel) { await refreshTree(); return _matchUnits(sel, null).length; }
  async function waitSel(sel, timeout) {
    const t0 = Date.now(); const lim = timeout || 10000;
    while (Date.now() - t0 < lim) {
      const t = await refreshTree();
      if (t.ok && _matchUnits(sel, null).length > 0) return { ok: true };
      await wait(300);
    }
    return { ok: false, err: 'waitSel 超时: ' + sel };
  }
  async function waitText(text, timeout) {
    const t0 = Date.now(); const lim = timeout || 10000;
    while (Date.now() - t0 < lim) {
      const t = await refreshTree();
      if (t.ok && _matchUnits(null, text).length > 0) return { ok: true };
      await wait(300);
    }
    return { ok: false, err: 'waitText 超时: ' + text };
  }

  async function bodyText() {
    await refreshTree();
    return rawUnits.map((u) => (u.name || '')).join(' ');
  }

  async function assertEval() { return { pass: false, detail: 'os 驱动不支持 eval 断言（用 sel/notSel/visible）' }; }
  async function exec() { return { ok: false, err: 'os 驱动不支持 exec' }; }
  async function fillNear() { return { ok: false, err: 'os 驱动不支持 fillNear' }; }
  async function fileSel() { return { ok: false, err: 'os 驱动不支持 fileSel' }; }
  async function getBusyDone() { return { busy: false, done: false }; }
  async function preFeatureCleanup() {}
  async function close() { if (bridge) { try { bridge.close(); } catch (_e) {} bridge = null; } }

  async function captchOnError() { return { ok: false }; }

  async function captureLayer() {
    const lr = await ensureLayer();
    if (!lr.ok) return { ok: false, err: lr.err };
    return { ok: true, layer: layerAsset };
  }

  const drv = {
    type: 'os',
    launch, setTarget, setLayerOpt, focus,
    clickAt, clickSel, clickText, fillSel, fillNear, typeText, sendKeys, scroll,
    captureLayer, layerRegions,
    rawUnitsFor,
    goto, wait, waitSel, waitText, screenshot, bodyText, countSel, assertEval, exec, fileSel,
    getBusyDone, preFeatureCleanup, close,
    setHeal() { /* os 驱动不做 DOM 自愈（真实鼠标不应自动瞎点） */ },
    clearFeatureErrors() { featureErrors = []; },
    clearHeals() { heals = []; },
    get units() { return rawUnits; },
    get errors() { return []; },
    get featureErrors() { return featureErrors; },
    get heals() { return heals; },
  };
  return drv;
}

function int(v) { const n = parseInt(v, 10); return isNaN(n) ? 0 : n; }

module.exports = { createOsDriver };
