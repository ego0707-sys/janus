"use strict";

// v2.2.1 仿冒专区：编号倒序、平台账号 ID 标签、详情标题按仿冒类型生成。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");
const template = fs.readFileSync(path.join(ROOT, "src/template.html"), "utf8");
const accounts = JSON.parse(fs.readFileSync(path.join(ROOT, "src/impersonation.json"), "utf8"));

function extractFn(name) {
  const start = template.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing function " + name);
  let i = template.indexOf("{", start);
  let depth = 0;
  for (; i < template.length; i++) {
    if (template[i] === "{") depth++;
    else if (template[i] === "}") {
      depth--;
      if (depth === 0) return template.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

const names = [
  "impIdNum",
  "impSortDesc",
  "impAccountIdLabel",
  "impEvidenceKind",
  "impEvidenceShotLabel",
  "impNick",
  "impJoinTargetRelation",
  "impDetailTitle",
];
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(names.map(extractFn).join("\n"), sandbox);

test("编号按数字倒序，IMP-100 排在 IMP-99 之前", () => {
  const rows = [{ id: "IMP-001" }, { id: "IMP-099" }, { id: "IMP-100" }, { id: "IMP-031" }, { id: "IMP-009" }];
  const sorted = sandbox.impSortDesc(rows).map((r) => r.id);
  assert.deepEqual(sorted, ["IMP-100", "IMP-099", "IMP-031", "IMP-009", "IMP-001"]);
  assert.deepEqual(rows.map((r) => r.id), ["IMP-001", "IMP-099", "IMP-100", "IMP-031", "IMP-009"]);
});

test("现有账号倒序后首条为最大编号、末条为 IMP-001", () => {
  const sorted = sandbox.impSortDesc(accounts).map((a) => a.id);
  const nums = sorted.map((id) => sandbox.impIdNum(id));
  for (let i = 1; i < nums.length; i++) assert.ok(nums[i - 1] > nums[i], sorted.join(","));
  assert.equal(sorted[sorted.length - 1], "IMP-001");
  assert.equal(sorted[0], accounts.map((a) => a.id).sort((a, b) => sandbox.impIdNum(b) - sandbox.impIdNum(a))[0]);
});

test("平台账号 ID 标签按平台映射", () => {
  assert.equal(sandbox.impAccountIdLabel("抖音"), "抖音号");
  assert.equal(sandbox.impAccountIdLabel("哔哩哔哩"), "B站 UID");
  assert.equal(sandbox.impAccountIdLabel("B站"), "B站 UID");
  assert.equal(sandbox.impAccountIdLabel("微博"), "微博 UID");
  assert.equal(sandbox.impAccountIdLabel("快手"), "快手号");
  assert.equal(sandbox.impAccountIdLabel("小红书"), "小红书号");
  assert.equal(sandbox.impAccountIdLabel("微信视频号"), "视频号 ID");
  assert.equal(sandbox.impAccountIdLabel("知乎"), "账号 ID");
});

test("三类仿冒详情标题语义正确，且不出现官方官方", () => {
  assert.equal(
    sandbox.impDetailTitle({ accountName: "彩", category: "ai_celebrity_kin", impersonatedTarget: "崔永元", impersonatedRelation: "亲属", purpose: "带货" }),
    "@彩｜AI 冒充崔永元亲属带货"
  );
  assert.equal(
    sandbox.impDetailTitle({ accountName: "追梦人", category: "ai_celebrity_kin", impersonatedTarget: "全红婵", impersonatedRelation: "本人画面", purpose: "吸粉引流" }),
    "@追梦人｜AI 冒用全红婵本人画面吸粉引流"
  );
  assert.equal(
    sandbox.impDetailTitle({ accountName: "师父倪海厦", category: "fake_celebrity_expert", impersonatedTarget: "倪海厦", impersonatedRelation: "本人", purpose: "吸粉引流" }),
    "@师父倪海厦｜高仿倪海厦本人吸粉引流"
  );
  assert.equal(
    sandbox.impDetailTitle({ accountName: "惠民补贴", category: "fake_official_media", impersonatedTarget: "残联/惠民补贴官方", impersonatedRelation: "官方机构", purpose: "欺诈引流" }),
    "@惠民补贴｜仿冒残联/惠民补贴官方机构欺诈引流"
  );
  assert.equal(sandbox.impJoinTargetRelation("某机关", "机关单位"), "某机关单位");
});

test("全部在库账号详情标题无错标、无重词", () => {
  for (const a of accounts) {
    const title = sandbox.impDetailTitle(a);
    assert.equal(title.includes("官方官方"), false, a.id + " " + title);
    assert.equal(title.includes("机构机构"), false, a.id + " " + title);
    if (a.category === "fake_celebrity_expert") {
      assert.match(title, /高仿/, a.id + " " + title);
      assert.equal(title.includes("AI 冒充"), false, a.id + " " + title);
    } else if (a.category === "fake_official_media") {
      assert.match(title, /仿冒/, a.id + " " + title);
      assert.equal(title.includes("AI 冒充"), false, a.id + " " + title);
    } else {
      assert.equal(a.category, "ai_celebrity_kin", a.id);
      assert.ok(title.includes("AI 冒充") || title.includes("AI 冒用"), a.id + " " + title);
    }
  }
});

test("列表与导出不再写死抖音号，底部不再显示按编号倒序", () => {
  assert.equal(template.includes("搜账号昵称、抖音号"), false);
  assert.match(template, /placeholder="搜索账号名、账号 ID、被仿冒对象、编号…"/);
  assert.equal(template.includes("按编号倒序"), false);
  assert.match(template, /IMP_PAGE_SIZE = 10/);
  assert.equal(template.includes("按编号排列"), false);
  assert.match(template, /"平台账号 ID"/);
  assert.equal(template.includes("条视频证据"), false);
});

test("账号昵称直链主页，复制图标紧贴账号 ID", () => {
  assert.match(template, /function impNickHomeHtml/);
  assert.match(template, /class="acct-home"/);
  assert.match(template, /target="_blank" rel="noopener noreferrer"/);
  assert.match(template, /class="imp-copy v-copy-btn"/);
  assert.match(template, /data-imp-copy=/);
  assert.equal(template.includes('<a class="home-link"'), false);
  assert.equal(template.includes("<span>主页</span>"), false);
  assert.match(template, /IMP_PAGE_SIZE = 10/);
  assert.equal(template.includes("按编号倒序"), false);
  assert.match(template, /\.imp-page \.col-acct \.acct-meta \{ gap: 6px; \}/);
});
