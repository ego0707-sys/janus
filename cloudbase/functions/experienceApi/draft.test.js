"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSkill, firstQuestion, slugify } = require("./draft");

test("buildSkill writes YAML head and required sections", () => {
  const skill = buildSkill({
    title: "从一张重复出现的截图回查到原帖",
    body: "今天下午在一个公开帖里看到配图是境内平台的作品页截图，封面有一段比较固定的话。我先把图里能看清的原句记下来，再用这句话去搜，后来对上了同一条内容在不同账号下的几处转写。",
    authorName: "林可",
    postId: "abc123",
    messages: [{ role: "user", body: "先搜了完整原句，结果很少；后来改搜其中一句更短的话，才对上。" }],
  });
  assert.match(skill.markdown, /^---\nname: /);
  assert.match(skill.markdown, /description: /);
  assert.match(skill.markdown, /## 何时使用/);
  assert.match(skill.markdown, /## 步骤/);
  assert.match(skill.markdown, /## 不要做/);
  assert.match(skill.markdown, /开盒、挂人/);
  assert.match(skill.markdown, /整理自林可提交的经验/);
  assert.equal(skill.name, "从一张重复出现的截图回查到原帖");
  assert.equal(skill.slug, "skill-abc123");
});

test("firstQuestion starts with a clarifying ask and then a follow-up", () => {
  assert.match(firstQuestion("t", "b", []), /完整的原句/);
  assert.match(firstQuestion("t", "b", [{ role: "alan", body: "q1" }]), /共用的说法/);
  assert.equal(firstQuestion("t", "b", [{ role: "alan" }, { role: "alan" }]), "");
});

test("slugify keeps ascii titles and falls back to id", () => {
  assert.equal(slugify("Trace Screenshot To Original", "x"), "trace-screenshot-to-original");
  assert.equal(slugify("中文标题", "post_1"), "skill-post_1");
});
