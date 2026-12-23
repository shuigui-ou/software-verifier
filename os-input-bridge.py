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
import os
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

    if method == "layer":
        return _layer(str(params.get("target") or ""), str(params.get("title") or ""),
                      str(params.get("asset") or ""), bool(params.get("register")))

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


# ---------------- 层结构（v1.12.2：按 D:\\屏幕视觉 宪章「造层先于操作」） ----------------
# 层资产 = 目标窗口的「区域盒 + 层号」几何集合（ref/role/name/layer/bbox），
# 由 UIA 结构自上而下切成 L1（主区块）/ L2（区块内元素）/ L3（细粒度）三层：
#   L1 = 顶层容器（窗口 / 顶层 Pane），面积占比大且包住其他元素；
#   L2 = 中间区块（被 L1 包住、又包住更小元素的容器）；
#   L3 = 叶子元素（按钮/输入框/文本等）。
# 资产按 window_class 精确匹配复用（跨应用只复用方法、不复用层实例——同 D:\\屏幕视觉 裁定）。
# 后续点击/定位一律用层的 bbox 中心经 scale+origin 换算，不再写死像素；层失效（尺寸/结构变化）
# 重新造层并标记 stale。

def _layer_doc_path(cls: str) -> str:
    return os.path.join(_layer_dir(), "layer_%s.json" % _safe_name(cls))


def _safe_name(s: str) -> str:
    out = "".join(ch if (ch.isalnum() or ch in "-_.") else "_" for ch in (s or "unknown"))
    return out[:120] or "unknown"


def _layer_dir() -> str:
    env = os.environ.get("SV_LAYER_DIR")
    if env:
        return env
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "layers")


def _load_layer_asset(cls: str):
    p = _layer_doc_path(cls)
    if not os.path.isfile(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def _save_layer_asset(cls: str, doc: dict) -> str:
    d = _layer_dir()
    os.makedirs(d, exist_ok=True)
    p = _layer_doc_path(cls)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    return p


def _layer_of_units(units: list) -> list:
    """把 UIA 平铺列表切成 L1/L2/L3 三层几何（确定性、不依赖 VLM）。

    L1 = 窗口级容器（覆盖面积 >= 60% 窗口面积，或包含 >= 70% 其它元素）；
    L2 = 包住叶子元素（面积比 >= 1.4x 且包含 >=2 个更小元素）的容器；
    L3 = 叶子（按钮/输入框/文本/链接等）。输入 units 已含 bounds（屏幕绝对坐标）。
    返回 [{layer, ref, role, name, bbox, automation_id}]。
    """
    items = []
    for u in units or []:
        b = u.get("bounds") or u.get("rect")
        if not b or len(b) < 4:
            continue
        try:
            x1, y1, x2, y2 = int(b[0]), int(b[1]), int(b[2]), int(b[3])
        except Exception:
            continue
        if x2 <= x1 or y2 <= y1:
            continue
        items.append(dict(u, _box=(x1, y1, x2, y2), _area=(x2 - x1) * (y2 - y1)))

    if not items:
        return []

    # 全窗口包络（所有元素并集）
    ex1 = min(it["_box"][0] for it in items)
    ey1 = min(it["_box"][1] for it in items)
    ex2 = max(it["_box"][2] for it in items)
    ey2 = max(it["_box"][3] for it in items)
    env_area = max(1, (ex2 - ex1) * (ey2 - ey1))

    def contains(outer, inner) -> bool:
        ox1, oy1, ox2, oy2 = outer["_box"]
        ix1, iy1, ix2, iy2 = inner["_box"]
        return ox1 <= ix1 and oy1 <= iy1 and ox2 >= ix2 and oy2 >= iy2

    def is_leaf(it) -> bool:
        return not any(o is not it and contains(it, o) and o["_area"] < it["_area"] for o in items)

    out = []
    for it in items:
        inner = [o for o in items if o is not it and contains(it, o) and o["_area"] < it["_area"]]
        if is_leaf(it):
            layer = 3
        elif it["_area"] >= 0.60 * env_area or (len(inner) >= 0.70 * max(1, len(items) - 1)):
            layer = 1
        else:
            layer = 2
        out.append({
            "layer": layer,
            "ref": "uia:" + (it.get("automation_id") or it.get("name") or ("%d_%d" % (it["_box"][0], it["_box"][1]))),
            "role": it.get("control_type") or "",
            "name": it.get("name") or "",
            "automation_id": it.get("automation_id") or "",
            "class_name": it.get("class_name") or "",
            "bbox": list(it["_box"]),
        })
    out.sort(key=lambda r: (r["layer"], -((r["bbox"][2] - r["bbox"][0]) * (r["bbox"][3] - r["bbox"][1])), r["bbox"][1], r["bbox"][0]))
    return out


def _layer_totals(regions: list) -> dict:
    t = {}
    for r in regions:
        k = str(r.get("layer"))
        t[k] = t.get(k, 0) + 1
    return t


def _layer(target: str = "", title: str = "", asset: str = "", register: bool = False) -> dict:
    """工作流：已有层资产 → 命中复用并返回（可识别 stale）；失配 → 造层并落盘。

    参数：target/title 窗口标题子串；asset 显式指定资产名（可省，默认按 window_class 找）；
          register=True 允许造层/重造（默认只读复用）。
    返回：{ok, layer:{window_class, image_size:[w,h], regions, layer_totals, scale, origin, stale, ...}}
    """
    sub = target or title
    if not sub and not asset:
        return {"error": "LAYER_TARGET_MISSING: 需要窗口标题或资产名"}
    win = _find_win(sub) if sub else None
    if win is None:
        return {"error": "WINDOW_NOT_FOUND: %s" % (sub or "(空)")}
    try:
        cls = win32gui.GetClassName(win["hwnd"]) or ""
        wr = win32gui.GetWindowRect(win["hwnd"])
        cur_w, cur_h = int(wr[2] - wr[0]), int(wr[3] - wr[1])
    except Exception as e:
        return {"error": "WINDOW_INFO_FAILED: %s" % e}

    doc = None
    if asset:
        p = os.path.join(_layer_dir(), asset if asset.endswith(".json") else (asset + ".json"))
        if os.path.isfile(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    doc = json.load(f)
            except Exception:
                doc = None
    if doc is None:
        doc = _load_layer_asset(cls)

    # 层资产管理：三态
    #   无资产 → 需造层（register=True 才允许）
    #   有资产且未 stale → 命中复用，不重造（「已有层则复用，不重复造」）
    #   有资产但 stale（窗口尺寸变了）→ 需重造；register=True 才允许
    if doc is None and not register:
        return {"error": "LAYER_NOT_BUILT: 无层资产且未授权造层（需 register=True / CLI --layer-build）"}

    if doc:
        img = doc.get("image_size") or [cur_w, cur_h]
        ow, oh = int(img[0]) or cur_w, int(img[1]) or cur_h
        stale = abs(cur_w - ow) > 2 or abs(cur_h - oh) > 2
        regions = doc.get("regions") or []
        if not stale:
            scale = [round(cur_w / float(ow), 4), round(cur_h / float(oh), 4)]
            return {
                "window_class": cls,
                "window_title": win["title"],
                "source": "layer_reuse",
                "reused": True,
                "stale": False,
                "scale": scale,
                "origin": [int(wr[0]), int(wr[1])],
                "image_size": [ow, oh],
                "cur_size": [cur_w, cur_h],
                "regions": regions,
                "layer_totals": _layer_totals(regions),
                "registered_at": doc.get("registered_at") or "",
            }
        if not register:
            return {
                "window_class": cls,
                "window_title": win["title"],
                "source": "layer_stale",
                "reused": True,
                "stale": True,
                "scale": [1.0, 1.0],
                "origin": [int(wr[0]), int(wr[1])],
                "image_size": [ow, oh],
                "cur_size": [cur_w, cur_h],
                "regions": regions,
                "layer_totals": _layer_totals(regions),
                "registered_at": doc.get("registered_at") or "",
                "note": "层资产已过期（窗口尺寸变化），未授权重造；坐标按旧资产算，建议 --layer-build",
            }
        # stale 且 register=True → 落到下面重造

    # 造层：UIA units → 三层几何 → 落盘
    ures = _units(sub)
    if ures.get("error"):
        return {"error": "LAYER_BUILD_UNITS_FAILED: " + str(ures.get("error"))}
    regions = _layer_of_units(ures.get("units") or [])
    if not regions:
        return {"error": "LAYER_BUILD_EMPTY: 目标窗口没有可造层的 UIA 元素"}
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    doc = {
        "schema_version": "sv-layer-1",
        "window_class": cls,
        "window_title": win["title"],
        "source": "uia_layer_build",
        "image_size": [cur_w, cur_h],
        "origin": [int(wr[0]), int(wr[1])],
        "regions": regions,
        "layer_totals": _layer_totals(regions),
        "registered_at": now,
        "updated_at": now,
    }
    path = _save_layer_asset(cls, doc)
    return {
        "window_class": cls,
        "window_title": win["title"],
        "source": "layer_build",
        "reused": False,
        "stale": False,
        "scale": [1.0, 1.0],
        "origin": [int(wr[0]), int(wr[1])],
        "image_size": [cur_w, cur_h],
        "cur_size": [cur_w, cur_h],
        "regions": regions,
        "layer_totals": doc["layer_totals"],
        "registered_at": now,
        "asset_path": path,
    }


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
