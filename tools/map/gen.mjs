#!/usr/bin/env node
// Карта кода: кто что делает, кто кого использует, какие тесты и адреса сервера задеты.
// Запуск из корня проекта: `node tools/map/gen.mjs` → переписывает docs/map/gen/*.md.
// `node tools/map/gen.mjs --check` → код выхода 1, если карта устарела (ничего не пишет).
// Описание файла берётся из его первой строки-комментария; если её нет — из tools/map/notes.json.
// Скрипт без зависимостей и не зависит от проекта: его можно копировать в другие приложения как есть.
// Копия для служебных проектов на Python (22.12.2026), отличия от kit/gen.mjs коридора:
//  - адреса из тестов (test_*.py) в таблицу адресов не идут;
//  - у адреса показана функция-обработчик и файл, где она написана (`add_post('/x', модуль.функция)`, Starlette `Route('/x', функция)`);
//  - инструменты MCP (`@mcp.tool()`) идут в ту же таблицу с методом MCP;
//  - `__config.extra` — какие ещё файлы описывать, кроме кода (регулярные выражения пути): программы `.sh`, `Dockerfile`, настройки запуска.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'docs/map/gen');
const CHECK = process.argv.includes('--check');
const notesFile = path.join(ROOT, 'tools/map/notes.json');
const NOTES = fs.existsSync(notesFile) ? JSON.parse(fs.readFileSync(notesFile, 'utf8')) : {};
// dirs — какие папки описывать; collapse — папки, которые показываются одним узлом (словари, данные);
// apiPrefix — с чего начинаются адреса сервера в коде приложения.
// Необязательное: pyRoots — от каких папок Python ищет модули (по умолчанию корень и папка самого файла);
// skip — пути, которые не описывать (регулярные выражения); check — команда полной проверки проекта;
// groups — свои узлы карты: [["имя", "регулярное выражение пути"], …], первый подошедший; остальное — по папкам, файлы корня — узел root.
const CFG = { dirs: ['src', 'server', 'tools', 'tests'], collapse: ['src/locales'], apiPrefix: '/api/', pyRoots: [''], skip: [], groups: [], extra: [], check: 'npm run check', ...(NOTES.__config ?? {}) };
// Размер — ступенями, а не числом строк: карта меняется только когда меняется устройство проекта, а не от каждой правки.
// Адрес приводится к одному виду, чтобы вызов в приложении совпадал с объявлением на сервере:
// `/api/deals/${id}/deposit` и '/api/deals/${ID}/deposit' → /api/deals/:x/deposit.
const norm = (a) => a.replace(/\$\{[^}]*\}?/g, ':x').replace(/\([^)]*\)/g, ':x').replace(/[?$].*$/, '').replace(/\\\//g, '/').replace(/\/+$/, '');
const API_RE = new RegExp('[\'"`](' + CFG.apiPrefix.replace(/[/.]/g, '\\$&') + '[^\'"`\\s?]*)', 'g');
// Вспомогательные папки: их адреса и вызовы в карту адресов не идут (там заглушки и примеры).
const AUX = /^(tools|tests|scripts)\//;
const size = (n) => (n < 150 ? 'малый' : n < 400 ? 'средний' : n < 1000 ? 'большой — читать частями' : 'очень большой — только grep');
const CODE = /\.(ts|tsx|mjs|cjs|js|jsx|py|swift|astro)$/;
const EXTRA = CFG.extra.map((x) => new RegExp(x));
const isCode = (rel) => CODE.test(rel) || EXTRA.some((x) => x.test(rel));
const SKIP_OWN = CFG.skip.map((x) => new RegExp(x));
const GROUPS = CFG.groups.map(([name, re]) => [name, new RegExp(re)]);
// Тесты: папка tests/ в корне, а также test_*.py и *.test.* где угодно.
const isTest = (f) => f.startsWith('tests/') || /(^|\/)test_[^/]+\.py$|\/tests\/.*\.test\.[a-z]+$/.test(f);
const SKIP = /(^|\/)(node_modules|dist[^/]*|\.git|\.expo|ios|android)(\/|$)/;

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(ROOT, p).split(path.sep).join('/');
    if (SKIP.test(rel) || SKIP_OWN.some((x) => x.test(rel))) continue;
    if (e.isDirectory()) walk(p, acc);
    else if (isCode(rel)) acc.push(rel);
  }
  return acc;
}

const all = CFG.dirs.flatMap((d) => walk(path.join(ROOT, d))).sort();
const collapsed = (f) => CFG.collapse.find((c) => f.startsWith(c + '/'));
const nodeOf = (f) => (collapsed(f) ? collapsed(f) + '/*' : f);
const fileSet = new Set(all);

function resolve(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = 'src/' + spec.slice(2);
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  const tries = [base, ...['.ts', '.tsx', '.mjs', '.js', '.ios.tsx', '.web.ts', '.web.tsx', '/index.ts', '/index.tsx', '/index.mjs'].map((x) => base + x)];
  if (/\.(js|mjs)$/.test(base)) tries.push(base.replace(/\.(js|mjs)$/, '.ts'), base.replace(/\.(js|mjs)$/, '.tsx'));
  return tries.find((t) => fileSet.has(t)) ?? null;
}

// Python: `import a.b`, `from a.b import c`, `from . import c` → файлы проекта.
function pyImports(f, src) {
  const dir = path.posix.dirname(f);
  const found = new Set();
  const look = (bases, mod) => {
    for (const b of bases) {
      const base = path.posix.normalize(path.posix.join(b || '.', ...mod.split('.').filter(Boolean)));
      const hit = [base + '.py', base + '/__init__.py'].find((t) => fileSet.has(t));
      if (hit) { if (hit !== f) found.add(hit); return hit; }
    }
    return null;
  };
  const roots = [...new Set([dir, ...CFG.pyRoots])];
  for (const m of src.matchAll(/^[ \t]*import[ \t]+([\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)/gm))
    for (const x of m[1].split(',')) look(roots, x.trim().split(/\s+/)[0]);
  for (const m of src.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)/gm)) {
    const bases = m[1] ? [path.posix.join(dir, ...Array(m[1].length - 1).fill('..'))] : roots;
    // `from пакет import модуль` — это сам модуль; иначе — имя внутри файла пакета.
    const names = m[3].replace(/[()]/g, '').replace(/#.*$/gm, '').split(',').map((x) => x.trim().split(/\s+/)[0]).filter((x) => /^\w+$/.test(x));
    if (names.filter((n) => look(bases, (m[2] ? m[2] + '.' : '') + n)).length < names.length || !names.length) if (m[2]) look(bases, m[2]);
  }
  return found;
}

function header(src, f) {
  if (NOTES[f]) return NOTES[f];
  if (f.endsWith('.py')) {
    const d = src.match(/^(?:\s*#[^\n]*\n|\s*\n)*[rRuU]?(?:"""|''')([\s\S]*?)(?:"""|''')/);
    const t = d?.[1].trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ');
    if (t) return t.length > 230 ? t.slice(0, 227) + '…' : t;
  }
  const lines = src.split('\n').slice(0, 40);
  const got = [];
  for (const raw of lines) {
    const l = raw.trim();
    const m = l.match(/^(?:\/\/+|\/\*\*?|\*(?!\/)|#(?!!))\s?(.*?)(?:\*\/)?$/);
    if (!m) {
      if (got.length) break;
      if (/^(const|let|function|export (?!\*)|type|interface|class|async|def )/.test(l)) break;
      continue;
    }
    const t = m[1].trim();
    if (!t || /^(eslint|@ts-|prettier|istanbul|-\*-)/.test(t)) { if (got.length) break; continue; }
    got.push(t);
    if (got.length === 3 || /[.!?]$/.test(t)) break;
  }
  const text = got.join(' ');
  return text.length > 230 ? text.slice(0, 227) + '…' : text;
}

const info = {};
for (const f of all) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const uses = new Set();
  for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
    const r = resolve(f, m[1]);
    if (r && r !== f) uses.add(nodeOf(r));
  }
  if (f.endsWith('.py')) for (const r of pyImports(f, src)) uses.add(nodeOf(r));
  const api = new Set();
  for (const m of src.matchAll(API_RE)) api.add(norm(m[1]));
  const routes = [];
  const seen = new Set();
  const add = (method, raw, handler) => { const pth = norm(raw); const k = method + ' ' + pth; if (pth && !seen.has(k)) { seen.add(k); routes.push({ method, path: pth, handler: handler ? handler.split('.').pop() : '' }); } };
  const srcLines = AUX.test(f) || isTest(f) ? [] : src.split('\n');
  for (let li = 0; li < srcLines.length; li++) {
    const line = srcLines[li];
    // Инструмент MCP: `@mcp.tool()` и ниже `def имя(`.
    if (/^\s*@\w+\.tool\(/.test(line)) { const d = srcLines.slice(li + 1, li + 4).join('\n').match(/def\s+(\w+)\s*\(/); if (d) add('MCP', d[1], d[1]); continue; }
    // Starlette: Route('/x', функция, methods=['GET']).
    const st = line.match(/\bRoute\(\s*['"](\/[^'"]*)['"]\s*,\s*([\w.]+)(?:.*methods=\[\s*['"]([A-Z]+))?/);
    if (st) { add(st[3] ?? 'GET', st[1], st[2]); continue; }
    const m = line.match(/\broute\(\s*'([A-Z]+)'\s*,\s*[`'"]([^`'"]+)/)
      ?? line.match(/\b(?:app|router|api|r)\.(get|post|put|patch|delete)\(\s*[`'"](\/[^`'"]*)/)
      ?? line.match(/\.add_(get|post|put|patch|delete)\(\s*[`'"](\/[^`'"]*)[`'"]\s*,\s*([\w.]+)/)
      ?? line.match(/\.add_(get|post|put|patch|delete)\(\s*[`'"](\/[^`'"]*)/)
      // Адреса ключами таблицы: 'POST /api/room': (req) => …
      ?? line.match(/^\s*'(GET|POST|PUT|PATCH|DELETE) (\/[^']*)'\s*:/);
    if (m) { add(m[1].toUpperCase(), m[2], m[3]); continue; }
    // Адреса, объявленные сравнением пути (страницы, файлы обновлений и т.п.).
    for (const x of line.matchAll(/\b(?:p|pathname|url\.path)\s*===?\s*['"](\/[^'"]*)['"]/g)) if (!routes.some((r) => r.path === norm(x[1]))) add('—', x[1]);
    for (const x of line.matchAll(/\bp\.startsWith\(['"](\/[^'"]+)['"]\)/g)) if (!x[1].startsWith(CFG.apiPrefix)) add('—', x[1] + '*');
    for (const x of line.matchAll(/\bp\.match\(\/\^((?:\\\/|[^/])+)/g)) add('—', x[1].replace(/\\\//g, '/').replace(/\(([a-z|_-]+)\)/gi, (_, w) => w.replace(/\|/g, ',')).replace(/\(\?:[^)]*\)|\([^)]*\)/g, ':x').replace(/[?$].*$/, ''));
  }
  // Функции верхнего уровня — чтобы у адреса показать файл, где написан обработчик.
  // defs — функции верхнего уровня, inner — любые (обработчик бывает вложен в функцию подключения).
  const py = f.endsWith('.py') && !isTest(f);
  const defs = py ? [...src.matchAll(/^(?:async[ \t]+)?def[ \t]+(\w+)[ \t]*\(/gm)].map((x) => x[1]) : [];
  const inner = new Set(py ? [...src.matchAll(/^[ \t]*(?:async[ \t]+)?def[ \t]+(\w+)[ \t]*\(/gm)].map((x) => x[1]) : []);
  info[f] = { lines: src.split('\n').length, desc: header(src, f), uses, api, routes, defs, inner };
}

// Свёрнутые папки (словари и т.п.) — один узел.
const nodes = {};
for (const f of all) {
  const n = nodeOf(f);
  if (n === f) { nodes[n] = { ...info[f], files: 1 }; continue; }
  nodes[n] ??= { lines: 0, desc: NOTES[n] ?? '', uses: new Set(), api: new Set(), routes: [], files: 0 };
  nodes[n].lines += info[f].lines; nodes[n].files += 1;
  for (const u of info[f].uses) if (u !== n) nodes[n].uses.add(u);
}
const usedBy = {}; const tests = {};
for (const [n, v] of Object.entries(nodes)) for (const u of v.uses) {
  if (isTest(n)) (tests[u] ??= new Set()).add(n);
  else (usedBy[u] ??= new Set()).add(n);
}
// Тесты сервера по HTTP не импортируют модули напрямую — привяжем их по упоминанию адресов.
const routeOwner = {};
for (const [n, v] of Object.entries(nodes)) for (const r of v.routes) routeOwner[r.path] = n;

function screenUrl(f) {
  if (!f.startsWith('src/app/')) return '';
  let u = f.slice('src/app'.length).replace(/\.(tsx|ts)$/, '').replace(/\/index$/, '/').replace(/\[([^\]]+)\]/g, ':$1');
  if (/\/(_layout|\+not-found)$/.test(u)) return '';
  return u || '/';
}
const short = (s) => [...s].sort().map((x) => x.replace(/^src\//, '')).join(', ');
// Длинный список (общий файл) сворачиваем в счёт по папкам: это сигнал «правка заденет почти всё».
function impact(s) {
  if (s.size <= 14) return short(s);
  const by = {};
  for (const x of s) { const k = x.replace(/^src\//, '').split('/')[0]; by[k] = (by[k] ?? 0) + 1; }
  return `${s.size} файлов — ${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ×${c}`).join(', ')}. ОБЩИЙ ФАЙЛ: править точечно, после — полный \`${CFG.check}\``;
}

function block(n) {
  const v = nodes[n];
  const out = [`### ${n} · ${v.files > 1 ? `${v.files} файлов` : size(v.lines)}`];
  out.push(v.desc || '_(нет описания: добавь первую строку-комментарий в файл или запись в tools/map/notes.json)_');
  const url = screenUrl(n); if (url) out.push(`- экран: \`${url}\``);
  if (v.uses.size) out.push(`- берёт из: ${short(v.uses)}`);
  if (usedBy[n]?.size) out.push(`- **задевает (кто использует):** ${impact(usedBy[n])}`);
  if (tests[n]?.size) out.push(`- тесты: ${short(tests[n])}`);
  if (v.api.size && !n.startsWith('server/')) out.push(`- адреса сервера: ${[...v.api].sort().join(' ')}`);
  return out.join('\n');
}

const groups = {};
for (const n of Object.keys(nodes).sort()) {
  const p = n.split('/');
  const own = GROUPS.find(([, re]) => re.test(n))?.[0];
  const g = own ? own : p.length === 1 ? 'root' : p[0] === 'src' ? `src-${p[1].replace(/\..*$/, '')}` : p[0];
  (groups[g] ??= []).push(n);
}
const STAMP = '<!-- Сгенерировано tools/map/gen.mjs. Руками не править: запусти `node tools/map/gen.mjs`. -->';
const files = {};
for (const [g, list] of Object.entries(groups)) {
    let body = `${STAMP}\n# ${g.replace('-', '/')} — узлов: ${list.length}\n\nНазад: [карта проекта](../../MAP.md). ${g === 'tests' ? `Какие тесты касаются файла: \`grep -n '<имя файла>' docs/map/gen/tests.md\`.` : `Найти один файл: \`grep -A6 '^### <путь>' docs/map/gen/${g}.md\`.`}\n\n`;
  body += g === 'tests'
    ? list.map((n) => `- \`${n}\` → ${short(nodes[n].uses) || 'сервер по HTTP / настройки сборки'}`).join('\n') + '\n'
    : list.map(block).join('\n\n') + '\n';
  files[`${g}.md`] = body;
}
// Адреса сервера: метод, путь, где объявлен, кто из клиента вызывает.
const callers = {};
for (const [n, v] of Object.entries(nodes)) if (!n.startsWith('server/') && !AUX.test(n)) for (const a of v.api) (callers[a] ??= new Set()).add(n);
// Где написан обработчик: сначала тот же файл, затем единственный файл проекта с такой функцией; иначе не гадаем.
const defOwner = {};
for (const f of all) for (const d of info[f].defs ?? []) (defOwner[d] ??= new Set()).add(f);
const codeOf = (n, h) => (info[n]?.inner?.has(h) ? n : defOwner[h]?.size === 1 ? [...defOwner[h]][0] : null);
const rows = [];
for (const [n, v] of Object.entries(nodes)) for (const r of v.routes) {
  const who = callers[r.path] ? [...callers[r.path]] : [];
  const own = r.handler ? codeOf(n, r.handler) : null;
  const code = r.handler ? `${own ? own + ' · ' : ''}\`${r.handler}\`` : '—';
  rows.push(`| ${r.method} | \`${r.path}\` | ${n} | ${code} | ${short(new Set(who)) || '—'} |`);
}
if (rows.length) files['routes.md'] = `${STAMP}\n# Адреса сервера — ${rows.length}\n\nНазад: [карта проекта](../../MAP.md). Адреса приведены к одному виду (:x — переменная часть). Метод «—» — адрес объявлен сравнением пути, а не через route(). Строки одной темы: \`grep -n '<слово>' docs/map/gen/routes.md\`. Код команды: файл и функция из столбца «где код» → \`grep -n 'def <функция>' <файл>\`. Метод MCP — инструмент коннектора, а не адрес.\n\n| метод | адрес | где подключён | где код (файл · функция) | кто вызывает из приложения |\n|---|---|---|---|---|\n${rows.join('\n')}\n`;
const noDesc = Object.keys(nodes).filter((n) => !nodes[n].desc && !isTest(n));
files['INDEX.md'] = `${STAMP}\n# Сгенерированная карта кода\n\n${Object.keys(files).sort().map((f) => `- [${f}](${f})`).join('\n')}\n\nУзлов: ${Object.keys(nodes).length}. Без описания (не тесты): ${noDesc.length}${noDesc.length ? ' — ' + noDesc.join(', ') : ''}.\n`;

let stale = false;
if (!CHECK) fs.mkdirSync(OUT, { recursive: true });
for (const [name, body] of Object.entries(files)) {
  const p = path.join(OUT, name);
  const old = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  if (old !== body) { stale = true; if (!CHECK) fs.writeFileSync(p, body); }
}
if (!CHECK && fs.existsSync(OUT)) for (const f of fs.readdirSync(OUT)) if (!files[f]) fs.unlinkSync(path.join(OUT, f));
console.log(CHECK ? (stale ? 'карта устарела: node tools/map/gen.mjs' : 'карта актуальна') : `карта: ${Object.keys(files).length} файлов в docs/map/gen, узлов ${Object.keys(nodes).length}, без описания ${noDesc.length}`);
process.exit(CHECK && stale ? 1 : 0);
