"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Exercise the exact renderer and esc implementation shipped in the template.
const html = fs.readFileSync(path.join(__dirname, "../template.html"), "utf8");
function section(start, end) {
  const from = html.indexOf(start), to = html.indexOf(end, from);
  assert.ok(from >= 0 && to > from, "Missing template section " + start);
  return html.slice(from, to);
}
const render = vm.runInNewContext(section("    const esc = ", "    const currentId =") +
  section("// BEGIN expand markdown", "// END expand markdown") + "\nrenderExpandMarkdown", { URL });

test("Chinese paragraphs, soft breaks, heading hierarchy and emphasis", () => {
  assert.equal(render(""), "");
  assert.equal(render("# 调查结果\r\n**已核实**两条，*另有*一条。\r\n继续查证。\r\n\r\n## 关联\n__同款__，~~重复~~\n### 说明\n***同一事件***"),
    "<h2>调查结果</h2><p><strong>已核实</strong>两条，<em>另有</em>一条。<br>继续查证。</p>" +
    "<h3>关联</h3><p><strong>同款</strong>，<del>重复</del></p><h4>说明</h4><p><strong><em>同一事件</em></strong></p>");
  assert.equal(render("**主句包含 *内联* 样式**，RAD_075_ID，**未闭合"),
    "<p><strong>主句包含 <em>内联</em> 样式</strong>，RAD_075_ID，**未闭合</p>");
});

test("quotes, numbered lists, bullets and horizontal rules keep adjacent blocks separate", () => {
  assert.equal(render("> 原话\n> 另一行\n- 同款\n* 变体\n3. 独立事件\n4、另一事件\n---\n结论"),
    '<blockquote>原话<br>另一行</blockquote><ul><li>同款</li><li>变体</li></ul>' +
    '<ol start="3"><li>独立事件</li><li>另一事件</li></ol><hr><p>结论</p>');
});

test("tables allow Chinese text, inline code and escaped pipes, with malformed rows retained", () => {
  assert.equal(render("| 线索 | 状态 |\n| :--- | ---: |\n| DOM-7 | **已核实** |\n| `a|b` | 甲\\|乙 |\n结论"),
    '<div class="ex-md-table"><table><thead><tr><th scope="col">线索</th><th scope="col">状态</th></tr></thead>' +
    '<tbody><tr><td>DOM-7</td><td><strong>已核实</strong></td></tr><tr><td><code>a|b</code></td><td>甲|乙</td></tr></tbody></table></div><p>结论</p>');
  assert.equal(render("普通|文本\n另一个|段落"), "<p>普通|文本<br>另一个|段落</p>");
});

test("inline and fenced code are escaped literally, including incomplete fences", () => {
  const url = "https://example.org/post";
  assert.equal(render("`<x> **说明**`\n```html\n  <script>\n" + url + "\n```\n结束", [url]),
    "<p><code>&lt;x&gt; **说明**</code></p><pre><code>  &lt;script&gt;\n" + url + "</code></pre><p>结束</p>");
  assert.equal(render("~~~\n <img src=x>\n**未闭合"), "<pre><code> &lt;img src=x&gt;\n**未闭合</code></pre>");
});

test("escapes keep literal source titles and quotes free of Markdown processing", () => {
  const raw = "**原标题** _称谓_ ~~引文~~ `代码` [内容](其他) | #1 <img> \\x";
  const literal = s => s.replace(/[\\`*_~[\]()|#!<>]/g, ch => "\\" + ch);
  assert.equal(render("> " + literal(raw)), "<blockquote>" + raw.replace("<img>", "&lt;img&gt;") + "</blockquote>");
  const url = "https://example.org/original";
  const linked = render("[" + literal("[线索] **名称**") + "](" + url + ")", [url]);
  assert.match(linked, />\[线索\] \*\*名称\*\*<\/a>/);
  assert.equal(render("\\# 原始标题\n\\- 原始条目\n\\> 原始引用"), "<p># 原始标题<br>- 原始条目<br>&gt; 原始引用</p>");
});

test("only exact verified HTTP(S) sources are clickable with isolated new windows", () => {
  const verified = "https://example.org/post?a=1&b=2", http = "http://example.org/2";
  const out = render("[看原文](" + verified + ")，" + http + "。\n[模型给的页面](https://other.example/6)\n" + verified + "0", [verified, http]);
  assert.equal((out.match(/<a /g) || []).length, 2);
  assert.match(out, /href="https:\/\/example\.org\/post\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">看原文<\/a>/);
  assert.ok(out.includes('href="' + http + '"'));
  assert.ok(out.includes("模型给的页面（https://other.example/6）"));
  assert.doesNotMatch(render("[链接](" + verified + ")\n" + verified), /<a /);
});

test("unsafe protocols, embedded HTML, malicious labels and remote images stay inert", () => {
  const url = "https://valid.example/page";
  const unsafe = ["javascript:alert(1)", "data:text/html,hi", "//example.org", "https://user:pass@example.org/", 'https://example.org/"onclick="bad'];
  const text = unsafe.map(s => "[测试](" + s + ")").join("\n") +
    '\n<img src=x onerror=alert()>\n![远程图片](' + url + ')\n## <svg/onload=bad>\n|甲|乙|\n|-|-|\n|<script>|&lt;|';
  const out = render(text, [...unsafe, url]);
  assert.doesNotMatch(out, /<(?:a\b|img\b|script\b|svg\b|iframe\b)/i);
  assert.match(out, /&lt;img src=x onerror=alert\(\)&gt;/);
  assert.match(out, /&lt;script&gt;.*&amp;lt;/);
  assert.match(render('[<img src=x>](https://valid.example/page)', [url]), />&lt;img src=x&gt;<\/a>/);
});

test("large or markup-dense input falls back to readable escaped text", () => {
  for (const text of ["*a* ".repeat(9000), "文字\n".repeat(1600), "说明".repeat(40000)]) {
    const out = render(text + "<script>");
    assert.ok(out.startsWith('<pre class="ex-md-plain">'));
    assert.ok(out.endsWith("&lt;script&gt;</pre>"));
    assert.doesNotMatch(out, /<em>|<script>/);
  }
  const bad = "[".repeat(38000) + "(".repeat(26000);
  assert.equal(render(bad), "<p>" + bad + "</p>");
});
