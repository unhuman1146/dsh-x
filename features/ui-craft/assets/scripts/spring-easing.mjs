#!/usr/bin/env node
// 把弹簧参数（stiffness / damping / mass）转换成 CSS linear() 缓动与建议时长。
// 口径：mass 默认 1，与 Framer Motion、react-spring、SwiftUI interpolatingSpring 的常用写法一致。
// 只做数值模拟，不读写文件、不访问网络。
//
// 用法：
//   node spring-easing.mjs <stiffness> <damping> [mass] [--precision 0.001] [--json]
// 例：
//   node spring-easing.mjs 260 12        # 按压回弹
//   node spring-easing.mjs 260 20 --json # 弹窗放大

import { pathToFileURL } from 'node:url';

const DT = 1 / 1000; // 1ms 步长

function assertNumber(name, value, { min = 0, exclusive = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || (exclusive ? value <= min : value < min)) {
    throw new RangeError(`${name} 必须是${exclusive ? '大于' : '不小于'} ${min} 的有限数字，收到：${value}`);
  }
}

/**
 * 模拟从 0 运动到 1 的阻尼弹簧，返回可直接用于 CSS 的缓动。
 * linear() 的输出值允许超出 0–1，所以过冲会被保留。
 */
export function springEasing({
  stiffness,
  damping,
  mass = 1,
  velocity = 0,
  precision = 0.001,
  maxDuration = 5000,
} = {}) {
  assertNumber('stiffness', stiffness, { exclusive: true });
  assertNumber('damping', damping);
  assertNumber('mass', mass, { exclusive: true });
  assertNumber('precision', precision, { exclusive: true });
  if (typeof velocity !== 'number' || !Number.isFinite(velocity)) {
    throw new RangeError(`velocity 必须是有限数字，收到：${velocity}`);
  }

  const maxSteps = Math.ceil(maxDuration / 1000 / DT);
  const samples = [0];
  let x = 0;
  let v = velocity;
  let peak = 0;
  let lastUnsettled = 0;

  for (let i = 1; i <= maxSteps; i++) {
    // 半隐式欧拉：先更新速度再更新位置，1ms 步长下足够稳定
    const a = (-stiffness * (x - 1) - damping * v) / mass;
    v += a * DT;
    x += v * DT;
    samples.push(x);
    if (x > peak) peak = x;
    if (Math.abs(x - 1) > precision || Math.abs(v) > precision * 10) lastUnsettled = i;
    // 连续 200ms 都处于静止范围内即视为停稳
    if (i - lastUnsettled > 200) break;
  }

  if (samples.length - 1 >= maxSteps && maxSteps - lastUnsettled <= 200) {
    throw new RangeError(
      `弹簧在 ${maxDuration}ms 内没有停稳（stiffness=${stiffness}, damping=${damping}, mass=${mass}）。请增大 damping 或放宽 precision。`,
    );
  }

  const durationMs = Math.max(1, lastUnsettled);
  // 每 16ms 左右一个点（约等于 60fps 的一帧），点数限制在 24–120 之间
  const count = Math.min(120, Math.max(24, Math.ceil(durationMs / 16)));
  const points = [];
  for (let k = 0; k <= count; k++) {
    const idx = Math.round((k / count) * durationMs);
    points.push(k === count ? 1 : Number(samples[idx].toFixed(4)));
  }
  points[0] = 0;

  const dampingRatio = damping / (2 * Math.sqrt(stiffness * mass));
  return {
    stiffness,
    damping,
    mass,
    dampingRatio: Number(dampingRatio.toFixed(3)),
    overshoot: Number(Math.max(0, peak - 1).toFixed(4)),
    durationMs,
    easing: `linear(${points.join(', ')})`,
  };
}

function parseArgs(argv) {
  const positional = [];
  const options = { json: false, precision: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--precision') options.precision = Number(argv[++i]);
    else if (arg === '-h' || arg === '--help') options.help = true;
    else positional.push(Number(arg));
  }
  return { positional, options };
}

function main(argv) {
  const { positional, options } = parseArgs(argv);
  if (options.help || positional.length < 2) {
    console.log('用法：node spring-easing.mjs <stiffness> <damping> [mass] [--precision 0.001] [--json]');
    return options.help ? 0 : 2;
  }
  const [stiffness, damping, mass = 1] = positional;
  let result;
  try {
    result = springEasing({ stiffness, damping, mass, ...(options.precision !== undefined && { precision: options.precision }) });
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  console.log(
    `stiffness ${result.stiffness} · damping ${result.damping} · mass ${result.mass}` +
      ` → 阻尼比 ${result.dampingRatio}，最大过冲 ${(result.overshoot * 100).toFixed(1)}%，时长 ${result.durationMs}ms`,
  );
  console.log('');
  console.log(`transition: transform ${result.durationMs}ms ${result.easing};`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main(process.argv.slice(2));
}
