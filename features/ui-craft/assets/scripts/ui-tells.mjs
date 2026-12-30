#!/usr/bin/env node
// Read-only, dependency-free CSS hints. No page scripts are executed.
// This small lexer is intentionally not a CSS compiler or cascade/layout engine.
import { readFileSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SUPPORTED = new Set(['.css', '.html', '.htm', '.vue', '.svelte']);
const UNSUPPORTED = new Set(['.scss', '.sass', '.less', '.js', '.mjs', '.ts', '.jsx', '.tsx']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', 'vendor']);
const NUMERIC = /^(?:counter|timer|clock|elapsed|duration|stat-value|countdown|clock-display)$/;
const SEVERITY = { ERROR: 0, WARN: 1, REVIEW: 2 };
const blank = (text) => text.replace(/[^\r\n]/g, ' ');
const normalized = (text) => text.trim().replace(/\s+/g, ' ');
const valueOf = (decl) => decl.value.replace(/\s*!important\s*$/i, '').trim();

function stripComments(text) {
  let result = '', quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      result += c;
      if (c === '\\' && i + 1 < text.length) result += text[++i];
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
      result += c;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close < 0 ? text.length : close + 2;
      result += blank(text.slice(i, end));
      i = end - 1;
    } else result += c;
  }
  return result;
}

// Split lists without treating commas inside functions/strings as delimiters.
function splitTopLevel(text, delimiter = ',') {
  const parts = [];
  let start = 0, depth = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === delimiter && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseCss(text, offset = 0) {
  const clean = stripComments(text), rules = [], statements = [], conditions = [], problems = [];
  function scope(start, context, expectsClose) {
    const declarations = [];
    let begin = start, quote = '', parens = 0, brackets = 0;
    const statement = (end) => {
      const raw = clean.slice(begin, end), trimmed = raw.trim();
      if (!trimmed) return;
      const index = offset + begin + raw.search(/\S/);
      if (trimmed.startsWith('@')) statements.push({ text: trimmed, index });
      else {
        const m = /^([\w-]+)\s*:\s*([\s\S]*)$/.exec(trimmed);
        if (m) declarations.push({ property: m[1].toLowerCase(), value: m[2], index });
      }
    };
    const finish = () => {
      if (declarations.length) rules.push({ ...context, declarations });
    };
    for (let i = start; i < clean.length; i++) {
      const c = clean[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '(') { parens++; continue; }
      if (c === ')') {
        if (parens === 0) problems.push({ index: offset + i, message: '多余的闭合圆括号' });
        else parens--;
        continue;
      }
      if (c === '[') { brackets++; continue; }
      if (c === ']') {
        if (brackets === 0) problems.push({ index: offset + i, message: '多余的闭合方括号' });
        else brackets--;
        continue;
      }
      if (parens || brackets) continue;
      if (c === ';') { statement(i); begin = i + 1; }
      else if (c === '{') {
        const raw = clean.slice(begin, i), header = raw.trim();
        const index = offset + begin + Math.max(0, raw.search(/\S/));
        let child;
        if (header.startsWith('@')) {
          conditions.push({ text: header, index });
          child = {
            ...context,
            conditions: [...context.conditions, header],
            keyframes: context.keyframes || /^@(?:-\w+-)?keyframes\b/i.test(header),
          };
        } else {
          const selector = !context.selector ? header
            : header.includes('&') ? header.replaceAll('&', context.selector)
              : `${context.selector} ${header}`;
          child = { ...context, selector, index };
        }
        i = scope(i + 1, child, true);
        begin = i + 1;
      } else if (c === '}') {
        statement(i);
        if (!expectsClose) problems.push({ index: offset + i, message: '多余的闭合花括号' });
        finish();
        return i;
      }
    }
    statement(clean.length);
    finish();
    if (expectsClose) problems.push({ index: context.index ?? offset + start, message: '未闭合的规则块' });
    if (quote || parens || brackets) problems.push({ index: offset + start, message: '字符串、函数或属性选择器未闭合' });
    return clean.length;
  }
  scope(0, { selector: '', conditions: [], keyframes: false, index: offset }, false);
  return { rules, statements, conditions, problems };
}

function attributes(text) {
  const result = {};
  const re = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of text.matchAll(re)) result[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return result;
}

function markupParts(text) {
  const clean = text.replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, blank);
  const styles = [];
  for (const m of clean.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)) {
    const attrs = attributes(m[1]);
    const openLength = m[0].indexOf('>') + 1;
    styles.push({ attrs, text: m[2], offset: m.index + openLength, index: m.index });
  }
  const markup = clean.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, blank);
  const tags = [];
  for (const m of markup.matchAll(/<([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    tags.push({ tag: m[1].toLowerCase(), attrs: attributes(m[2]), index: m.index });
  }
  return { styles, tags };
}

function importedUrl(statement) {
  return /^@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)|"([^"]+)"|'([^']+)')/i
    .exec(statement)?.slice(1).find((v) => v !== undefined);
}

function times(value) {
  if (/\b(?:var|calc|env)\s*\(/i.test(value)) return null;
  // Strings and function arguments cannot be duration tokens at the top level.
  const top = value.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w-]+\([^)]*\)/g, ' ');
  return [...top.matchAll(/(?<![\w.-])([+-]?(?:\d+(?:\.\d*)?|\.\d+))(ms|s)\b/gi)]
    .map((m) => Number(m[1]) * (m[2].toLowerCase() === 's' ? 1000 : 1));
}

function transitionDurations(decl) {
  const value = valueOf(decl);
  if (decl.property === 'transition-duration') return times(value);
  if (decl.property !== 'transition') return [];
  const result = [];
  for (const part of splitTopLevel(value)) {
    const found = times(part);
    if (found === null) return null;
    if (found.length) result.push(found[0]); // Second time is a delay, not a duration.
  }
  return result;
}

const hasCondition = (rule, re) => rule.conditions.some((c) => re.test(c));
const REDUCE_QUERY = /^@media\s*\(\s*prefers-reduced-motion\s*(?::\s*reduce\s*)?\)\s*$/i;
const NO_PREFERENCE_QUERY = /^@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)\s*$/i;
// A compound or negated query cannot certify handling for every reduced-motion viewport.
const isReduced = (rule) => rule.conditions.some((c) => REDUCE_QUERY.test(c))
  && rule.conditions.every((c) => REDUCE_QUERY.test(c) || /^@layer\b/i.test(c));
const isNoPreference = (rule) => rule.conditions.some((c) => NO_PREFERENCE_QUERY.test(c));
const selectors = (rule) => splitTopLevel(rule.selector).map(normalized);

function sameTarget(override, target) {
  return selectors(override).some((s) => s === '*' || selectors(target).includes(s));
}

function removesMotion(rule, kind) {
  return rule.declarations.some((d) => {
    if (d.property === kind && /^(?:none|0(?:ms|s)?)$/i.test(valueOf(d))) return true;
    if (d.property !== `${kind}-duration`) return false;
    const durations = times(valueOf(d));
    return durations?.length > 0 && durations.every((ms) => ms >= 0 && ms <= 1);
  });
}

function hasMotion(rule, kind) {
  return rule.declarations.some((d) => {
    if (kind === 'transition') {
      if (!/^transition(?:-duration)?$/.test(d.property)) return false;
      const durations = transitionDurations(d);
      return durations === null || durations.some((ms) => ms > 0);
    }
    if (!/^animation(?:-duration)?$/.test(d.property)) return false;
    const value = valueOf(d), durations = times(value);
    if (/^(?:none|initial|unset|0(?:ms|s)?)$/i.test(value)) return false;
    return durations === null || durations.some((ms) => ms > 0);
  });
}

function hasTabularValue(rule) {
  return rule.declarations.some((d) =>
    d.property === 'font-variant-numeric' && /\btabular-nums\b/i.test(valueOf(d))
      || d.property === 'font-feature-settings' && /["']tnum["'](?:\s+(?:1|on))?(?:\s*,|\s*$)/i.test(valueOf(d)));
}

// Only recognize simple unconditional selectors. Unknown cascade stays REVIEW.
function tabularApplies(rules, candidate) {
  return rules.some((r) => !r.keyframes && r.conditions.length === 0 && hasTabularValue(r)
    && selectors(r).some((s) => ['*', ':root', 'html', 'body'].includes(s)
      || candidate.tokens.includes(s) || candidate.tag === s));
}

function focusReplacement(rule) {
  return rule.declarations.some((d) => {
    const value = valueOf(d);
    if (/\btransparent\b|#(?:0000|00000000)\b/i.test(value)) return false;
    return (d.property === 'outline' && !/^(?:none|0(?:px)?)(?:\s|$)/i.test(value))
      || (d.property === 'outline-style' && !/^(?:none|hidden)$/i.test(value))
      || (d.property === 'box-shadow' && !/^none$/i.test(value));
  });
}

// ---------------------------------------------------------------- 界面细则检查
// 这一组来自大厂界面细则里的三条**可以在 CSS 里看出来**的规则。
// 判定一律用 REVIEW —— 它们需要人在浏览器里确认，不能自动判合格或失败。

const pxOnly = (value) => {
  const text = (value || '').trim();
  if (text === '0') return 0;   // CSS 允许无单位零
  const m = /^(\d+(?:\.\d+)?)px$/.exec(text);
  return m ? Number(m[1]) : null;
};

// 浮点比较容差：3.6 = 2.4 + 1.2 这类算式不该被当成不同心。
const EPSILON = 0.01;

const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];
const BORDER_CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const BORDER_STYLE_KEYWORDS = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']);
const BORDER_WIDTH_KEYWORDS = { thin: 1, medium: 3, thick: 5 };

// 同一属性被写多次时按 CSS 覆盖规则取值：后者覆盖前者，带 !important 的优先。
// 取到被覆盖的旧值就会拿错值去比，直接产生误报。
const winningDecls = (rule) => {
  const picked = new Map();
  for (const d of rule.declarations) {
    const important = /\s*!\s*important\s*$/i.test(d.value || '');
    const prev = picked.get(d.property);
    if (!prev || important || !prev.important) picked.set(d.property, { decl: d, important });
  }
  return picked;
};

const declValue = (rule, property) => {
  const hit = winningDecls(rule).get(property);
  return hit ? valueOf(hit.decl) : null;
};

// 看不清的取值一律放行，绝不猜。
// CSS-wide 关键字（inherit / initial / unset / revert / revert-layer）意味着「值来自别处」，
// 不是本元素自己的确定取值 ⇒ 一律当 unknown，不能当成已知值。
const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
const isCssWideKeyword = (value) => CSS_WIDE_KEYWORDS.has(String(value ?? '').trim().toLowerCase());
const isUnknownCss = (value) => isCssWideKeyword(value)
  || /\b(?:var|calc|min|max|clamp|env|attr)\s*\(/i.test(value || '');

// CSS 具名颜色（CSS Color Level 4）+ currentcolor。白名单之外的单词不是颜色。
const CSS_NAMED_COLORS = new Set(["aliceblue","antiquewhite","aqua","aquamarine","azure","beige","bisque","black","blanchedalmond","blue","blueviolet","brown","burlywood","cadetblue","chartreuse","chocolate","coral","cornflowerblue","cornsilk","crimson","cyan","darkblue","darkcyan","darkgoldenrod","darkgray","darkgreen","darkgrey","darkkhaki","darkmagenta","darkolivegreen","darkorange","darkorchid","darkred","darksalmon","darkseagreen","darkslateblue","darkslategray","darkslategrey","darkturquoise","darkviolet","deeppink","deepskyblue","dimgray","dimgrey","dodgerblue","firebrick","floralwhite","forestgreen","fuchsia","gainsboro","ghostwhite","gold","goldenrod","gray","green","greenyellow","grey","honeydew","hotpink","indianred","indigo","ivory","khaki","lavender","lavenderblush","lawngreen","lemonchiffon","lightblue","lightcoral","lightcyan","lightgoldenrodyellow","lightgray","lightgreen","lightgrey","lightpink","lightsalmon","lightseagreen","lightskyblue","lightslategray","lightslategrey","lightsteelblue","lightyellow","lime","limegreen","linen","magenta","maroon","mediumaquamarine","mediumblue","mediumorchid","mediumpurple","mediumseagreen","mediumslateblue","mediumspringgreen","mediumturquoise","mediumvioletred","midnightblue","mintcream","mistyrose","moccasin","navajowhite","navy","oldlace","olive","olivedrab","orange","orangered","orchid","palegoldenrod","palegreen","paleturquoise","palevioletred","papayawhip","peachpuff","peru","pink","plum","powderblue","purple","rebeccapurple","red","rosybrown","royalblue","saddlebrown","salmon","sandybrown","seagreen","seashell","sienna","silver","skyblue","slateblue","slategray","slategrey","snow","springgreen","steelblue","tan","teal","thistle","tomato","turquoise","violet","wheat","white","whitesmoke","yellow","yellowgreen","currentcolor"]);

/**
 * 颜色的透明度：transparent / opaque / unknown。
 * 不能只认「透明黑」——rgba(255,0,0,0)、#fff0、rgb(255 0 0 / 0%) 都是透明的。
 * 认不出的颜色表达式一律当 unknown，放行。
 */
const colorAlpha = (value) => {
  const v = (value || '').trim();
  if (!v) return 'opaque';                       // currentcolor
  if (/^transparent$/i.test(v)) return 'transparent';
  const hex = /^#([0-9a-f]{3,8})$/i.exec(v);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 6) return 'opaque';
    if (h.length === 4) return h[3] === '0' ? 'transparent' : 'opaque';
    if (h.length === 8) return h.slice(6) === '00' ? 'transparent' : 'opaque';
    return 'unknown';
  }
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/i.exec(v);
  if (fn) {
    const body = fn[2].trim();
    let alpha = null;
    const slash = body.split('/');
    if (slash.length === 2) alpha = slash[1].trim();
    else {
      const comma = body.split(',').map((s) => s.trim());
      if (comma.length === 4) alpha = comma[3];
      else if (comma.length === 3 && /^(?:rgba|hsla)$/i.test(fn[1])) alpha = comma[2];
      else {
        const space = body.split(/\s+/).filter(Boolean);
        if (space.length === 4) alpha = space[3];
      }
    }
    if (alpha === null) return 'opaque';
    const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(%?)$/.exec(alpha);
    if (!m) return 'unknown';
    const amount = Number(m[1]);
    if (!Number.isFinite(amount)) return 'unknown';
    const ratio = m[2] === '%' ? amount / 100 : amount;
    if (ratio === 0) return 'transparent';
    if (ratio > 0 && ratio <= 1) return 'opaque';
    return 'unknown';
  }
  if (isUnknownCss(v)) return 'unknown';
  if (/^[a-z]+$/i.test(v)) {
    // 只有真正的 CSS 具名颜色才算不透明；拼错的名字会让整条声明失效 ⇒ unknown，放行。
    return CSS_NAMED_COLORS.has(v.toLowerCase()) ? 'opaque' : 'unknown';
  }
  return 'unknown';
};

// 只有「单一 px 值」才能参与几何比较；多值写法可能各边/各角不同，一律放行。
const uniformPx = (value) => {
  if (value === null || value === undefined) return null;
  const parts = splitTopLevel(String(value), ' ').map((s) => s.trim()).filter(Boolean);
  if (parts.length !== 1) return null;
  return pxOnly(parts[0]);
};

// 1–4 个值 → 上/右/下/左
const splitSides = (value) => {
  const parts = splitTopLevel(String(value ?? ''), ' ').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  return [parts[0], parts[1], parts[2], parts[3]];
};

// 1–4 个值 → 左上/右上/右下/左下
const splitCorners = (value) => {
  const parts = splitTopLevel(String(value ?? ''), ' ').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
  if (parts.length === 2) return [parts[0], parts[1], parts[1], parts[0]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  return [parts[0], parts[1], parts[2], parts[3]];
};

const borderWidthPx = (value) => {
  const v = (value || '').trim().toLowerCase();
  if (v === '0') return 0;
  if (Object.prototype.hasOwnProperty.call(BORDER_WIDTH_KEYWORDS, v)) return BORDER_WIDTH_KEYWORDS[v];
  const m = /^(\d+(?:\.\d+)?)px$/.exec(v);
  return m ? Number(m[1]) : null;   // em/rem/%/var → 算不出宽度
};

// border 简写会把没写的分量重置成初始值：width=medium、style=none、color=currentcolor。
const parseBorderShorthand = (value) => {
  const parts = splitTopLevel(value, ' ').map((s) => s.trim()).filter(Boolean);
  const out = { width: null, style: null, color: null };
  for (const part of parts) {
    if (isUnknownCss(part)) return null;
    const lower = part.toLowerCase();
    if (BORDER_STYLE_KEYWORDS.has(lower)) { out.style = lower; continue; }
    if (/^(?:0|thin|medium|thick)$/.test(lower)
      || /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|em|rem|%|pt|vh|vw)$/i.test(part)) { out.width = part; continue; }
    out.color = part;
  }
  return { width: out.width ?? 'medium', style: out.style ?? 'none', color: out.color };
};

// border 相关属性：简写与四边长属性都要认（border-top-width / border-right-style …）
const isBorderProperty = (property) => /^border(?:-[a-z]+){0,2}$/.test(property);
const BORDER_SIDE_NAMES = new Set(['top', 'right', 'bottom', 'left']);
const BORDER_COMPONENT_NAMES = new Set(['width', 'style', 'color']);

/**
 * border 属性的结构：border / border-<边> / border-<分量> / border-<边>-<分量>。
 * 不能用正则一把拆：'border-width' 的 width 是分量，不是边名。
 */
const parseBorderProperty = (property) => {
  if (property === 'border') return { side: null, component: null };
  const m = /^border-(.+)$/.exec(property);
  if (!m) return null;
  const parts = m[1].split('-');
  if (parts.length === 1) {
    if (BORDER_SIDE_NAMES.has(parts[0])) return { side: parts[0], component: null };
    if (BORDER_COMPONENT_NAMES.has(parts[0])) return { side: null, component: parts[0] };
    return null;
  }
  if (parts.length === 2 && BORDER_SIDE_NAMES.has(parts[0]) && BORDER_COMPONENT_NAMES.has(parts[1])) {
    return { side: parts[0], component: parts[1] };
  }
  return null;
};

/**
 * 把一条边框声明展开成「边 × 分量」条目。
 * 简写的 !important 会同时作用于它包含的每个分量。
 */
const expandBorderDecl = (property, value) => {
  const shape = parseBorderProperty(property);
  if (!shape) return null;
  const { side, component } = shape;
  const sides = side ? [side] : BORDER_SIDES;
  if (component) {
    if (side) return [{ side, component, value, unknown: isUnknownCss(value) }];
    const parts = splitSides(value);
    if (!parts) return sides.map((s) => ({ side: s, component, value: null, unknown: true }));
    if (component === 'style' && parts.some((p) => !BORDER_STYLE_KEYWORDS.has(p.toLowerCase()))) {
      return sides.map((s) => ({ side: s, component, value: null, unknown: true }));
    }
    if (component !== 'color' && parts.some((p) => isUnknownCss(p))) {
      return sides.map((s) => ({ side: s, component, value: null, unknown: true }));
    }
    // 颜色允许 var()/calc()（colorAlpha 会判成 unknown），但 CSS-wide 关键字必须拦下来。
    if (component === 'color' && parts.some((p) => isCssWideKeyword(p))) {
      return sides.map((s) => ({ side: s, component, value: null, unknown: true }));
    }
    return sides.map((s, i) => ({ side: s, component, value: parts[i], unknown: false }));
  }
  const parsed = parseBorderShorthand(value);
  if (!parsed) {
    return sides.flatMap((s) => ['width', 'style', 'color']
      .map((c) => ({ side: s, component: c, value: null, unknown: true })));
  }
  return sides.flatMap((s) => ['width', 'style', 'color']
    .map((c) => ({ side: s, component: c, value: parsed[c], unknown: false })));
};

/**
 * 一条规则里每个「边 × 分量」的生效值。
 * 简写与长属性之间的优先级按 CSS 级联：!important 的简写作用于它包含的每个分量，
 * 同一分量里后写的覆盖先写的。某个分量看不清就只把这个分量标成 unknown，
 * 不会把别的分量的取值一起清掉。
 */
const borderComponents = (rule) => {
  const picked = new Map();
  for (const d of rule.declarations) {
    if (!isBorderProperty(d.property)) continue;
    const important = /\s*!\s*important\s*$/i.test(d.value || '');
    const entries = expandBorderDecl(d.property, valueOf(d));
    if (!entries) continue;
    for (const e of entries) {
      const key = e.side + '.' + e.component;
      const prev = picked.get(key);
      const candidate = { value: e.value, unknown: e.unknown, important, order: d.index };
      if (!prev
        || (candidate.important && !prev.important)
        || (candidate.important === prev.important && candidate.order >= prev.order)) {
        picked.set(key, candidate);
      }
    }
  }
  return picked;
};

/**
 * 一条规则的边框情况。
 * state: none（没有可见边框）/ visible（至少一边可见）/ unknown（看不清）。
 * layoutWidth: 四边等宽时的**布局宽度**。透明边框照样占宽度，style:none/hidden 才不占。
 */
const borderInfo = (rule) => {
  const components = borderComponents(rule);
  const states = {}, layout = {};
  for (const side of BORDER_SIDES) {
    const width = components.get(side + '.width');
    const style = components.get(side + '.style');
    const color = components.get(side + '.color');
    const styleMissing = style === undefined;
    const styleUnknown = !styleMissing && style.unknown;
    const styleValue = styleMissing ? 'none' : String(style.value).toLowerCase();
    const widthMissing = width === undefined;
    const widthUnknown = !widthMissing && width.unknown;
    const widthPx = widthMissing ? 3 : widthUnknown ? null : borderWidthPx(width.value);   // border-width 初始值 medium = 3px
    const colorMissing = color === undefined;
    const colorUnknown = !colorMissing && color.unknown;
    const alpha = colorMissing ? 'opaque' : colorUnknown ? 'unknown' : colorAlpha(color.value);
    let state;
    if (styleUnknown) state = 'unknown';
    else if (styleValue === 'none' || styleValue === 'hidden') state = 'invisible';
    else if (widthUnknown) state = 'unknown';
    else if (widthPx === null) state = 'unknown';
    else if (widthPx === 0) state = 'invisible';
    else if (alpha === 'unknown') state = 'unknown';
    else if (alpha === 'transparent') state = 'invisible';
    else state = 'visible';
    states[side] = state;
    if (styleUnknown) layout[side] = null;
    else if (styleValue === 'none' || styleValue === 'hidden') layout[side] = 0;
    else if (widthUnknown) layout[side] = null;
    else layout[side] = widthPx;
  }
  const all = Object.values(states);
  const state = all.includes('visible') ? 'visible' : all.includes('unknown') ? 'unknown' : 'none';
  const layoutValues = BORDER_SIDES.map((s) => layout[s]);
  const layoutWidth = layoutValues.every((v) => v !== null) && layoutValues.every((v) => v === layoutValues[0])
    ? layoutValues[0] : null;
  return { state, states, layout, layoutWidth };
};

/**
 * 父元素的 padding：四边等宽时返回 px 值，否则放行。
 * 简写与四边长属性都要算进来；长属性与简写冲突时按 !important 与先后取生效值。
 */
const paddingUniformPx = (rule) => {
  const picked = new Map();
  const put = (side, value, important, order) => {
    const prev = picked.get(side);
    if (!prev || (important && !prev.important) || (important === prev.important && order >= prev.order)) {
      picked.set(side, { value, important, order });
    }
  };
  const winner = winningDecls(rule).get('padding');
  if (winner) {
    const parts = splitTopLevel(valueOf(winner.decl), ' ').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) return null;            // 多值一律放行
    const value = parts[0] ?? null;
    if (value !== null && isUnknownCss(value)) return null;
    for (const side of BORDER_SIDES) put(side, value, winner.important, winner.decl.index);
  }
  for (const d of rule.declarations) {
    const m = /^padding-(top|right|bottom|left)$/.exec(d.property);
    if (!m) continue;
    const important = /\s*!\s*important\s*$/i.test(d.value || '');
    put(m[1], valueOf(d), important, d.index);
  }
  const numbers = BORDER_SIDES.map((side) => {
    const hit = picked.get(side);
    if (!hit || hit.value === null) return 0;      // 没声明 padding → 0
    if (isUnknownCss(hit.value)) return null;
    return pxOnly(hit.value);
  });
  if (numbers.some((n) => n === null)) return null;
  if (!numbers.every((n) => Math.abs(n - numbers[0]) <= EPSILON)) return null;
  return numbers[0];
};

/**
 * 元素的圆角：四角等大时返回 px 值，否则放行。
 * border-radius 简写 + 四角长属性都要算进来。
 */
const radiusUniformPx = (rule) => {
  const picked = new Map();
  const put = (corner, value, important, order) => {
    const prev = picked.get(corner);
    if (!prev || (important && !prev.important) || (important === prev.important && order >= prev.order)) {
      picked.set(corner, { value, important, order });
    }
  };
  const winner = winningDecls(rule).get('border-radius');
  if (winner) {
    const parts = splitTopLevel(valueOf(winner.decl), ' ').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1) return null;            // 多值一律放行
    const value = parts[0] ?? null;
    if (value !== null && isUnknownCss(value)) return null;
    for (const corner of BORDER_CORNERS) put(corner, value, winner.important, winner.decl.index);
  }
  for (const d of rule.declarations) {
    const m = /^border-(top-left|top-right|bottom-right|bottom-left)-radius$/.exec(d.property);
    if (!m) continue;
    const important = /\s*!\s*important\s*$/i.test(d.value || '');
    put(m[1], valueOf(d), important, d.index);
  }
  const numbers = BORDER_CORNERS.map((corner) => {
    const hit = picked.get(corner);
    if (!hit || hit.value === null) return 0;     // 没声明圆角 → 0
    if (isUnknownCss(hit.value)) return null;
    return pxOnly(hit.value);
  });
  if (numbers.some((n) => n === null)) return null;
  if (!numbers.every((n) => Math.abs(n - numbers[0]) <= EPSILON)) return null;
  return numbers[0];
};

// 框里的控件（按钮/输入框），不含普通链接 —— 链接在卡片里画边是常见做法
const CONTROL_TOKEN = /(^|[\s>+~])(?:button|\.btn|\.button|input|select|textarea)(?![\w-])/i;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 父选择器与子选择器的关系。
 * child   = `>` 直接子级（层级可证明）
 * descendant = 空格后代（层级不可证明）
 */
const selectorRelation = (parentSelector, childSelector) => {
  const p = parentSelector.trim(), c = childSelector.trim();
  if (!p || !c) return 'none';
  const direct = new RegExp('^' + escapeRegExp(p) + '\\s*>\\s*(.+)$').exec(c);
  if (direct) return /[\s>+~]/.test(direct[1].trim()) ? 'descendant' : 'child';
  const descendant = new RegExp('^' + escapeRegExp(p) + '\\s+(.+)$').exec(c);
  if (descendant) return 'descendant';
  return 'none';
};

// 规则所在的条件作用域（媒体查询、层等）。父子作用域不同 → 关系不成立。
const conditionKey = (rule) => (rule.conditions || [])
  .map((c) => (typeof c === 'string' ? c : c.text)).join(' && ');

// 同一条选择器在同一作用域里出现多次 → 生效值不确定，一律放行。
const ambiguousSelectors = (rules) => {
  const count = new Map();
  for (const r of rules) for (const s of selectors(r)) {
    const key = conditionKey(r) + '||' + s;
    count.set(key, (count.get(key) || 0) + 1);
  }
  const bad = new Set();
  for (const [key, n] of count) if (n > 1) bad.add(key);
  return bad;
};
const isAmbiguous = (bad, rule, selector) => bad.has(conditionKey(rule) + '||' + selector);
const ruleIsAmbiguous = (bad, rule) => selectors(rule).some((s) => isAmbiguous(bad, rule, s));

// 子元素带外边距时，实际间距不由父级 padding 决定 → 放行。
const marginChangesGap = (rule) => rule.declarations.some((d) => {
  if (!/^margin(?:-[a-z]+)?$/.test(d.property)) return false;
  const v = valueOf(d);
  if (isUnknownCss(v)) return true;
  return splitTopLevel(v, ' ').map((s) => s.trim()).filter(Boolean)
    .some((part) => part.toLowerCase() !== '0' && part.toLowerCase() !== '0px');
});

/**
 * 圆角同心：外圈 = 里圈 + 缝。两者弯得一样大，拐角处的缝会一头宽一头窄。
 * 只在能证明是直接子级（>）时判定：后代选择器层级未知，父的 padding 不一定算在它身上。
 * 缝 = 父的 padding + 父的**布局边框宽度**（透明边框也占宽度，style:none 才不占）。
 */
function radiusConcentric(rules) {
  const found = [];
  const bad = ambiguousSelectors(rules);
  for (const parent of rules) {
    if (ruleIsAmbiguous(bad, parent)) continue;
    const R = radiusUniformPx(parent);
    if (R === null || R <= 0) continue;
    const P = paddingUniformPx(parent);
    if (P === null) continue;
    const info = borderInfo(parent);
    if (info.layoutWidth === null) continue;                  // 布局宽度看不清或各边不一致
    const B = info.layoutWidth;
    if (R - B - P < -EPSILON) continue;                       // 父层太紧，公式不适用
    for (const child of rules) {
      if (child === parent) continue;
      if (conditionKey(child) !== conditionKey(parent)) continue;   // 条件作用域不同
      if (ruleIsAmbiguous(bad, child)) continue;
      const R2 = radiusUniformPx(child);
      if (R2 === null || R2 <= 0) continue;
      if (marginChangesGap(child)) continue;
      for (const ps of selectors(parent)) {
        if (isAmbiguous(bad, parent, ps)) continue;
        for (const cs of selectors(child)) {
          if (isAmbiguous(bad, child, cs)) continue;
          if (selectorRelation(ps, cs) !== 'child') continue;   // 只认可证明的直接子级
          if (Math.abs((R2 + B + P) - R) <= EPSILON) continue;
          found.push({ file: child.file, index: child.index, parent: ps, child: cs, R, R2, P, B });
        }
      }
    }
  }
  return found;
}

/**
 * 套娃边框：带边框的容器里又画了一层边框的控件。
 * 只报能证明的一层嵌套（`>`）：后代选择器的层级无法确认，放行交给人工核对。
 * 父子两边都必须有**可见**边框才会报：宽度 0、style 为 none/hidden、颜色透明都不算。
 */
function nestedBorders(rules) {
  const found = [];
  const bad = ambiguousSelectors(rules);
  for (const parent of rules) {
    if (ruleIsAmbiguous(bad, parent)) continue;
    if (borderInfo(parent).state !== 'visible') continue;      // 父容器没有可见边框 → 不报
    for (const child of rules) {
      if (child === parent) continue;
      if (conditionKey(child) !== conditionKey(parent)) continue;
      if (ruleIsAmbiguous(bad, child)) continue;
      if (borderInfo(child).state !== 'visible') continue;
      for (const ps of selectors(parent)) {
        if (isAmbiguous(bad, parent, ps)) continue;
        for (const cs of selectors(child)) {
          if (isAmbiguous(bad, child, cs)) continue;
          if (selectorRelation(ps, cs) !== 'child') continue;   // 只认可证明的直接子级
          const rest = cs.slice(ps.length).replace(/^\s*>\s*/, '');
          if (!CONTROL_TOKEN.test(rest)) continue;
          found.push({ file: child.file, index: child.index, parent: ps, child: cs });
        }
      }
    }
  }
  return found;
}

// 文件名相关的词：整名 vs 片段。
const FILE_NAME_WORDS = new Set(['filename', 'attachment', 'docname']);
const FILE_PART_WORDS = new Set(['stem', 'base', 'icon', 'title', 'text', 'label', 'ext', 'extension', 'suffix', 'extname',
  'btn', 'button', 'action', 'close', 'download', 'remove', 'more', 'menu', 'link', 'wrap', 'row', 'item', 'list', 'box',
  'container', 'preview', 'thumb', 'avatar', 'size', 'type', 'meta', 'path', 'dir', 'folder', 'header', 'cell', 'badge', 'tag']);
const FILE_EXT_WORDS = new Set(['ext', 'extension', 'suffix', 'extname']);

const selectorWords = (selector) => {
  const words = [];
  for (const m of selector.matchAll(/[.#]?([A-Za-z][\w-]*)/g)) {
    const raw = m[1];
    for (const piece of raw.split(/[-_]+/)) {
      for (const camel of piece.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/\s+/)) {
        if (camel) words.push(camel.toLowerCase());
      }
    }
  }
  return words;
};

const isFileNameSelector = (selector) => {
  const words = selectorWords(selector);
  if (words.some((w) => FILE_NAME_WORDS.has(w))) return true;
  return words.includes('file') && words.includes('name');
};

/**
 * overflow 的生效值：只看水平轴（text-overflow 只在水平方向生效）。
 * `overflow` 简写会同时设置 x/y，所以它与 `overflow-x` 在同一条轴上竞争，
 * 按 CSS 级联选出生效值（!important 优先、后来者覆盖）。
 * 认不出的值（var() / calc() / CSS-wide 关键字 / 生僻关键字）一律当 unknown → 放行。
 */
const OVERFLOW_AXIS_VALUES = new Set(['visible', 'hidden', 'clip', 'scroll', 'auto']);
const overflowAxisState = (rule) => {
  const candidates = [];
  for (const d of rule.declarations) {
    const prop = String(d.property || '').toLowerCase();
    const value = valueOf(d);
    const important = /\s*!\s*important\s*$/i.test(d.value || '');
    if (prop === 'overflow-x') {
      candidates.push({ value, important, order: d.index });
    } else if (prop === 'overflow') {
      const parts = splitTopLevel(value, ' ').map((s) => s.trim()).filter(Boolean);
      if (!parts.length) return 'unknown';
      candidates.push({ value: parts[0], important, order: d.index });   // 简写的第一个值给 x
    }
  }
  if (!candidates.length) return 'none';
  let winner = null;
  for (const c of candidates) {
    if (!winner
      || (c.important && !winner.important)
      || (c.important === winner.important && c.order >= winner.order)) {
      winner = c;
    }
  }
  const v = String(winner.value || '').trim().toLowerCase();
  if (isUnknownCss(v) || !OVERFLOW_AXIS_VALUES.has(v)) return 'unknown';
  return (v === 'hidden' || v === 'clip') ? 'clipped' : 'not-clipped';
};

/**
 * 文件名截断：省略号落在末尾会把扩展名一起截掉，看不出是 PDF 还是 Excel。
 * 口径：只报看起来承载整个文件名的元素；同一作用域里存在独立扩展名元素时不报；
 * 没有确认存在裁切（overflow: hidden/clip）时不报；同一作用域内重复定义时不报。
 */
function filenameTruncation(rules) {
  const found = [];
  const bad = ambiguousSelectors(rules);
  for (const rule of rules) {
    const scope = conditionKey(rule);
    for (const selector of selectors(rule)) {
      if (isAmbiguous(bad, rule, selector)) continue;          // 同作用域重复定义 → 放行
      if (!isFileNameSelector(selector)) continue;
      const words = selectorWords(selector);
      if (words.some((w) => FILE_PART_WORDS.has(w))) continue;  // 只是名字的一段 → 放行
      const hasSeparateExtension = rules.some((r) => conditionKey(r) === scope
        && selectors(r).some((s) => {
          const other = selectorWords(s);
          return other.some((w) => FILE_EXT_WORDS.has(w)) && isFileNameSelector(s);
        }));
      if (hasSeparateExtension) continue;                       // 扩展名单独保留 → 放行
      const clipState = overflowAxisState(rule);
      if (clipState !== 'clipped') continue;                    // 没有裁切就没有省略号；看不清也放行
      const value = declValue(rule, 'text-overflow');
      if (value === null || !/^ellipsis$/i.test(value)) continue;   // 被覆盖成 clip 就不会截断
      found.push({ file: rule.file, index: rule.index, selector });
    }
  }
  return found;
}

/**
 * 触摸热区：视觉尺寸和热区尺寸是两件事。
 * 图标 16px 可以精致，但可点区域必须够手指 —— 硬底线 28px，常规 44px，拇指高频区 48px。
 *
 * 口径（宁可漏报不可误报）：
 * - 只看**控件自己的盒子**。图标的宽高由父级按钮的 padding 撑起来，是正常写法，不报。
 * - 宽或高只要有一项**能证明**小于 28px 才报：声明值在两种盒模型假设下都 < 28。
 *   content-box 时 padding 会撑开热区，border-box 时不会；
 *   规则自己写了 box-sizing 就按它算，没写就要求两种假设都不达标才报。
 * - padding / min-width / 宽度取值看不清 → 放行。
 * - 类名只认控件线索，且排除"控件里的那张图"（.btn__icon / .icon-btn 这类分开处理）。
 */
const TOUCH_MIN = 28;

// 控件名字的词段线索
const INTERACTIVE_SEGMENTS = new Set([
  'btn', 'button', 'iconbutton', 'closebutton', 'togglebutton', 'switchbutton',
  'close', 'dismiss', 'toggle', 'switch', 'fab',
]);

// 结尾是这些词 = 那是图形本身，不是控件
const GRAPHIC_LAST_SEGMENT = new Set([
  'icon', 'icons', 'svg', 'img', 'image', 'graphic', 'glyph', 'symbol', 'mark', 'picture', 'photo',
]);

const lastSegment = (name) => {
  const parts = String(name).split(/[-_]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1].toLowerCase() : '';
};

/**
 * 选择器的主体复合选择器（最后一段）。
 * `.btn span` 的主体是 `span` —— 那是按钮里的文字，不是控件本身，不能当成控件。
 */
const subjectCompound = (selector) => {
  let depth = 0, quote = '', start = 0, last = '';
  const text = String(selector);
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? ' ';
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(' || c === '[') { depth++; continue; }
    if (c === ')' || c === ']') { depth--; continue; }
    if (depth === 0 && (c === ' ' || c === '\t' || c === '>' || c === '+' || c === '~')) {
      const piece = text.slice(start, i).trim();
      if (piece) last = piece;
      start = i + 1;
    }
  }
  return last;
};

const interactiveSelector = (selector) => {
  const subject = subjectCompound(selector);
  if (!subject) return false;
  if (/(^|[\s>+~])button(?![\w-])/i.test(subject)) return true;
  if (/\[\s*role\s*=\s*["']?button["']?\s*\]/i.test(subject)) return true;
  for (const m of subject.matchAll(/[.#]([A-Za-z_][\w-]*)/g)) {
    const name = m[1];
    if (GRAPHIC_LAST_SEGMENT.has(lastSegment(name))) continue;   // 控件里的那张图
    const segments = name.split(/[-_]+/).filter(Boolean).map((s) => s.toLowerCase());
    if (segments.some((s) => INTERACTIVE_SEGMENTS.has(s))) return true;
  }
  return false;
};

/**
 * 四边 padding 的 px 值。取值看不清（var / % / em）一律返回 null → 放行。
 * 简写与四边长属性都参与，按 !important 与先后取生效值。
 */
const paddingSidesPx = (rule) => {
  const picked = new Map();
  const put = (side, value, important, order) => {
    const prev = picked.get(side);
    if (!prev || (important && !prev.important) || (important === prev.important && order >= prev.order)) {
      picked.set(side, { value, important, order });
    }
  };
  const winner = winningDecls(rule).get('padding');
  if (winner) {
    const raw = valueOf(winner.decl);
    const parts = splitTopLevel(raw, ' ').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 4) return null;
    const sides = splitSides(raw);
    if (!sides) return null;
    BORDER_SIDES.forEach((side, i) => put(side, sides[i], winner.important, winner.decl.index));
  }
  for (const d of rule.declarations) {
    const m = /^padding-(top|right|bottom|left)$/.exec(d.property);
    if (!m) continue;
    const important = /\s*!\s*important\s*$/i.test(d.value || '');
    put(m[1], valueOf(d), important, d.index);
  }
  const out = {};
  for (const side of BORDER_SIDES) {
    const hit = picked.get(side);
    if (!hit || hit.value === null) { out[side] = 0; continue; }   // 没声明 → 0
    if (isUnknownCss(hit.value)) return null;
    const px = pxOnly(hit.value);
    if (px === null) return null;                                 // 非 px → 看不清
    out[side] = px;
  }
  return out;
};

/**
 * 某个方向上的可点区域是否**能证明**小于 28px。
 * 返回 { size, effective } 表示可以证明太小；返回 null 表示放行。
 */
const touchAxis = (rule, axis) => {
  const prop = axis === 'w' ? 'width' : 'height';
  const minProp = axis === 'w' ? 'min-width' : 'min-height';
  const raw = declValue(rule, prop);
  if (raw === null) return null;                 // 没声明这个方向 → 未知
  const value = uniformPx(raw);
  if (value === null) return null;               // 不是单一 px 值 → 看不清
  if (value <= 0) return null;                   // 0 不代表可点区域小
  const minRaw = declValue(rule, minProp);
  if (minRaw !== null) {
    const minValue = uniformPx(minRaw);
    if (minValue === null) return null;          // min 看不清 → 放行
    if (minValue >= TOUCH_MIN) return null;      // 有足够下限 → 放行
  }
  const pad = paddingSidesPx(rule);
  if (pad === null) return null;                 // padding 看不清 → 放行
  const padded = axis === 'w' ? value + pad.left + pad.right : value + pad.top + pad.bottom;
  const boxSizing = (declValue(rule, 'box-sizing') || '').trim().toLowerCase();
  if (boxSizing === 'border-box') {
    return value < TOUCH_MIN ? { size: value, effective: value } : null;
  }
  if (boxSizing === 'content-box') {
    return padded < TOUCH_MIN ? { size: value, effective: padded } : null;
  }
  // 没写 box-sizing：两种假设下都太小才敢说太小
  if (padded < TOUCH_MIN && value < TOUCH_MIN) return { size: value, effective: value };
  return null;
};

/**
 * 同一作用域里是否有绝对定位的伪元素覆盖层。
 * 这正是"视觉 16px + 透明覆盖层撑到 44px"的推荐写法：
 * 覆盖层有多大算不出来，所以一律放行，不误报自家推荐方案。
 */
function hasAbsolutePseudoOverlay(rules, selector, scope) {
  for (const r of rules) {
    if (conditionKey(r) !== scope) continue;
    for (const s of selectors(r)) {
      const m = /^(.*?)::(?:after|before)$/i.exec(s.trim());
      if (!m) continue;
      if (m[1].trim() !== selector) continue;
      const position = declValue(r, 'position');
      if (position && /^(?:absolute|fixed)$/i.test(position.trim())) return true;
    }
  }
  return false;
}

function smallTouchTargets(rules) {
  const found = [];
  const bad = ambiguousSelectors(rules);
  for (const rule of rules) {
    if (ruleIsAmbiguous(bad, rule)) continue;
    // 只在鼠标精确指针下生效的目标不是触摸热区问题
    if ((rule.conditions || []).some((c) => /pointer\s*:\s*fine/i.test(typeof c === 'string' ? c : c.text))) continue;
    const w = touchAxis(rule, 'w');
    const h = touchAxis(rule, 'h');
    if (!w && !h) continue;
    const scope = conditionKey(rule);
    for (const selector of selectors(rule)) {
      if (isAmbiguous(bad, rule, selector)) continue;
      if (!interactiveSelector(selector)) continue;
      if (hasAbsolutePseudoOverlay(rules, selector, scope)) continue;   // 可能是撑大的覆盖层 → 放行
      found.push({ file: rule.file, index: rule.index, selector, w, h });
    }
  }
  return found;
}

export function scanPaths(targets, { cwd = process.cwd() } = {}) {
  if (!targets.length) throw new Error('请提供目标目录或文件。');
  const findings = [], unique = new Set(), files = new Map(), styles = new Map(), pages = [];
  const coverage = { files: [], styleBlocks: 0, skipped: [], unresolved: [], external: [] };
  const visited = new Set(), readFailures = [];
  const label = (file) => relative(cwd, file) || file;
  const add = (severity, code, file, index, message, fix) => {
    const content = files.get(file) ?? '';
    const line = content.slice(0, index).split(/\r\n|\r|\n/).length;
    const key = `${severity}|${code}|${file}|${line}|${message}`;
    if (unique.has(key)) return;
    unique.add(key);
    findings.push({ severity, code, file: label(file), line, message, fix });
  };

  function cssReference(url, file, index) {
    if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(url)) {
      coverage.external.push({ file: label(file), url });
      add('REVIEW', 'EXTERNAL_STYLE', file, index, '外部样式未读取。', '在实际页面中确认外部样式及其覆盖关系。');
      return null;
    }
    if (url.startsWith('/')) {
      coverage.unresolved.push({ file: label(file), url });
      add('REVIEW', 'UNRESOLVED_STYLE', file, index, '站点根路径样式无法从本地文件确定。', '传入实际 CSS 文件，或在项目服务和浏览器中验证。');
      return null;
    }
    let path = url.split(/[?#]/)[0];
    try { path = decodeURIComponent(path); } catch { /* Preserve invalid escapes for the read error. */ }
    const ref = resolve(dirname(file), path);
    if (extname(ref).toLowerCase() !== '.css') {
      coverage.skipped.push({ file: label(ref), reason: '引用不是普通 .css 文件' });
      add('REVIEW', 'UNSUPPORTED_STYLE', file, index, '引用的样式需要预处理或项目工具。', '检查构建后的样式和浏览器计算样式。');
      return null;
    }
    try { load(ref); }
    catch (error) {
      coverage.unresolved.push({ file: label(file), url });
      add('REVIEW', 'UNRESOLVED_STYLE', file, index, `无法读取本地样式：${url}`, error.message);
      return null;
    }
    return ref;
  }

  function addStyle(id, file, text, offset) {
    const parsed = parseCss(text, offset);
    const style = { id, file, ...parsed, imports: [] };
    styles.set(id, style);
    coverage.styleBlocks++;
    for (const stmt of parsed.statements) {
      const url = importedUrl(stmt.text);
      if (url) {
        const ref = cssReference(url, file, stmt.index);
        if (ref) style.imports.push(ref);
      }
    }
    return id;
  }

  function load(file) {
    file = resolve(file);
    if (files.has(file)) return;
    const content = readFileSync(file, 'utf8');
    files.set(file, content);
    coverage.files.push(label(file));
    if (extname(file).toLowerCase() === '.css') addStyle(file, file, content, 0);
    else {
      const parts = markupParts(content), page = { file, ids: [], candidates: [] };
      pages.push(page);
      parts.styles.forEach((block, i) => {
        const lang = (block.attrs.lang ?? 'css').toLowerCase();
        const type = (block.attrs.type ?? 'text/css').toLowerCase();
        if (block.attrs.src) {
          const id = cssReference(block.attrs.src, file, block.index);
          if (id) page.ids.push(id);
        }
        if (lang !== 'css' || type !== 'text/css') {
          coverage.skipped.push({ file: label(file), reason: `style lang=${lang} type=${type}` });
          add('REVIEW', 'UNSUPPORTED_STYLE', file, block.index, '跳过需要预处理或非 CSS 的 style 块。', '使用项目编译器检查最终 CSS。');
        } else page.ids.push(addStyle(`${file}#style-${i + 1}`, file, block.text, block.offset));
      });
      for (const tag of parts.tags) {
        if (tag.tag === 'link' && (tag.attrs.rel ?? '').toLowerCase().split(/\s+/).includes('stylesheet') && tag.attrs.href) {
          const id = cssReference(tag.attrs.href.replaceAll('&amp;', '&'), file, tag.index);
          if (id) page.ids.push(id);
        }
        const classes = (tag.attrs.class ?? '').split(/\s+/);
        if (classes.some((s) => NUMERIC.test(s)) || NUMERIC.test(tag.attrs.id ?? '')) {
          page.candidates.push({ file, index: tag.index, tag: tag.tag,
            tokens: [...classes.filter(Boolean).map((s) => `.${s}`), ...(tag.attrs.id ? [`#${tag.attrs.id}`] : [])] });
        }
      }
    }
  }

  function walk(target) {
    const absolute = resolve(cwd, target), real = realpathSync(absolute);
    if (visited.has(real)) return;
    visited.add(real);
    const stat = statSync(absolute);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(absolute, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const next = resolve(absolute, entry.name);
        if (entry.isDirectory() || entry.isSymbolicLink()) walk(next);
        else if (SUPPORTED.has(extname(next).toLowerCase())) load(next);
        else if (UNSUPPORTED.has(extname(next).toLowerCase())) coverage.skipped.push({ file: label(next), reason: '需要项目工具；不扫描字符串中的 CSS' });
      }
    } else if (SUPPORTED.has(extname(absolute).toLowerCase())) load(absolute);
    else coverage.skipped.push({ file: label(absolute), reason: '不支持的输入类型' });
  }
  for (const target of targets) {
    try { walk(target); } catch (error) { readFailures.push({ target, message: error.message }); }
  }

  for (const style of styles.values()) {
    for (const problem of style.problems) add('ERROR', 'CSS_STRUCTURE', style.file, problem.index, problem.message, '检查该位置附近的 CSS 语法，并用项目工具或浏览器确认。');
    for (const condition of style.conditions) {
      if (/^@media\b/i.test(condition.text)
        && /\(\s*(?:prefers-color-scheme\s*:\s*(?:reduce|no-preference)|prefers-reduced-motion\s*:\s*(?:dark|light))\s*\)/i.test(condition.text)) {
        add('ERROR', 'MEDIA_FEATURE_VALUE', style.file, condition.index, '媒体特性和值不匹配。', '动画偏好用 prefers-reduced-motion: reduce；明暗主题用 prefers-color-scheme: dark/light。');
      }
    }
    for (const rule of style.rules) for (const decl of rule.declarations) {
      if (decl.property === 'saturate') add('ERROR', 'INVALID_SATURATE', style.file, decl.index,
        'saturate 不是独立 CSS 属性。', '按用途写入 filter 或 backdrop-filter，例如 backdrop-filter: blur(20px) saturate(140%)。');
      const durations = transitionDurations(decl);
      if (durations?.some((ms) => ms > 400)) add('WARN', 'LONG_TRANSITION', style.file, decl.index,
        `transition 持续时间最长 ${Math.max(...durations)}ms，建议结合动作确认。`, '检查响应速度和移动距离；长转场可以保留，不必机械缩到固定时长。');
    }
  }

  function closure(ids) {
    const result = [], seen = new Set();
    function visit(id) {
      if (seen.has(id) || !styles.has(id)) return;
      seen.add(id);
      const style = styles.get(id);
      result.push(style);
      style.imports.forEach(visit);
    }
    ids.forEach(visit);
    return result;
  }
  const groups = pages.map((p) => ({ styles: closure(p.ids), candidates: p.candidates }));
  const used = new Set(groups.flatMap((g) => g.styles.map((s) => s.id)));
  for (const style of styles.values()) if (!used.has(style.id)) groups.push({ styles: closure([style.id]), candidates: [] });

  for (const group of groups) {
    const rules = group.styles.flatMap((s) => s.rules.filter((r) => !r.keyframes).map((r) => ({ ...r, file: s.file })));
    const reduced = rules.filter(isReduced);
    for (const rule of rules) {
      const dark = hasCondition(rule, /prefers-color-scheme\s*:\s*dark/i)
        || /(?:\.dark\b|\.theme-dark\b|\[data-theme\s*=\s*["']?dark\b)/i.test(rule.selector);
      if (dark) add('REVIEW', 'DARK_TYPOGRAPHY', rule.file, rule.index,
        '发现暗色样式；字重和可读性需按实际字体判断。', '检查实际载入字体、字重、颜色和对比度；不要求强制降字重，也不凭 --fw- token 判定通过。');

      if (!isReduced(rule) && !isNoPreference(rule)) for (const kind of ['animation', 'transition']) {
        if (hasMotion(rule, kind) && !reduced.some((r) => sameTarget(r, rule) && removesMotion(r, kind))) {
          add('REVIEW', 'REDUCED_MOTION', rule.file, rule.index,
            `${rule.selector} 的 ${kind} 未识别到同目标的减少动画覆盖。`, '在浏览器模拟 reduce；检查当前及外部 CSS/JS，关闭或减弱非必要动画。');
        }
      }

      const outlineReset = rule.declarations.find((d) =>
        (d.property === 'outline' && /^(?:none|0(?:px)?)(?:\s|$)/i.test(valueOf(d)))
        || (d.property === 'outline-width' && /^0(?:px)?$/i.test(valueOf(d)))
        || (d.property === 'outline-style' && /^(?:none|hidden)$/i.test(valueOf(d))));
      if (outlineReset && !focusReplacement(rule)) {
        const base = selectors(rule).map((s) => s.replace(/:focus(?:-visible|-within)?\b/g, ''));
        const replacement = rules.some((r) => /:focus(?:-visible)?\b/.test(r.selector) && focusReplacement(r)
          && selectors(r).some((s) => base.includes(s.replace(/:focus(?:-visible|-within)?\b/g, '')) || /^:focus(?:-visible)?$/.test(s)));
        if (!replacement) add('REVIEW', 'FOCUS_RESET', rule.file, outlineReset.index,
          '移除了 outline，未识别到同目标的描边或阴影焦点替代。', '用键盘检查可见焦点；其他有效焦点样式可保留，原生焦点未移除时无需为脚本额外添加样式。');
      }
    }

    for (const hit of radiusConcentric(rules)) {
      add('REVIEW', 'RADIUS_NOT_CONCENTRIC', hit.file, hit.index,
        `${hit.child} 的圆角 ${hit.R2}px 与 ${hit.parent} 的 ${hit.R}px 不满足同心（外圈 = 里圈 + 间距 ${hit.P}px${hit.B ? ' + 边框 ' + hit.B + 'px' : ''}）`,
        '圆角相同时内层贴角会出现一头宽一头窄的缝；按外圈 = 里圈 + 间距调整，或确认两者不在同一个圆角位置。');
    }
    for (const hit of nestedBorders(rules)) {
      add('REVIEW', 'NESTED_BORDER', hit.file, hit.index,
        `${hit.child} 在带边框的 ${hit.parent} 内部又画了一层边框`,
        '视觉上最多穿过一层容器边框；框里的控件通常不再画边，hover 时换底色即可。');
    }
    for (const hit of filenameTruncation(rules)) {
      add('REVIEW', 'FILENAME_TRUNCATION', hit.file, hit.index,
        `${hit.selector} 使用了省略号截断`,
        '确认省略号是否落在扩展名之前（文件类型要一眼可辨）；末尾截断会把后缀一起截掉。');
    }
    for (const hit of smallTouchTargets(rules)) {
      const sizes = [hit.w && `宽 ${hit.w.size}px`, hit.h && `高 ${hit.h.size}px`].filter(Boolean).join('、');
      add('REVIEW', 'SMALL_TOUCH_TARGET', hit.file, hit.index,
        `${hit.selector} 的可点区域（${sizes}）低于 ${TOUCH_MIN}px`,
        `视觉尺寸可以小，热区不能小：用 padding 或透明覆盖层把可点区域撑到至少 44px（拇指高频区 48px），或确认外层已有更大的点击容器。`);
    }

    const candidates = [...group.candidates];
    for (const rule of rules) {
      const tokens = selectors(rule).filter((s) => /^[.#][\w-]+$/.test(s) && NUMERIC.test(s.slice(1)));
      if (tokens.length) candidates.push({ file: rule.file, index: rule.index, tokens });
    }
    for (const candidate of candidates) if (!tabularApplies(rules, candidate)) {
      add('REVIEW', 'NUMERIC_ALIGNMENT', candidate.file, candidate.index,
        `${candidate.tokens.join(' ')} 可能包含变化的数字，未识别到简单适用的等宽数字声明。`, '检查页面所有样式和字体支持；必要时使用 tabular-nums，并为数字位数增长预留空间。');
    }
  }

  findings.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]
    || a.file.localeCompare(b.file) || a.line - b.line || a.code.localeCompare(b.code));
  const counts = Object.fromEntries(Object.keys(SEVERITY).map((s) => [s, findings.filter((f) => f.severity === s).length]));
  const incomplete = readFailures.length > 0 || coverage.unresolved.length > 0 || coverage.styleBlocks === 0;
  return { findings, counts, coverage, readFailures, exitCode: incomplete ? 2 : counts.ERROR ? 1 : 0,
    limitation: '静态提示不等于验收通过；未完整解析 CSS 级联、字体、预处理器或运行时样式。布局、对比度、焦点和动画效果仍需浏览器验证。' };
}

export function main(args = process.argv.slice(2)) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法: node ui-tells.mjs [--json] <目录或文件...>\n只读检查 CSS/HTML/Vue/Svelte 普通 style；不执行 JS、不联网。退出码 0=无 ERROR，1=有 ERROR，2=输入/读取/扫描覆盖不完整。');
    return 0;
  }
  let json = false, positional = false;
  const targets = [];
  for (const arg of args) {
    if (!positional && arg === '--') { positional = true; continue; }
    if (!positional && arg === '--json') { json = true; continue; }
    if (!positional && arg.startsWith('-')) {
      console.error(`未知选项：${arg}`);
      return 2;
    }
    targets.push(arg);
  }
  let result;
  try { result = scanPaths(targets); }
  catch (error) {
    if (json) console.log(JSON.stringify({ error: error.message, exitCode: 2 }));
    else console.error(error.message);
    return 2;
  }
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const f of result.findings) console.log(`${f.severity.padEnd(6)} ${f.file}:${f.line} [${f.code}] ${f.message} → ${f.fix}`);
    for (const failure of result.readFailures) console.error(`无法扫描 ${failure.target}: ${failure.message}`);
    const { counts, coverage } = result;
    if (result.exitCode === 2) console.log('扫描覆盖不完整：本次结果不构成"没有发现问题"的证据。');
    console.log(`\nui-tells: ${counts.ERROR} error, ${counts.WARN} warn, ${counts.REVIEW} review (${coverage.files.length} files, ${coverage.styleBlocks} style blocks, ${coverage.skipped.length} skipped)`);
    if (result.exitCode === 2) console.log('请检查输入路径、本地样式引用和预处理器覆盖情况。');
    console.log(result.limitation);
  }
  return result.exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
