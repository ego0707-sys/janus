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

test("阿兰按原文追问挑选依据、转向和停止条件，保留两次追问上限", () => {
  for (const [title,body,first,second] of [
    ["随机看评论区","评论里有新说法。",/随机点开/,/什么时候会停/],
    ["一眼看封面","搜原话看搜索结果页。",/主图/,/不再换词/],
    ["境外转帖","后来也看了评论。",/换个平台/,/同源转发/],
    ["从截图入手","没有文案。",/画面/,/容易看错/],
    ["其他经验","我不看评论区，先搜公开原话。",/完整的原句/,/共用的说法/]
  ]) {
    const turn={role:"alan",body:firstQuestion(title,body,[])};
    assert.match(turn.body,first);
    assert.match(firstQuestion(title,body,[turn]),second);
    assert.equal(firstQuestion(title,body,[turn,turn]),"");
  }
});

test("把经验和成员的补充归入不同段落，不把阿兰问题、账号或凭证写进方法", () => {
  const skill=buildSkill({title:"评论区抽查同款",postId:"p01",body:"我随机打开了几个相关作品。账号：示例账号。手机 13800000000。",
    messages:[
      {role:"alan",body:"不能直接写进经验的问题"},
      {role:"user",body:"优先看热门评论和最新回复。看到新配图才会转去看原页。"},
      {role:"user",body:"连续几个作品都重复就停。最后要核对图片所属的原帖。token=secret。https://invalid.example/path"}
    ]});
  const m=skill.markdown;
  assert.match(m,/## 步骤\s+1\. 我随机打开了几个相关作品/);
  assert.match(m,/## 观察与转向\s+1\. 优先看热门评论和最新回复\s+2\. 看到新配图才会转去看原页/);
  assert.match(m,/## 何时停止\s+1\. 连续几个作品都重复就停/);
  assert.match(m,/## 如何核实\s+1\. 最后要核对图片所属的原帖/);
  assert.doesNotMatch(JSON.stringify(skill),/不能直接|示例账号|138000|token|secret|invalid\.example/);
  assert.equal(skill.slug,"skill-p01");
});

test("偶然发现也可整理为方法，缺失的过程不以套用的检索步骤补齐", () => {
  const skill=buildSkill({title:"偶然看到一张配图",body:"记不清了。",messages:[]});
  assert.match(skill.markdown,/## 何时停止\s+分享者暂未说明/);
  assert.doesNotMatch(skill.markdown,/改用其中更短|先记下当时|换一组关键词/);
  assert.equal(skill.status,undefined);
});
