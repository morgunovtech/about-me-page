#!/usr/bin/env node
/**
 * ds-lint.mjs — the rules of the morgunov.tech design system that a stylesheet can be checked
 * for, in one place. A file of the layer (https://s.morgunov.tech/kit/v1/ds-lint.mjs): a service
 * lists it in its ds.json, kit/v1/ds-sync.mjs keeps the copy, and the service's CI runs it over
 * the service's own CSS. The rules in words: ds/v1/USAGE.md, «Composition rules» 7 and 8 and
 * «Type, space and button states».
 *
 *   no box-shadow, no gradient                    a surface is flat
 *   border-radius is 0                            but for the selectors of `round`
 *   font-weight is 400, 500 or 600                IBM Plex ships these; a 700 is smeared by the browser
 *   no italics                                    italics are an author's <em>, not a style of the page
 *   font-size is a step of the scale              SIZES, plus `sizes`; a size of `only` belongs to one selector
 *   no `font` shorthand                           it would carry a size past the scale (`inherit` is fine)
 *   caps are never mono                           one caption style: sans caps
 *   no emoji                                      in the files of `text`
 *
 * The manifest's `lint` block says what to read:
 *
 *   "lint": {
 *     "css":   ["src/styles.css"],            the service's own stylesheets
 *     "text":  ["index.html", "src/i18n"],    files and folders checked for emoji (optional)
 *     "sizes": ["28px"],                      steps the service adds to the scale (optional)
 *     "only":  { "11px": ".plate" },          a size one selector alone may use (optional)
 *     "round": [".dot"]                       the selectors allowed a border-radius (optional)
 *   }
 *
 *   node scripts/ds-lint.mjs   exit 1 and one line per finding. The manifest is ./ds.json of the
 *                              folder the command runs in — the repo root; the command takes no
 *                              path, and reads no file outside that folder.
 *
 * Node >= 22, ESM, no deps. The pure functions are exported for about-me-page
 * tests/ds-lint.test.mjs and for the origin's own composition tests.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The type scale of USAGE.md: caption (the tokens), data, secondary line, text, item title, section title, page title. */
export const SIZES = [
  'var(--v4-label-size)',
  'var(--v4-label-xs-size)',
  'inherit',
  '13px',
  '14px',
  '16px',
  '18px',
  '20px',
  '24px',
  'clamp(40px, 6.2vw, 56px)',
  'clamp(32px, 10.6vw, 40px)',
];
export const WEIGHTS = ['400', '500', '600', 'var(--v4-label-weight)', 'inherit'];
/** Pictographs, dingbats and the arrows-and-stars block: what a system draws as a colour emoji. */
export const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;

const GROUPING = /^@(media|supports|container|layer)\b/;

/**
 * A text cut at every `sep` that stands outside parentheses and quoted strings: the commas of a
 * selector list (`:is(:focus-within, :hover)` stays whole), the semicolons of a block or of the
 * statements before one (`url(data:image/png;base64,…)` stays whole).
 * @param {string} text
 * @param {string} sep one character
 * @returns {string[]}
 */
export function splitTop(text, sep) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) cur += text[i++];
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += text[i];
  }
  parts.push(cur);
  return parts;
}

/** A prelude without the statement at-rules it starts with (`@layer reset, page;`, `@import url("a.css");`). */
const withoutStatements = (prelude) => {
  const parts = splitTop(prelude, ';');
  let n = 0;
  while (n < parts.length - 1 && /^\s*@/.test(parts[n])) n++;
  return parts.slice(n).join(';');
};

/**
 * A stylesheet as a flat list of rules: comments dropped, a rule inside @media (@supports,
 * @container, @layer) keeps the query as its `media`, @keyframes and @font-face are skipped.
 * A selector list is split at its top-level commas and a block at its top-level semicolons
 * (splitTop). Enough for the layer and the pages built on it; not a CSS parser.
 * @param {string} css
 * @returns {Array<{ media: string, selectors: string[], decls: Record<string, string> }>}
 */
export function parseCss(css) {
  const out = [];
  const split = (list) => splitTop(list, ',').map((part) => part.trim());
  const walk = (text, media) => {
    let i = 0;
    for (let open = text.indexOf('{', i); open >= 0; open = text.indexOf('{', i)) {
      let depth = 1;
      let j = open + 1;
      for (; depth > 0 && j < text.length; j++) depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0;
      // A statement at-rule before the block (`@layer reset, page;`, `@import url("a.css");`) is
      // not a part of its prelude: left in, `@layer a; .x` would be walked as a grouping block.
      const prelude = withoutStatements(text.slice(i, open)).trim().replace(/\s+/g, ' ');
      const body = text.slice(open + 1, j - 1);
      if (GROUPING.test(prelude)) walk(body, media ? `${media} ${prelude}` : prelude);
      else if (!prelude.startsWith('@')) {
        const decls = {};
        for (const d of splitTop(body, ';')) {
          const k = d.indexOf(':');
          if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim().replace(/\s+/g, ' ');
        }
        out.push({ media, selectors: split(prelude), decls });
      }
      i = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), '');
  return out;
}

/** A value without its priority: `600 !important` is the weight 600. */
const bare = (value) => (value === undefined ? undefined : value.replace(/\s*!\s*important$/i, ''));
const isMono = (decls) => /var\(--v4-mono\)|\bmonospace\b/.test(decls['font-family'] || '');
const isCaps = (decls) => bare(decls['text-transform']) === 'uppercase';
const isRound = (value) => value !== undefined && !/^0(px|%)?$/.test(bare(value));

/**
 * The findings of one stylesheet, one line each; none when it keeps the rules. A value is
 * compared without its `!important` and reported as written.
 * @param {string} css
 * @param {string} file the name the lines start with
 * @param {{ sizes?: string[], only?: Record<string, string>, round?: string[] }} [options]
 * @returns {string[]}
 */
export function lintCss(css, file, options = {}) {
  const scale = new Set([...SIZES, ...(options.sizes ?? [])]);
  const only = options.only ?? {};
  const round = new Set(options.round ?? []);
  const rules = parseCss(css);
  const out = [];
  // Every font-family a selector is given: the place of the rule in the file, whether the
  // declaration is !important and the query it stands under — what decides which family of two
  // rules is drawn — and what it names: a mono, a family of its own, or one this file cannot
  // know (`inherit` takes the parent's, and the parent may be mono).
  const important = (value) => /!\s*important$/i.test(value || '');
  const families = new Map();
  rules.forEach((r, at) => {
    if (!('font-family' in r.decls)) return;
    const value = r.decls['font-family'];
    const kind = isMono(r.decls) ? 'mono' : /^(inherit|unset|revert|revert-layer)$/i.test(bare(value)) ? 'unknown' : 'own';
    const entry = { at, media: r.media, important: important(value), kind };
    for (const s of r.selectors) families.set(s, [...(families.get(s) || []), entry]);
  });
  rules.forEach((r, at) => {
    const d = r.decls;
    const where = `${file}: ${r.selectors.join(', ')}${r.media ? ` (${r.media})` : ''}`;
    for (const [prop, value] of Object.entries(d)) {
      if (prop === 'box-shadow' && bare(value) !== 'none') out.push(`${where} { box-shadow: ${value} } — a surface is flat`);
      if (/gradient\(/.test(value)) out.push(`${where} { ${prop}: ${value} } — no gradients`);
    }
    for (const prop of Object.keys(d).filter((p) => /^border(-[a-z]+)*-radius$/.test(p))) {
      if (!isRound(d[prop])) continue;
      for (const selector of r.selectors) {
        if (!round.has(selector)) out.push(`${file}: ${selector} { ${prop}: ${d[prop]} } — the only round shapes are the ones «round» names`);
      }
    }
    if ('font-weight' in d && !WEIGHTS.includes(bare(d['font-weight']))) {
      out.push(`${where} { font-weight: ${d['font-weight']} } — 600 a title, 500 something to press, 400 text`);
    }
    if (/italic|oblique/.test(d['font-style'] || '')) out.push(`${where} { font-style: ${d['font-style']} } — no italics in a page's own style`);
    if ('font' in d && bare(d.font) !== 'inherit') out.push(`${where} { font: ${d.font} } — a shorthand would carry a size past the scale`);
    const size = bare(d['font-size']);
    if (size !== undefined) {
      if (size in only) {
        if (r.selectors.length !== 1 || r.selectors[0] !== only[size]) out.push(`${where} { font-size: ${d['font-size']} } — that size is ${only[size]}'s alone`);
      } else if (!scale.has(size)) out.push(`${where} { font-size: ${d['font-size']} } is not a step of the scale`);
    }
    if (isCaps(d)) {
      if (isMono(d)) out.push(`${where} — caps are never mono`);
      else {
        // The caps of a selector are drawn in the family that wins its cascade. A mono of the
        // same selector is a finding unless a family of the selector's own beats it: an
        // !important one over a plain one, else the one later in the file — and only a family
        // that holds wherever the mono does (no query, the mono's query, or the query of the
        // caps rule itself). `inherit` beats nothing: what it draws is the parent's to say — and
        // a family of the selector's own that an `inherit` in turn beats no longer answers for
        // the caps, so it suppresses nothing either.
        // Cascade layers are not read (parseCss keeps a rule's @media, not its @layer): a page's
        // own stylesheet in the family has none, and the layer's files are not linted.
        const beats = (f, mono) => (f.important !== mono.important ? f.important : f.at > mono.at);
        for (const s of r.selectors) {
          const all = families.get(s) || [];
          const holds = (f, mono) => f.kind === 'own' && (f.media === '' || f.media === mono.media || f.media === r.media);
          const stands = (f) => !all.some((u) => u.kind === 'unknown' && beats(u, f));
          if (all.some((mono) => mono.kind === 'mono' && !all.some((f) => holds(f, mono) && beats(f, mono) && stands(f)))) {
            out.push(`${file}: ${s} is mono in one rule and caps in another`);
          }
        }
      }
    }
  });
  return out;
}

/**
 * @param {string} text
 * @param {string} file
 * @returns {string[]}
 */
export function lintText(text, file) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const hit = EMOJI.exec(line);
    if (hit) out.push(`${file}:${i + 1}: «${hit[0]}» — no emoji`);
  });
  return out;
}

/**
 * Everything the manifest's `lint` block asks for. `read` answers a repo-relative path with
 * text, or null; `list` answers a folder with the repo-relative paths of its files, or null
 * when the path is not a folder.
 * @param {{ lint?: { css?: string[], text?: string[], sizes?: string[], only?: Record<string, string>, round?: string[] } }} manifest
 * @param {(relPath: string) => string | null} read
 * @param {(relPath: string) => string[] | null} [list]
 * @returns {string[]}
 */
export function findings(manifest, read, list = () => null) {
  const lint = manifest.lint;
  if (!lint || !Array.isArray(lint.css) || !lint.css.length) return ['the manifest has no «lint.css»: name the stylesheets to check'];
  const out = [];
  for (const file of lint.css) {
    const css = read(file);
    if (css === null) out.push(`${file}: missing`);
    else out.push(...lintCss(css, file, lint));
  }
  for (const entry of lint.text ?? []) {
    const files = list(entry) ?? [entry];
    for (const file of files) {
      const text = read(file);
      if (text === null) out.push(`${file}: missing`);
      else out.push(...lintText(text, file));
    }
  }
  return out;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function main() {
  const root = process.cwd();
  // A path of the manifest that leaves the repo is a file, or a folder, that is not there.
  const inside = (rel) => {
    const file = path.resolve(root, rel);
    return file.startsWith(root + path.sep) && existsSync(file) ? file : null;
  };
  const read = (rel) => {
    const file = inside(rel);
    return file && statSync(file).isFile() ? readFileSync(file, 'utf8') : null;
  };
  const TEXT = /\.(html?|css|m?js|jsx?|tsx?|json|md|svg|txt)$/;
  const list = (rel) => {
    const dir = inside(rel);
    if (!dir || !statSync(dir).isDirectory()) return null;
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && TEXT.test(e.name))
      .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort();
  };
  const problems = findings(JSON.parse(readFileSync(path.join(root, 'ds.json'), 'utf8')), read, list);
  for (const line of problems) console.error(line);
  if (problems.length) {
    console.error(`ds-lint: ${problems.length} finding(s)`);
    return 1;
  }
  console.log('ds-lint: the stylesheets keep the rules of the design system');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
