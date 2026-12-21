#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""software-verifier · 真实鼠标 / 键盘输入桥（OS 级）

协议：stdin/stdout 每行一个 JSON —— {"id":N,"method":"clickAt","params":{...}} → {"id":N,"ok":bool,"result":{...}}

能力来源（用户指定目录 D:\\屏幕视觉 已实现并验证）：
  - 真实鼠标点击：pywinauto mouse.click / click_input（screen_sense_mcp/action_impl.py）
  - 真实坐标点击 + 键盘输入：preset_sequence/live_adapter.py 的风格
  - 键序列：pywinauto.keyboard.send_keys（带特殊键语法）
  - 前台窗口校验：macro/window_restore.py 的 _wait_foreground 口径（只允许操作目标窗口内）
  - 窗口枚举/标题/矩形：Win32 hwnd（不走 UIA 全桌面枚举，避免被坏窗口拖死）

失败一律返回 {"ok":false,"error":...}，不抛异常崩桥（fail-open 协议层）。
"""
from __future__ import annotations

import json
import sys
import time
from typing import Any

try:
    import win32gui
    import win32con
    from pywinauto import mouse as _wa_mouse
    from pywinauto.keyboard import send_keys
except Exception as e:  # pragma: no cover
    print(json.dumps({"id": 0, "ok": False, "error": "DEPS_MISSING: %s" % e}), flush=True)
    sys.exit(0)


# ---------------- 窗口查询（Win32 hwnd，不用 UIA 全桌面枚举） ----------------

def _windows():
    out = []

    def cb(h, acc):
        try:
            if win32gui.IsWindowVisible(h):
                title = win32gui.GetWindowText(h) or ""
                if title:
                    r = win32gui.GetWindowRect(h)
                    acc.append({"hwnd": int(h), "title": title, "rect": [int(r[0]), int(r[1]), int(r[2]), int(r[3])]})
        except Exception:
            pass

    try:
        win32gui.EnumWindows(cb, out)
    except Exception:
        pass
    return out


# ---------------- 真实鼠标 / 键盘 ----------------

def _mouse_click(x: int, y: int, button: str = "left", double: bool = False) -> None:
    """真实鼠标点击（OS 级注入，不是 DOM 派发）。"""
    btn = button if button in ("left", "right", "middle") else "left"
    n = 2 if double else 1
    for _ in range(n):
        _wa_mouse.click(button=btn, coords=(int(x), int(y)))
        if double:
            time.sleep(0.08)


def _mouse_move(x: int, y: int) -> None:
    _wa_mouse.move(coords=(int(x), int(y)))


def _mouse_scroll(x: int, y: int, delta: int = -120) -> None:
    _wa_mouse.scroll(coords=(int(x), int(y)), wheel_dist=int(delta))


def _keyboard_keys(keys: str) -> None:
    """真实键盘输入。keys 用 pywinauto send_keys 语法（'abc'、'{ENTER}'、'^s' 等）。"""
    send_keys(keys, with_spaces=True)


# ---------------- 命令分发 ----------------

def dispatch(method: str, params: dict) -> dict:
    if method == "ping":
        return {"pong": True, "ts": time.time()}

    if method == "windows":
        return {"windows": _windows()}

    if method == "activeWindow":
        try:
            h = win32gui.GetForegroundWindow()
            return {"hwnd": int(h), "title": win32gui.GetWindowText(h) or "",
                    "rect": list(win32gui.GetWindowRect(h))}
        except Exception as e:
            return {"error": "ACTIVE_WINDOW_FAILED: %s" % e}

    if method == "units":
        return _units(str(params.get("target") or ""), str(params.get("title") or ""))

    if method == "focus":
        title = str(params.get("title") or "")
        hwnd = int(params.get("hwnd") or 0)
        target = None
        for w in _windows():
            if hwnd and w["hwnd"] == hwnd:
                target = w
                break
            if title and title in w["title"]:
                target = w
                break
        if not target:
            return {"error": "WINDOW_NOT_FOUND: %s / %s" % (title, hwnd)}
        try:
            root = win32gui.GetAncestor(target["hwnd"], win32con.GA_ROOT) or target["hwnd"]
            if win32gui.IsIconic(root):
                win32gui.ShowWindow(root, win32con.SW_RESTORE)
            win32gui.SetForegroundWindow(root)
        except Exception as e:
            return {"error": "FOCUS_FAILED: %s" % e}
        time.sleep(0.15)
        fg = win32gui.GetForegroundWindow()
        return {"hwnd": int(fg), "title": win32gui.GetWindowText(fg) or "", "focused": True}

    if method == "clickAt":
        x, y = int(params.get("x", 0)), int(params.get("y", 0))
        button = str(params.get("button") or "left")
        double = bool(params.get("double"))
        targets = params.get("targets") or []
        # 目标窗口边界校验：只在给定 targets（标题/句柄）窗口矩形内允许操作（fail-closed）
        if targets:
            ok_inside = False
            for w in _windows():
                if not any((t.get("hwnd") == w["hwnd"] if t.get("hwnd") else (t.get("title") and t["title"] in w["title"])) for t in targets):
                    continue
                l, t, r, b = w["rect"]
                if l <= x <= r and t <= y <= b:
                    ok_inside = True
                    break
            if not ok_inside:
                return {"error": "TARGET_MISMATCH: (%d,%d) 不在目标窗口范围内" % (x, y)}
        try:
            _mouse_click(x, y, button=button, double=double)
        except Exception as e:
            return {"error": "CLICK_FAILED: %s" % e}
        return {"clicked": {"x": x, "y": y, "button": button, "double": double}}

    if method == "move":
        try:
            _mouse_move(int(params.get("x", 0)), int(params.get("y", 0)))
        except Exception as e:
            return {"error": "MOVE_FAILED: %s" % e}
        return {"moved": True}

    if method == "scroll":
        try:
            _mouse_scroll(int(params.get("x", 0)), int(params.get("y", 0)), int(params.get("delta", -120)))
        except Exception as e:
            return {"error": "SCROLL_FAILED: %s" % e}
        return {"scrolled": True}

    if method == "sendKeys":
        keys = str(params.get("keys") or "")
        if not keys:
            return {"error": "EMPTY_KEYS"}
        try:
            _keyboard_keys(keys)
        except Exception as e:
            return {"error": "KEYS_FAILED: %s" % e}
        return {"sent": keys}

    if method == "type":
        text = str(params.get("text") or "")
        try:
            # 逐字真实键入（含中文走 SendInput/Unicode 路径，由 pywinauto 处理）
            _wa_type(text)
        except Exception as e:
            return {"error": "TYPE_FAILED: %s" % e}
        return {"typed": text}

    if method == "screenshot":
        try:
            from PIL import ImageGrab
        except Exception as e:
            return {"error": "PIL_MISSING: %s" % e}
        x, y = int(params.get("x", 0)), int(params.get("y", 0))
        w, h = int(params.get("w", 0)), int(params.get("h", 0))
        p = params.get("path")
        img = ImageGrab.grab(bbox=(x, y, x + w, y + h)) if (w and h) else ImageGrab.grab()
        img.save(p)
        return {"path": p, "w": img.width, "h": img.height}

    return {"error": "UNKNOWN_METHOD: %s" % method}


def _find_win(sub: str):
    """按标题子串找可见顶层窗口（Win32 枚举；无 UIA 开销）。"""
    for w in _windows():
        if sub and sub in w["title"]:
            return w
    return None


def _units(target: str = "", title: str = "") -> dict:
    """取目标窗口的 UIA 控件层（供真实鼠标找 bounds）。

    只做 units 提取（不派发输入）；bounds 为屏幕绝对坐标 [l,t,r,b]。
    UIA 全桌面枚举有已知卡死风险 → 先用 Win32 hwnd 定位窗口，再局部取 descendants。
    """
    sub = target or title
    win = _find_win(sub) if sub else None
    if win is None:
        return {"error": "WINDOW_NOT_FOUND: %s" % (sub or "(空)")}
    try:
        from pywinauto import Desktop
        from pywinauto.controls.uiawrapper import UIAWrapper

        d = Desktop(backend="uia")
        wr = d.window(handle=win["hwnd"])
        out = []
        try:
            descs = wr.descendants()
        except Exception:
            descs = []
        for e in descs:
            try:
                info = e.element_info
                r = e.rectangle()
                name = (info.name or "")
                if not name:
                    continue
                out.append({
                    "name": name,
                    "automation_id": info.automation_id or "",
                    "class_name": info.class_name or "",
                    "control_type": info.control_type or "",
                    "bounds": [int(r.left), int(r.top), int(r.right), int(r.bottom)],
                })
            except Exception:
                continue
        return {"units": out, "hwnd": win["hwnd"], "title": win["title"]}
    except Exception as e:
        return {"error": "UNITS_FAILED: %s" % e}


# ---------------- 命令分发 ----------------


def _wa_type(text: str) -> None:
    """真实键入：逐字符 send_keys（对中文与特殊字符安全，走键盘注入而非剪贴板）。"""
    send_keys(text, with_spaces=True)


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        mid = msg.get("id")
        method = msg.get("method") or ""
        params = msg.get("params") or {}
        try:
            res = dispatch(method, params)
            ok = not (isinstance(res, dict) and "error" in res)
            out = {"id": mid, "ok": ok, "result": res}
            if not ok:
                out["error"] = res.get("error")
        except Exception as e:  # 协议层永不崩
            out = {"id": mid, "ok": False, "error": "DISPATCH_EXCEPTION: %s" % e}
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
