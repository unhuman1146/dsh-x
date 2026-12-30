import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scanPaths } from './ui-tells.mjs';

const script = fileURLToPath(new URL('./ui-tells.mjs', import.meta.url));

function fixture(t, entries) {
  const root = mkdtempSync(join(tmpdir(), 'ui-craft-test-'));
  t.after(() => {
    // Verify the exact generated target before recursively deleting test data.
    assert.equal(dirname(root), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('ui-craft-test-'));
    rmSync(root, { recursive: true, force: true });
  });
  for (const [name, text] of Object.entries(entries)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, 'utf8');
  }
  return { root, scan: (...targets) => scanPaths(targets.length ? targets : [root], { cwd: root }) };
}

const has = (result, code) => result.findings.some((f) => f.code === code);
test('dark mode with an unchanged --fw- token requests review rather than claiming a weight adjustment', (t) => {
  const f = fixture(t, { 'style.css': ':root { --fw-body: 400; } body { font-weight: var(--fw-body); } @media (prefers-color-scheme: dark) { body { color: #eee; background: #191a18; } }' });
  const result = f.scan();
  assert.ok(has(result, 'DARK_TYPOGRAPHY'));
  assert.equal(result.counts.ERROR, 0);
  assert.equal(result.findings.find((x) => x.code === 'DARK_TYPOGRAPHY').severity, 'REVIEW');
});

test('HTML resolves tabular numbers from its linked stylesheet, even when only HTML is passed', (t) => {
  const f = fixture(t, {
    'index.html': '<link rel="stylesheet" href="styles.css"><span class="timer">12:34</span>',
    'styles.css': '.timer { font-variant-numeric: tabular-nums; }',
  });
  const result = f.scan('index.html');
  assert.equal(has(result, 'NUMERIC_ALIGNMENT'), false);
  assert.equal(result.coverage.files.length, 2);
});

test('linked CSS imports are followed, including query strings and cyclic imports', (t) => {
  const f = fixture(t, {
    'index.html': '<link rel="stylesheet" href="css/main.css?v=2"><b class="counter">10</b>',
    'css/main.css': '@import url("digits.css"); .counter { color: #222; }',
    'css/digits.css': '@import "main.css"; .counter { font-variant-numeric: tabular-nums; }',
  });
  const result = f.scan('index.html');
  assert.equal(has(result, 'NUMERIC_ALIGNMENT'), false);
  assert.equal(result.coverage.files.length, 3);
});

test('a tabular rule on another page does not conceal a missing rule on this page', (t) => {
  const f = fixture(t, {
    'a.html': '<link rel="stylesheet" href="a.css"><span class="timer">10</span>',
    'b.html': '<link rel="stylesheet" href="b.css"><span class="timer">10</span>',
    'a.css': '.timer { font-variant-numeric: tabular-nums; }',
    'b.css': '.timer { color: #222; }',
  });
  const result = f.scan();
  assert.ok(result.findings.some((x) => x.code === 'NUMERIC_ALIGNMENT' && x.file === 'b.html'));
  assert.equal(result.findings.some((x) => x.code === 'NUMERIC_ALIGNMENT' && x.file === 'a.html'), false);
});

test('a declaration on an unrelated class does not cover the numeric selector', (t) => {
  const f = fixture(t, { 'style.css': '.other { font-variant-numeric: tabular-nums; } .timer { color: #222; }' });
  assert.ok(has(f.scan(), 'NUMERIC_ALIGNMENT'));
});

for (const duration of ['2s', '.5s', '0.6s', '500ms', '1250ms']) {
  test(`long transition is recognized in ${duration}`, (t) => {
    const f = fixture(t, { 'style.css': `.box { transition: transform ${duration}; }` });
    assert.ok(has(f.scan(), 'LONG_TRANSITION'));
  });
}

test('a long transition delay is not confused with duration', (t) => {
  const f = fixture(t, { 'style.css': '.box { transition: opacity .2s 2s; }' });
  assert.equal(has(f.scan(), 'LONG_TRANSITION'), false);
});

test('duration lists and easing-function commas are handled independently', (t) => {
  const f = fixture(t, { 'style.css': '.box { transition: opacity .2s cubic-bezier(.2, 0, 0, 1), transform .8s; }' });
  assert.ok(has(f.scan(), 'LONG_TRANSITION'));
});

test('transition-duration uses the same threshold and does not reject 400ms', (t) => {
  const f = fixture(t, { 'short.css': '.box { transition-duration: .4s, 200ms; }', 'long.css': '.box { transition-duration: .2s, .8s; }' });
  assert.equal(has(f.scan('short.css'), 'LONG_TRANSITION'), false);
  assert.ok(has(f.scan('long.css'), 'LONG_TRANSITION'));
});

test('independent saturate is an error even if another rule uses valid saturate()', (t) => {
  const f = fixture(t, { 'style.css': '.a { backdrop-filter: blur(20px) saturate(140%); }\n.b { saturate: 170%; }' });
  const result = f.scan();
  assert.equal(result.exitCode, 1);
  assert.equal(result.findings.find((x) => x.code === 'INVALID_SATURATE').line, 2);
});

test('comments, strings, and custom property names do not cause aesthetic or property errors', (t) => {
  const f = fixture(t, { 'style.css': '/* saturate: 170%; transition: transform 5s; */ .a { --saturate: 170%; content: "saturate: 170%; { }"; background: #000; border: 2px solid black; }' });
  const result = f.scan();
  assert.equal(result.counts.ERROR, 0);
  assert.equal(result.counts.WARN, 0);
  assert.equal(result.exitCode, 0);
});

test('unknown CSS-in-JS strings are excluded instead of being scanned as CSS', (t) => {
  const f = fixture(t, { 'page.tsx': 'const x = "saturate: 170%; #000";' });
  const result = f.scan();
  assert.equal(result.counts.ERROR, 0);
  assert.equal(result.coverage.skipped.length, 1);
  assert.equal(result.exitCode, 2);
});

test('Vue/Svelte ordinary style blocks are scanned and source line numbers are retained', (t) => {
  const f = fixture(t, { 'App.vue': '<template><p>Hello</p></template>\n<style scoped>\n.glass { saturate: 170%; }\n</style>' });
  const result = f.scan();
  assert.equal(result.findings.find((x) => x.code === 'INVALID_SATURATE').line, 3);
});

test('HTML scripts and comments do not create fake CSS blocks or counters', (t) => {
  const f = fixture(t, { 'page.html': '<!-- <style>.x { saturate: 180%; }</style><b class="timer">0</b> -->\n<script>const x = "<style>.x { saturate: 180%; }</style>";</script>\n<style>body { color: #222; }</style>' });
  const result = f.scan();
  assert.equal(has(result, 'INVALID_SATURATE'), false);
  assert.equal(has(result, 'NUMERIC_ALIGNMENT'), false);
  assert.equal(result.coverage.styleBlocks, 1);
});

test('reduced motion in a comment or an empty block does not count as handling', (t) => {
  const f = fixture(t, { 'style.css': '/* prefers-reduced-motion */ .box { animation: pop .2s; } @media (prefers-reduced-motion: reduce) { }' });
  assert.ok(has(f.scan(), 'REDUCED_MOTION'));
});

test('a reduced-motion override for another element does not hide missing handling', (t) => {
  const f = fixture(t, { 'style.css': '.box { animation: pop .2s; } @media (prefers-reduced-motion: reduce) { .other { animation: none; } }' });
  assert.ok(has(f.scan(), 'REDUCED_MOTION'));
});

test('same-target reduced-motion handling may live in a separate linked CSS file', (t) => {
  const f = fixture(t, {
    'index.html': '<link rel="stylesheet" href="base.css"><link rel="stylesheet" href="motion.css">',
    'base.css': '.box { animation: pop .2s; transition: transform .2s; }',
    'motion.css': '@media (prefers-reduced-motion: reduce) { .box { animation: none; transition: none; } }',
  });
  assert.equal(has(f.scan(), 'REDUCED_MOTION'), false);
});

test('animations limited to no-preference do not require a redundant reduce override', (t) => {
  const f = fixture(t, { 'style.css': '@media (prefers-reduced-motion: no-preference) { .box { animation: pop .2s; } }' });
  assert.equal(has(f.scan(), 'REDUCED_MOTION'), false);
});

test('negated reduced-motion queries do not certify a reduce override', (t) => {
  const f = fixture(t, { 'style.css': '.box { animation: pop .2s; } @media not (prefers-reduced-motion: reduce) { .box { animation: none; } }' });
  assert.ok(has(f.scan(), 'REDUCED_MOTION'));
});

test('a viewport-limited reduce override still requests review for other viewports', (t) => {
  const f = fixture(t, { 'style.css': '.box { animation: pop .2s; } @media (min-width: 900px) { @media (prefers-reduced-motion: reduce) { .box { animation: none; } } }' });
  assert.ok(has(f.scan(), 'REDUCED_MOTION'));
});

test('a misspelled media feature/value combination is reported as an error', (t) => {
  const f = fixture(t, { 'style.css': '@media (prefers-color-scheme: reduce) { .box { animation: none; } }' });
  assert.ok(has(f.scan(), 'MEDIA_FEATURE_VALUE'));
});

test('native keyboard focus is not presumed missing merely because focus-visible is absent', (t) => {
  const f = fixture(t, { 'style.css': 'button { color: #222; background: white; }' });
  assert.equal(has(f.scan(), 'FOCUS_RESET'), false);
});

test('removing an outline requests review; a same-target focus shadow is recognized', (t) => {
  const f = fixture(t, {
    'bad.css': 'button { outline: none; }',
    'good.css': 'button { outline: none; } button:focus-visible { box-shadow: 0 0 0 3px blue; }',
  });
  assert.ok(has(f.scan('bad.css'), 'FOCUS_RESET'));
  assert.equal(has(f.scan('good.css'), 'FOCUS_RESET'), false);
});

test('an unrelated focus rule does not hide an outline removal', (t) => {
  const f = fixture(t, { 'style.css': 'button { outline: none; } input:focus-visible { outline: 2px solid blue; }' });
  assert.ok(has(f.scan(), 'FOCUS_RESET'));
});

test('transparent focus decoration does not hide a reset, including outline-style', (t) => {
  const f = fixture(t, { 'style.css': 'button { outline-style: none; } button:focus-visible { outline: 2px solid transparent; }' });
  assert.ok(has(f.scan(), 'FOCUS_RESET'));
});

test('Vue external CSS style sources are followed', (t) => {
  const f = fixture(t, { 'App.vue': '<template><span class="timer">10</span></template><style src="./digits.css"></style>', 'digits.css': '.timer { font-variant-numeric: tabular-nums; }' });
  assert.equal(has(f.scan('App.vue'), 'NUMERIC_ALIGNMENT'), false);
});

test('missing local references yield incomplete coverage rather than a clean result', (t) => {
  const f = fixture(t, { 'page.html': '<link rel="stylesheet" href="missing.css"><style>body { color: #222; }</style>' });
  const result = f.scan();
  assert.equal(result.exitCode, 2);
  assert.ok(has(result, 'UNRESOLVED_STYLE'));
});

test('remote CSS is recorded but never fetched', (t) => {
  const f = fixture(t, { 'page.html': '<link rel="stylesheet" href="https://example.invalid/styles.css"><style>body { color: #222; }</style>' });
  const result = f.scan();
  assert.equal(result.coverage.external.length, 1);
  assert.ok(has(result, 'EXTERNAL_STYLE'));
});

test('preprocessor style blocks are not silently treated as compiled CSS', (t) => {
  const f = fixture(t, { 'App.svelte': '<style lang="scss">$color: red; p { color: $color; }</style>' });
  const result = f.scan();
  assert.equal(result.coverage.styleBlocks, 0);
  assert.ok(has(result, 'UNSUPPORTED_STYLE'));
  assert.equal(result.exitCode, 2);
});

test('overlapping directory/file arguments scan each file once', (t) => {
  const f = fixture(t, { 'style.css': '.glass { saturate: 140%; }' });
  const result = f.scan(f.root, join(f.root, 'style.css'));
  assert.equal(result.coverage.files.length, 1);
  assert.equal(result.counts.ERROR, 1);
});

test('dependency and generated-output directories are excluded', (t) => {
  const f = fixture(t, { 'style.css': 'body { color: #222; }', 'node_modules/bad/style.css': '.bad { saturate: 140%; }', 'dist/style.css': '.bad { saturate: 140%; }' });
  assert.equal(f.scan().counts.ERROR, 0);
});

test('an unclosed CSS block is not presented as a successful parse', (t) => {
  const f = fixture(t, { 'style.css': '.box { color: red;' });
  assert.ok(has(f.scan(), 'CSS_STRUCTURE'));
});

test('CLI JSON output and exit codes distinguish errors, suggestions, and input problems', (t) => {
  const f = fixture(t, { 'bad.css': '.x { saturate: 140%; }', 'suggestion.css': '.x { transition: opacity 2s; }' });
  for (const [name, expected] of [['bad.css', 1], ['suggestion.css', 0], ['missing.css', 2]]) {
    const run = spawnSync(process.execPath, [script, '--json', join(f.root, name)], { encoding: 'utf8' });
    assert.equal(run.status, expected, run.stderr);
    assert.equal(JSON.parse(run.stdout).exitCode, expected);
  }
});

test('CLI usage and unknown options are rejected without executing any project code', () => {
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, '--unknown'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' }).status, 0);
});

// ---------------------------------------------------------------- 界面细则
// 判据统一为：宁可漏报不可误报。看不清的取值一律放行。

// ---- 圆角同心

test('圆角不同心会被要求复核，同心时保持安静（可证明的直接子级）', (t) => {
  // 外圈 16px，内圈 6px，间距 12px → 6 + 12 = 18 ≠ 16，不同心
  const bad = fixture(t, { 'style.css': '.card { border-radius: 16px; padding: 12px; } .card > .btn { border-radius: 6px; }' });
  const badResult = bad.scan();
  assert.ok(has(badResult, 'RADIUS_NOT_CONCENTRIC'));
  assert.equal(badResult.findings.find((x) => x.code === 'RADIUS_NOT_CONCENTRIC').severity, 'REVIEW');
  assert.equal(badResult.counts.ERROR, 0);

  // 外圈 18px = 内圈 6px + 间距 12px → 同心，不应报告
  const good = fixture(t, { 'style.css': '.card { border-radius: 18px; padding: 12px; } .card > .btn { border-radius: 6px; }' });
  assert.equal(has(good.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('后代选择器层级不可证明，圆角检查放行', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 16px; padding: 12px; } .card .btn { border-radius: 6px; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('圆角检查只认 > 直接子级，不把后代当直接子级', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-radius: 16px; padding: 12px; } .card > .btn { border-radius: 6px; } .card>.chip { border-radius: 6px; } .card >button { border-radius: 6px; }',
  });
  const result = f.scan();
  const hits = result.findings.filter((x) => x.code === 'RADIUS_NOT_CONCENTRIC');
  assert.equal(hits.length, 3);
  assert.ok(hits.some((x) => x.message.includes('.card > .btn')));
  assert.ok(hits.some((x) => x.message.includes('.card>.chip')));
  assert.ok(hits.some((x) => x.message.includes('.card >button')));
});

test('父级边框宽度计入缝隙，同心时不报', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 18px; border: 2px solid #ccc; padding: 10px; } .card > .btn { border-radius: 6px; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('圆角浮点算式按容差比较，不误报', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 3.6px; padding: 1.2px; } .card > .btn { border-radius: 2.4px; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('内外圆角为 0 时不报不同心', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 0; padding: 8px; } .card > .btn { border-radius: 0; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('子元素有外边距时放行圆角比较', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 18px; padding: 12px; } .card > .btn { border-radius: 6px; margin: 4px; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('多值圆角或 padding 放行（各角可能不同）', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-radius: 10px 4px; padding: 8px; } .card > .x { border-radius: 3px; } .grid { border-radius: 10px; padding: 4px 8px; } .grid > .y { border-radius: 3px; }',
  });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('同一作用域内重复定义的圆角放行', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-radius: 18px; padding: 12px; } .card { border-radius: 16px; padding: 12px; } .card > .btn { border-radius: 6px; }',
  });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('同一条规则里后写的声明覆盖前一个', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 18px; padding: 12px; border-radius: 16px; } .card > .btn { border-radius: 6px; }' });
  assert.ok(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'));
});

test('带 !important 的声明优先于后写的普通声明', (t) => {
  const f = fixture(t, { 'style.css': '.card { border-radius: 16px; border-radius: 18px !important; padding: 12px; } .card > .btn { border-radius: 6px; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('父子处于不同媒体查询时放行圆角比较', (t) => {
  const f = fixture(t, { 'style.css': '@media (min-width: 900px) { .card { border-radius: 18px; padding: 12px; } } .card > .btn { border-radius: 6px; }' });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

// ---- 可见边框与套娃边框

test('框里的控件又画一层边框会被要求复核', (t) => {
  const f = fixture(t, { 'style.css': '.card { border: 1px solid #ccc; padding: 12px; } .card > button { border: 1px solid #999; }' });
  const result = f.scan();
  assert.ok(has(result, 'NESTED_BORDER'));
  assert.equal(result.findings.find((x) => x.code === 'NESTED_BORDER').severity, 'REVIEW');
  assert.equal(result.counts.ERROR, 0);
});

test('直接子级组合符能识别套娃边框', (t) => {
  const f = fixture(t, { 'style.css': '.card { border: 1px solid #ccc; padding: 12px; } .card > .btn { border: 1px solid #999; }' });
  assert.ok(has(f.scan(), 'NESTED_BORDER'));
});

test('后代选择器层级无法确认时放行套娃检查', (t) => {
  const f = fixture(t, { 'style.css': '.card { border: 1px solid #ccc; padding: 12px; } .card button { border: 1px solid #999; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('零宽边框不算可见边框，不报套娃', (t) => {
  const f = fixture(t, { 'style.css': '.plain { border: 0; } .plain > .btn { border: 1px solid #f00; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('零宽 solid 边框也不算可见边框', (t) => {
  const f = fixture(t, { 'style.css': '.plain { border: 0px solid red; } .plain > .btn { border: 1px solid #f00; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('style 为 none 的边框不算可见边框', (t) => {
  const f = fixture(t, { 'style.css': '.ghost { border-width: 1px; border-style: none; } .ghost > .btn { border: 1px solid #00f; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('border 简写里的 none 样式不算可见边框', (t) => {
  const f = fixture(t, { 'style.css': '.ghost { border: 1px none red; } .ghost > .btn { border: 1px solid #00f; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('透明边框不算可见边框', (t) => {
  const f = fixture(t, { 'style.css': '.clear { border: 1px solid transparent; } .clear > .btn { border: 1px solid #00f; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('看不清的边框宽度一律放行，不报套娃', (t) => {
  const f = fixture(t, { 'style.css': '.card { border: var(--card-border); } .card > .btn { border: 1px solid #999; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('卡片里的普通链接不算套娃边框', (t) => {
  const f = fixture(t, { 'style.css': '.card { border: 1px solid #ccc; } .card > a { border-bottom: 1px solid #999; }' });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

// ---- 文件名截断

test('文件名的省略号截断会被要求确认扩展名是否保留', (t) => {
  const f = fixture(t, { 'style.css': '.file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }' });
  const result = f.scan();
  assert.ok(has(result, 'FILENAME_TRUNCATION'));
  assert.equal(result.findings.find((x) => x.code === 'FILENAME_TRUNCATION').severity, 'REVIEW');
});

test('主名与扩展名分开时放行（推荐写法）', (t) => {
  const f = fixture(t, {
    'style.css': '.file-name__stem { overflow: hidden; text-overflow: ellipsis; } .file-name__ext { flex: none; }',
  });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('只截断名字片段时放行', (t) => {
  const f = fixture(t, { 'style.css': '.file-name__stem { overflow: hidden; text-overflow: ellipsis; }' });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('附件按钮不算文件名，不报截断', (t) => {
  const f = fixture(t, { 'style.css': '.attachment-button { overflow: hidden; text-overflow: ellipsis; }' });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('text-overflow 被后写的声明覆盖成 clip 时不报', (t) => {
  const f = fixture(t, { 'style.css': '.file-name { overflow: hidden; text-overflow: ellipsis; text-overflow: clip; }' });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('没有裁切就不存在省略号截断', (t) => {
  const f = fixture(t, { 'style.css': '.file-name { overflow: visible; text-overflow: ellipsis; }' });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('普通段落的省略号截断不会误报', (t) => {
  const f = fixture(t, { 'style.css': '.summary { overflow: hidden; text-overflow: ellipsis; }' });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

// ---- 第二轮复核补入的反例

test('四边长属性参与计算：宽度归零后不算可见边框', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: 1px solid red; } .card > .btn { border: 1px solid red; border-top-width: 0; border-right-width: 0; border-bottom-width: 0; border-left-width: 0; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('四边长属性参与计算：样式归为 none 后不算可见边框', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: 1px solid red; } .card > .btn { border: 1px solid red; border-top-style: none; border-right-style: none; border-bottom-style: none; border-left-style: none; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('简写的 !important 优先于长属性', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: 0 !important; border-width: 1px; border-style: solid; } .card > .btn { border: 1px solid red; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('未知宽度不会被无关的分量声明恢复成已知', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: 1px solid red; border-width: var(--w); border-style: solid; } .card > .btn { border: 1px solid red; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('透明颜色按 alpha 判定，不再只认透明黑', (t) => {
  for (const color of ['rgba(255,0,0,0)', '#fff0', 'rgb(255 0 0 / 0%)', 'hsla(120,50%,50%,0)']) {
    const f = fixture(t, { 'style.css': `.card { border: 1px solid ${color}; } .card > .btn { border: 1px solid red; }` });
    assert.equal(has(f.scan(), 'NESTED_BORDER'), false, color);
  }
});

test('透明边框仍占布局宽度，圆角按它计算', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-radius: 18px; border: 2px solid transparent; padding: 10px; } .card > .btn { border-radius: 6px; }',
  });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('padding 四边长属性参与圆角计算', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-radius: 18px; padding-top: 12px; padding-right: 12px; padding-bottom: 12px; padding-left: 12px; } .card > .btn { border-radius: 6px; }',
  });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('圆角方向不同或四角长属性不一致时放行', (t) => {
  const f = fixture(t, {
    'style.css': '.a { border-radius: 18px 8px; padding: 12px; } .a > .x { border-radius: 6px; } .b { border-radius: 18px; border-bottom-left-radius: 0; padding: 12px; } .b > .y { border-radius: 6px; }',
  });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('多值圆角与多值 padding 一律放行', (t) => {
  const f = fixture(t, {
    'style.css': '.a { border-radius: 16px 16px; padding: 12px; } .a > .x { border-radius: 6px; } .b { border-radius: 16px; padding: 12px 12px; } .b > .y { border-radius: 6px; }',
  });
  assert.equal(has(f.scan(), 'RADIUS_NOT_CONCENTRIC'), false);
});

test('没有确认裁切时不报文件名截断', (t) => {
  const f = fixture(t, { 'style.css': '.filename { text-overflow: ellipsis; }' });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('同一作用域内重复定义时不报文件名截断', (t) => {
  const f = fixture(t, {
    'style.css': '.filename { overflow: hidden; text-overflow: ellipsis; } .filename { text-overflow: clip; }',
  });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('独立扩展名检测只作用于同一作用域', (t) => {
  const f = fixture(t, {
    'style.css': '.file-name { overflow: hidden; text-overflow: ellipsis; } @media (min-width: 900px) { .file-name__ext { flex: none; } }',
  });
  assert.ok(has(f.scan(), 'FILENAME_TRUNCATION'));
});

// ---- Codex 第 3 轮复检的反例（v1.2.3）

test('border: inherit 不被当成已知值，后写的 border-style 也不构成可见边框', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: 1px solid red; border: inherit; border-style: solid; } .card > button { border: 1px solid blue; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('单独一条 border: inherit 也不产生可见边框', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: inherit; } .card > button { border: 1px solid blue; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('border-width / border-color 上的 inherit 同样放行', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-width: inherit; border-color: inherit; } .card > button { border: 1px solid blue; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('四边长属性把宽度归零时不报套框', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border-top-width: 0; border-right-width: 0; border-bottom-width: 0; border-left-width: 0; } .card > button { border: 1px solid blue; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

test('overflow 简写覆盖 overflow-x 之后不再判定为裁切', (t) => {
  const f = fixture(t, {
    'style.css': '.filename { overflow-x: hidden; overflow: visible; text-overflow: ellipsis; }',
  });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('overflow 取值看不清时放行，不在变量名里搜关键词', (t) => {
  const f = fixture(t, {
    'style.css': '.filename { overflow: var(--hidden); text-overflow: ellipsis; }',
  });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('overflow 简写仍能判定裁切（正向对照）', (t) => {
  const f = fixture(t, {
    'style.css': '.filename { overflow: hidden; text-overflow: ellipsis; }',
  });
  assert.ok(has(f.scan(), 'FILENAME_TRUNCATION'));
});

test('overflow-x 单独声明仍能判定裁切（正向对照）', (t) => {
  const f = fixture(t, {
    'style.css': '.filename { overflow-x: hidden; text-overflow: ellipsis; }',
  });
  assert.ok(has(f.scan(), 'FILENAME_TRUNCATION'));
});

test('overflow-y 单独裁切不作为水平裁切依据（text-overflow 只看水平方向）', (t) => {
  const f = fixture(t, {
    'style.css': '.filename { overflow-y: hidden; text-overflow: ellipsis; }',
  });
  assert.equal(has(f.scan(), 'FILENAME_TRUNCATION'), false);
});

test('拼错的颜色名会让整条声明失效，不算可见边框', (t) => {
  const f = fixture(t, {
    'style.css': '.card { border: 1px solid red; } .card > button { border: 1px solid notacolour; }',
  });
  assert.equal(has(f.scan(), 'NESTED_BORDER'), false);
});

// ---- 触摸热区（视觉尺寸 ≠ 热区尺寸）

test('可点区域明显小于 28px 会被要求复核', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; }' });
  const result = f.scan();
  assert.ok(has(result, 'SMALL_TOUCH_TARGET'));
  assert.equal(result.findings.find((x) => x.code === 'SMALL_TOUCH_TARGET').severity, 'REVIEW');
  assert.equal(result.counts.ERROR, 0);
});

test('热区达标时不报', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 44px; height: 44px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('content-box 下 padding 撑开的热区不算太小', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; padding: 8px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('border-box 下 padding 撑不开热区，仍然报', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; padding: 8px; box-sizing: border-box; }' });
  assert.ok(has(f.scan(), 'SMALL_TOUCH_TARGET'));
});

test('普通图标不算控件，不报热区问题', (t) => {
  const f = fixture(t, { 'style.css': '.icon { width: 16px; height: 16px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('控件里的那张图（.btn__icon）不算控件本身，不报', (t) => {
  const f = fixture(t, { 'style.css': '.btn__icon { width: 16px; height: 16px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('button 元素本身热区过小会被报', (t) => {
  const f = fixture(t, { 'style.css': 'button { width: 20px; height: 20px; }' });
  assert.ok(has(f.scan(), 'SMALL_TOUCH_TARGET'));
});

test('role="button" 的元素同样会被报', (t) => {
  const f = fixture(t, { 'style.css': '[role="button"] { width: 20px; height: 20px; }' });
  assert.ok(has(f.scan(), 'SMALL_TOUCH_TARGET'));
});

test('有 min-width 下限兜底时放行', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; min-width: 44px; min-height: 44px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('取值看不清时一律放行（var / 百分比 / 缺宽度）', (t) => {
  // 宽度看不清 + 高度也达标 → 放行
  const a = fixture(t, { 'style.css': '.icon-btn { width: var(--w); height: 44px; }' });
  assert.equal(has(a.scan(), 'SMALL_TOUCH_TARGET'), false);
  const b = fixture(t, { 'style.css': '.icon-btn { width: 20%; height: 44px; }' });
  assert.equal(has(b.scan(), 'SMALL_TOUCH_TARGET'), false);
  const c = fixture(t, { 'style.css': '.icon-btn { height: 44px; }' });
  assert.equal(has(c.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('宽度看不清时，高度这一侧仍然独立判定', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: var(--w); height: 16px; }' });
  const result = f.scan();
  assert.ok(has(result, 'SMALL_TOUCH_TARGET'));
  assert.ok(result.findings.find((x) => x.code === 'SMALL_TOUCH_TARGET').message.includes('高 16px'));
});

test('只有一边过小才算问题，两边都达标时不报', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 44px; height: 16px; }' });
  const result = f.scan();
  assert.ok(has(result, 'SMALL_TOUCH_TARGET'));
  assert.ok(result.findings.find((x) => x.code === 'SMALL_TOUCH_TARGET').message.includes('高 16px'));
  assert.ok(!result.findings.find((x) => x.code === 'SMALL_TOUCH_TARGET').message.includes('宽 44px'));
});

test('仅鼠标精确指针下生效的目标不报（触摸场景才成立的问题）', (t) => {
  const f = fixture(t, { 'style.css': '@media (pointer: fine) { .icon-btn { width: 16px; height: 16px; } }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('同一作用域内重复定义时放行（生效值不确定）', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; } .icon-btn { width: 44px; height: 44px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('带 !important 的声明优先，不按被覆盖的旧值报', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; width: 44px !important; height: 44px !important; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('padding 取值看不清时放行，不靠猜', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 16px; height: 16px; padding: var(--pad); }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('边框与阴影不影响热区判定，不产生误报', (t) => {
  const f = fixture(t, { 'style.css': '.icon-btn { width: 44px; height: 44px; border: 2px solid #333; box-shadow: 0 2px 8px rgba(0,0,0,.3); }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('透明覆盖层撑开热区的推荐写法不误报', (t) => {
  const f = fixture(t, {
    'style.css': '.icon-btn { position: relative; width: 16px; height: 16px; } .icon-btn::after { content: ""; position: absolute; inset: -14px; }',
  });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('按钮里的文字不是控件本身，不报热区问题', (t) => {
  const f = fixture(t, { 'style.css': '.btn span { width: 16px; height: 16px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('后代选择器里的子元素不按控件判定', (t) => {
  const f = fixture(t, { 'style.css': '.btn .icon { width: 16px; height: 16px; }' });
  assert.equal(has(f.scan(), 'SMALL_TOUCH_TARGET'), false);
});

test('关闭按钮的类名同样适用（close 是控件线索）', (t) => {
  const f = fixture(t, { 'style.css': '.close { width: 16px; height: 16px; }' });
  assert.ok(has(f.scan(), 'SMALL_TOUCH_TARGET'));
});

// ---- 扫描覆盖

test('空文件被正常扫描，不算覆盖不完整', (t) => {
  const f = fixture(t, { 'empty.css': '' });
  const result = f.scan();
  assert.equal(result.coverage.styleBlocks, 1);
  assert.equal(result.exitCode, 0);
  assert.equal(result.findings.length, 0);
});

test('目录里没有任何样式时退出码为 2，不当成"没有问题"', (t) => {
  const f = fixture(t, { 'notes/readme.txt': 'nothing here' });
  const result = f.scan();
  assert.equal(result.coverage.styleBlocks, 0);
  assert.equal(result.exitCode, 2);
});

test('目标不存在时退出码为 2', (t) => {
  const f = fixture(t, { 'style.css': '.a { color: #222; }' });
  const result = f.scan('missing.css');
  assert.equal(result.exitCode, 2);
  assert.equal(result.readFailures.length, 1);
});

test('CLI 对未扫描到任何样式时以退出码 2 结束', (t) => {
  const f = fixture(t, { 'notes/readme.txt': 'nothing here' });
  const run = spawnSync(process.execPath, [script, '--json', join(f.root, 'notes')], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.equal(JSON.parse(run.stdout).coverage.styleBlocks, 0);
});
