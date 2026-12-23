#!/usr/bin/env node
/**
 * os-input.cjs —— 真实桌面鼠标 / 键盘输入桥（OS 级，非 DOM 派发）
 *
 * 能力来源（用户指定）：D:\屏幕视觉 已验证过的「真实用户输入」实现
 *   · screen_sense_mcp/action_impl.py —— 真实鼠标点击（mouse.click / click_input）
 *   · preset_sequence/live_adapter.py —— 真实鼠标坐标点击 / 键盘输入（pywinauto + pynput）
 *   · macro/macro_player.py（pynput 的 mouse/keyboard Controller）、macro/window_restore.py（置前 + _wait_foreground）
 *
 * 设计：Node（software-verifier 驱动）↔ 常驻 Python 进程，行协议 JSON-RPC（每行一个 JSON 对象，零依赖）。
 *   为什么用常驻进程而不是每次 spawn：每个动作重新启动 Python 解释器要 200ms+，
 *   一个功能点十几步动作 → 耗时与"真实手感"都被破坏；常驻后一步一次往返（毫秒级）。
 *
 * 边界（fail-closed）：真实鼠标/键盘不可逆 —— 只有**显式开启**才允许：
 *   1) 环境变量 SV_OS_INPUT=1（由 verify.cjs --os-input 设置）
 *   2) 否则 connect() 返回 { enabled:false, reason }，调用方必须显式拒绝真实输入（不得降级伪装成功）。
 *   目标窗口校验：clickAt/type/sendKeys 在动作前要求前台窗口 ∈ 给定 targets（或已 focus 的窗口）；
 *   越界 → 返回 { ok:false, error:'TARGET_MISMATCH' }，绝不盲点。
 */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const BRIDGE = path.join(__dirname, '..', 'os-input-bridge.py');

function isEnabled() { return process.env.SV_OS_INPUT === '1'; }

/**
 * 启动常驻桥进程。返回：
 *   { enabled, call(method, params) → Promise<obj>, close(), reason }
 * 桥自身 fail-open：spawn 失败 → call 全部 reject({code:'BRIDGE_UNAVAILABLE'})，绝不抛出未处理异常。
 */
function connect(opts) {
  if (!isEnabled()) {
    return {
      enabled: false,
      reason: 'sv-os-input-disabled: 真实鼠标/键盘需显式开启（verify.cjs --os-input 或环境变量 SV_OS_INPUT=1）',
      call: () => Promise.reject(new Error('os-input 未开启')),
      close: () => {},
    };
  }
  if (!fs.existsSync(BRIDGE)) {
    return {
      enabled: false,
      reason: 'sv-os-input-bridge-missing: 未找到 ' + BRIDGE,
      call: () => Promise.reject(new Error('os-input 桥脚本缺失')),
      close: () => {},
    };
  }
  const py = (opts && opts.python) || process.env.SV_OS_PYTHON || 'python';
  const child = spawn(py, [BRIDGE], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  // 注意：Windows 上 node 给 python 的 stdin/stdout 是管道；python 侧用二进制行缓冲读 ensure flush。
  // 曾实测：python 端文本模式 readline 在某些场景阻塞 → 统一改成 readline(buffer) + 显式 flush。
  child.on('exit', () => {});
  let buf = '';
  let closed = false;
  let seq = 0;
  const pending = new Map();

  child.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_e) { continue; }
      if (msg.id != null && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        p.resolve(msg);
      }
    }
  });
  child.stderr.on('data', () => { /* 桥日志一律走 stderr，不污染 stdout 协议流 */ });
  child.on('error', (e) => { closed = true; for (const p of pending.values()) p.resolve({ error: 'BRIDGE_ERROR: ' + (e && e.message || e) }); pending.clear(); });
  child.on('exit', () => { closed = true; for (const p of pending.values()) p.resolve({ error: 'BRIDGE_EXIT' }); pending.clear(); });

  function call(method, params) {
    if (closed) return Promise.resolve({ error: 'BRIDGE_CLOSED' });
    const id = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); resolve({ error: 'BRIDGE_TIMEOUT: ' + method }); }
      }, (opts && opts.timeout) || 30000);
      pending.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); }, timer });
      child.stdin.write(JSON.stringify({ id, method, params: params || {} }) + '\n');
    });
  }
  function close() {
    closed = true;
    for (const p of pending.values()) { try { clearTimeout(p.timer); } catch (_e) {} }
    pending.clear();
    try { child.removeAllListeners('exit'); } catch (_e) {}
    try { child.stdout.removeAllListeners('data'); } catch (_e) {}
    try { child.stderr.removeAllListeners('data'); } catch (_e) {}
    try { child.stdin.end(); } catch (_e) {}
    try { child.kill(); } catch (_e) {}
    // 还不行就强杀：防止 node 被未结束的管道/句柄卡住事件循环（verify 跑完不退出）
    try { if (child.exitCode === null && child.killed === false) child.kill('SIGKILL'); } catch (_e) {}
    try { child.unref(); } catch (_e) {}
  }
  return { enabled: true, call, close };
}

module.exports = { isEnabled, connect, BRIDGE };
