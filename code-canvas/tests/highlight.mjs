// 主画布模板里的语法高亮器：从 template/canvas.html 取出那几段，在 node 里单独测。
//   node tests/highlight.mjs
// 每个用例都核两件事：高亮后去掉标签的文字和原文一字不差；指定的片段染成了指定的类。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const s = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'template', 'canvas.html'), 'utf8');
const cut = (a, b) => s.slice(s.indexOf(a), s.indexOf(b));
const code = "function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }\n"
  + cut('const KW = {', 'function esc(s)')
  + cut('/* 语法高亮：逐行分词', '/* ================= build DOM ================= */')
  + '\nreturn { highlight, fenceLang };';
const { highlight, fenceLang } = new Function(code)();

const plain = h => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
let bad = 0, pass = 0;
function run(name, lang, lines, expect) {
  const st = {};
  const out = lines.map(t => highlight(t, lang, st));
  out.forEach((h, n) => {
    if (plain(h) !== lines[n]) { bad++; console.log('TEXT CHANGED', name, n, JSON.stringify(lines[n]), JSON.stringify(plain(h))); }
  });
  for (const [n, want] of expect) if (!out[n].includes(want)) { bad++; console.log('FAIL', name, 'line', n, '\n   got ', out[n], '\n   want', want); }
  pass++;
}
const K = t => `<span class="kw">${t}</span>`, S = t => `<span class="str">${t}</span>`, C = t => `<span class="cmt">${t}</span>`,
  N = t => `<span class="num">${t}</span>`, F = t => `<span class="fn">${t}</span>`;

run('py floor div', 'py', ['x = a // b  # half', 'y = n // 2'],
  [[0, 'x = a // b  ' + C('# half')], [1, 'y = n // ' + N('2')]]);
run('py docstring', 'py', ['def f(a):', '    """Return if x', '    for while"""', '    return a'],
  [[0, K('def') + ' ' + F('f') + '(a):'], [1, '    ' + S('"""Return if x')], [2, S('    for while"""')], [3, '    ' + K('return') + ' a']]);
run('py one-line triple, prefixes', 'py', ['s = """a""" + f"x{y}" + r\'z\'', "t = '''", 'if', "''' if x else None"],
  [[0, S('"""a"""') + ' + ' + S('f"x{y}"') + ' + ' + S("r'z'")], [1, 't = ' + S("'''")], [2, S('if')], [3, S("'''") + ' ' + K('if') + ' x ' + K('else') + ' ' + K('None')]]);
run('py hash inside string, escaping', 'py', ['u = "a # b" < 3 & c'],
  [[0, S('"a # b"') + ' &lt; ' + N('3') + ' &amp; c']]);
run('cpp', 'cpp', ['/* block', '   if (x) */ int a = 5; // tail', "char c = 'x'; Status s = Foo(a);", '#include <map>'],
  [[0, C('/* block')], [1, C('   if (x) */') + ' ' + K('int') + ' a = ' + N('5') + '; ' + C('// tail')],
   [2, K('char') + ' c = ' + S("'x'") + '; Status s = ' + F('Foo') + '(a);'], [3, '#include &lt;map&gt;']]);
run('js', 'js', ["const s = 'hello // not' + `t ${x}`; // c", 'export function go(a) { return a / 2 }'],
  [[0, K('const') + ' s = ' + S("'hello // not'") + ' + ' + S('`t ${x}`') + '; ' + C('// c')],
   [1, K('export') + ' ' + K('function') + ' ' + F('go') + '(a) { ' + K('return') + ' a / ' + N('2') + ' }']]);
run('term sentinels pass through', 'py', ['x = \x01foo\x02(1)'], [[0, '\x01foo\x02(']]);
run('missing lang falls back to py', undefined, ['def g(): pass'], [[0, K('def')]]);

const fl = ['python', 'ts', 'bash', 'cpp', '', 'text'].map(fenceLang).join(',');
if (fl !== 'py,js,sh,c,,') { bad++; console.log('FAIL fenceLang', fl); } else pass++;
console.log(bad ? `${bad} FAIL` : `${pass} PASS`);
process.exit(bad ? 1 : 0);
