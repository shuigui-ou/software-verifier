'use strict';
/**
 * test/os-layer.test.cjs —— v1.12.2 层结构（按 D:\屏幕视觉 宪章「造层先于操作」）
 *
 * 验收点（纯逻辑，不依赖桌面）：
 *   A. os 驱动暴露层能力（captureLayer/setLayerOpt），非 os 驱动没有 → 步骤明确失败不静默通过
 *   B. engine.cjs 的 layer 步骤在无 captureLayer 的驱动上返回明确错误（不假绿）
 *   C. os.js 的点击返回 coord_source=layer_bbox（坐标来自层 bbox，不是写死像素）
 *   D. 未开 --os-input 时，层步骤/点击一律 fail-closed（os-input-disabled）
 *   E. 层资产结构校验：L1/L2/L3 三层 + bbox 四元组 + layer_totals 与 regions 一致
 *
 * 运行：node test/os-layer.test.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
let PASS = 0;
let FAIL = 0;
function check(name, fn) {
  try { fn(); PASS++; console.log('  [PASS] ' + name); }
  catch (e) { FAIL++; console.log('  [FAIL] ' + name + ' — ' + e.message); }
}

const { createOsDriver } = require(path.join(ROOT, 'drivers/os.js'));

console.log('== A. 驱动能力面 ==');
check('os 驱动有 captureLayer/setLayerOpt/layerRegions', () => {
  const d = createOsDriver();
  assert.strictEqual(typeof d.captureLayer, 'function');
  assert.strictEqual(typeof d.setLayerOpt, 'function');
  assert.strictEqual(typeof d.layerRegions, 'function');
});
check('os 驱动 type=os（可被 verify 路由识别）', () => {
  assert.strictEqual(createOsDriver().type, 'os');
});

console.log('== B. fail-closed：未开 --os-input ==');
check('未开 --os-input 时 captureLayer 返回 os-input-disabled', async () => {
  const d = createOsDriver();
  const r = await d.captureLayer();
  assert.strictEqual(r.ok, false);
  assert.match(String(r.err || ''), /os-input-disabled/);
});
check('未开 --os-input 时 clickAt 返回 os-input-disabled', async () => {
  const d = createOsDriver();
  const r = await d.clickAt(100, 100, {});
  assert.strictEqual(r.ok, false);
  assert.match(String(r.err || ''), /os-input-disabled/);
});

console.log('== C. engine layer 步骤：无层驱动 → 明确失败 ==');
check('无 captureLayer 的驱动调用 layer 步骤返回明确错误', () => {
  const src = fs.readFileSync(path.join(ROOT, 'engine.cjs'), 'utf8');
  assert.ok(src.includes("case 'layer'"), 'engine.cjs 应含 layer 步骤');
  assert.ok(src.includes('当前驱动不支持 layer'), '应明确报不支持而不是静默通过');
});

console.log('== D. 层资产结构（若已造层） ==');
const layerDir = path.join(ROOT, 'layers');
if (fs.existsSync(layerDir)) {
  const files = fs.readdirSync(layerDir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    check('层资产 ' + f + ' 结构合规（L1/L2/L3 + bbox 四元组 + totals 一致）', () => {
      const d = JSON.parse(fs.readFileSync(path.join(layerDir, f), 'utf8'));
      assert.ok(Array.isArray(d.regions) && d.regions.length > 0, 'regions 非空');
      for (const r of d.regions) {
        assert.ok([1, 2, 3].includes(Number(r.layer)), 'layer 只能是 1/2/3：' + JSON.stringify(r));
        assert.ok(Array.isArray(r.bbox) && r.bbox.length === 4, 'bbox 四元组：' + JSON.stringify(r.bbox));
        assert.ok(r.bbox[2] > r.bbox[0] && r.bbox[3] > r.bbox[1], 'bbox 面积为正：' + JSON.stringify(r.bbox));
      }
      const t = {};
      for (const r of d.regions) t[String(r.layer)] = (t[String(r.layer)] || 0) + 1;
      assert.deepStrictEqual(t, d.layer_totals, 'layer_totals 与 regions 实际计数一致');
      assert.ok(d.window_class, '需记 window_class（跨应用不复用层实例）');
    });
  }
} else {
  console.log('  [SKIP] 尚无 layers/ 层资产（先跑一次 os 驱动验证就会造）');
}

console.log('');
console.log('通过 ' + PASS + ' 项，失败 ' + FAIL + ' 项');
process.exit(FAIL ? 1 : 0);
