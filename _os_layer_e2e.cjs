'use strict';
// v1.12.2 层结构真机验证：记事本上造层 → 复用层 → 点击坐标来自层 bbox
const path = require('path');
const { createOsDriver } = require(path.join(__dirname, 'drivers/os.js'));

(async () => {
  const d = createOsDriver();
  await d.launch({ target: '记事本' });
  d.setTarget({ title: '记事本', hwnd: null });
  d.setLayerOpt({ build: true });

  const l1 = await d.captureLayer();
  console.log('A captureLayer ok=', l1.ok, 'source=', l1.layer && l1.layer.source, 'totals=', JSON.stringify(l1.layer && l1.layer.layer_totals), 'stale=', l1.layer && l1.layer.stale);

  const l2 = await d.captureLayer();
  console.log('B 复用 ok=', l2.ok, 'source=', l2.layer && l2.layer.source, 'reused=', l2.layer && l2.layer.reused, 'totals=', JSON.stringify(l2.layer && l2.layer.layer_totals));

  const c = await d.clickText('文本编辑器', 0);
  console.log('C 点击编辑区 ok=', c.ok, 'coord_source=', c.coord_source, 'coords=', JSON.stringify(c.coords), 'layer=', c.layer);

  const t = await d.typeText('层结构测试');
  console.log('D 键入 ok=', t.ok);

  d.close();
  process.exit(0);
})().catch((e) => { console.error('FATAL', e && e.message); process.exit(1); });
