import test from 'node:test';
import assert from 'node:assert/strict';
import { springEasing } from './spring-easing.mjs';

function values(easing) {
  return easing.replace(/^linear\(|\)$/g, '').split(',').map(Number);
}

test('从 0 开始、以 1 结束，时长有限', () => {
  const r = springEasing({ stiffness: 260, damping: 12 });
  const v = values(r.easing);
  assert.equal(v[0], 0);
  assert.equal(v.at(-1), 1);
  assert.ok(r.durationMs > 100 && r.durationMs < 5000, `duration ${r.durationMs}`);
  assert.ok(v.length >= 25 && v.length <= 121);
});

test('欠阻尼弹簧保留过冲，阻尼越小过冲越大', () => {
  const bouncy = springEasing({ stiffness: 320, damping: 10 });
  const calm = springEasing({ stiffness: 150, damping: 15 });
  assert.ok(bouncy.dampingRatio < 1 && calm.dampingRatio < 1);
  assert.ok(bouncy.overshoot > calm.overshoot);
  assert.ok(Math.max(...values(bouncy.easing)) > 1, 'linear() 里应出现大于 1 的点');
});

test('临界阻尼不过冲', () => {
  const r = springEasing({ stiffness: 100, damping: 20 }); // ζ = 1
  assert.equal(r.dampingRatio, 1);
  assert.ok(r.overshoot < 0.001);
  assert.ok(Math.max(...values(r.easing)) <= 1.001);
});

test('阻尼比与解析值一致', () => {
  const r = springEasing({ stiffness: 260, damping: 12, mass: 1 });
  assert.equal(r.dampingRatio, Number((12 / (2 * Math.sqrt(260))).toFixed(3)));
});

test('非法输入抛错', () => {
  assert.throws(() => springEasing({ stiffness: 0, damping: 10 }), RangeError);
  assert.throws(() => springEasing({ stiffness: 200, damping: -1 }), RangeError);
  assert.throws(() => springEasing({ stiffness: 200, damping: Number.NaN }), RangeError);
  assert.throws(() => springEasing({ stiffness: 200, damping: 10, mass: 0 }), RangeError);
});

test('零阻尼永远停不下来，报错而不是返回假时长', () => {
  assert.throws(() => springEasing({ stiffness: 200, damping: 0 }), /没有停稳/);
});

test('放宽 precision 时长变短', () => {
  const strict = springEasing({ stiffness: 260, damping: 12, precision: 0.001 });
  const loose = springEasing({ stiffness: 260, damping: 12, precision: 0.01 });
  assert.ok(loose.durationMs < strict.durationMs);
});
