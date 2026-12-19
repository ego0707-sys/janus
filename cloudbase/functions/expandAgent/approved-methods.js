"use strict";

const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {classify, requestText, soundtrackSkills} = require("./planning");
const {selectMethods, soundtrackName} = require("./strategies");
const {musicDiscussion} = require("./work-routes");

// These are closed, versioned procedures. A package can enable known IDs only.
// No external prompts, examples, platform names or URLs enter the planner.
const templates = new Map([
  ["cross-source-v1",{
    intents:["explore","trace"], actions:["cross","source"],
    name:"跨平台回查同一事件的原帖",
    when:"已看到转载、截屏或转述，需要跨平台找到原作，或判断有没有独立发布的版本。",
    step:"区分公开转述所在的平台和原作实际发布平台。有公开依据时可用平台别称补查，回到对应站点核对原帖、发布时间和作品标识。同一原作的多个转述合并，另行核对独立发布的变体。",
    stop:"核对后只剩同一原作的转载时停止，无法回到原帖时标为待核实。"
  }],
  ["cross-visual-v1",{
    intents:["explore","trace"], actions:["cross","visuals"],
    name:"跨平台核对同场景配图与原帖",
    when:"本轮提供了图片，允许识图和跨平台回查，需要核对作品画面与原帖。",
    step:"从已取得的完整作品界面辨认所属平台，排除工具页、聊天截图和个人主页缩略图网格。只有能在作品界面逐字核对的独特短语才可用于精确回查。区分图内原话和外部转述的配文，回原页核对图文归属。",
    stop:"缺少作品上下文或图内文字不可辨认时，保留为待核候选，不从配文推断原话。"
  }],
  ["sample-comments-v1",{
    intents:["explore"], actions:["comments"],
    name:"从公开评论抽样找变体",
    when:"需要寻找同类互动或新的说法，并且目标作品下有可读的公开留言。",
    step:"先定位承载讨论的作品和对应评论区，再抽查少量有上下文的热门与近期回复。逐条核对实际读到的留言，区分正文、评论和回复，记录可复核的出处。",
    stop:"没有可读上下文时注明限制，已读回复不再带来新表达时停止抽样。"
  }],
  ["soundtrack-comments-v1",{
    intents:["explore"], actions:["soundtrack"], name:soundtrackName,
    when:"已知一首歌的样本，想找出还有哪些歌曲的相关视频下出现了同类留言。只认歌或只查历史材料时跳过。",
    note:"待验证。历史候选排序已有改善，仍需检验能否从起点独立发现新作品。",
    step:"从公开讨论和作品标题中提取已出现的配乐俗称与题材线索，结合用户指定的主题、曲风查找剪辑。优先核对有歌词或画面线索却没写歌名的作品。回到同一条作品原页，核实平台单曲标注或作者明确注明的配乐、作品时长和独立评论原话。已知曲目只作查找入口。",
    stop:"访问受限时停止读取。缺少配乐归属或同页评论原话时不计新增，不用标题、歌词或转述补证。"
  }],
  ["exact-covers-v1",{
    intents:["exact"], actions:["exact","covers","source"],
    name:"按原句查同款并核对封面和原帖",
    when:"已经有完整原话，需要精确查找同款作品，且允许查看结果页主图。",
    step:"只用本轮已提供的完整原句查一次，先看搜索结果页主图，挑选不同作品回到原帖核对，按同一原作归并重复转发。",
    stop:"首轮已有足够候选时停止检索，不重复换词。主图相似的不同原作仍需分别核对。"
  }]
]);

function approvedIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(id => typeof id === "string" && templates.has(id)))];
}

function readPackage() {
  try {
    const text = readFileSync(join(__dirname,"approved-methods.json"),"utf8");
    return text.length <= 4096 ? approvedIds(JSON.parse(text)) : [];
  } catch { return []; }
}
const enabled = readPackage();

// A read-only projection for 经验分享. Keep the package as the only source of
// executable procedures. No prompts, links or user data enter the mirror.
function systemCards(ids=enabled) {
  return approvedIds(ids).map(id=>{
    const {name,when,step,stop,note}=templates.get(id);
    const slug="janus-"+id;
    const front=["---","name: "+slug,"description: "+when,"---"].join("\n");
    const markdown=[front,"# "+name,
      "## 适用场景",when,"## 怎么查",step,"## 何时停止",stop,
      ...(note ? ["## 验证进度",note] : [])].join("\n\n");
    return {id:"system_method_"+id,slug,name,description:when,markdown,authorName:"系统内置",
      origin:"expand-package",status:"published",confirmedLabel:id.split("-").at(-1)+(note?" · 待验证":"")};
  });
}

function wantsSoundtrack(input) {
  const text=requestText(input.text);
  if (!musicDiscussion(text)) return false;
  const otherSongs=/(?:哪些|哪几首|其他|其它|别的|更多|类似|同类|另外|不同|新)(?:(?!评论|留言|回复|跟帖)[^，。！？；,!?]){0,7}(?:歌曲|曲目|歌名|配乐|音乐|单曲|原声|背景乐|BGM|歌(?!手|词|单|迷))/iu;
  // “分别提供链接和评论” requests evidence, while “别查评论” excludes it.
  const denied=/(?:禁止|不许|不要|请勿|不必|无需|不用|不查|不找|不看|不搜|不读|不参考|不使用|跳过|排除|(?:^|[，。！？；,!?]|请|也)别(?!的)|忽略)[^，。！？；,!?]{0,7}(?:评论(?!者)|留言(?!者)|混剪|剪辑|短视频|短片|配乐|音乐卡片|曲目标签|技能|经验|skill)/iu;
  return otherSongs.test(text) && !denied.test(text) &&
    !/(?:只|仅)(?:看|听|搜|查|找|核实)(?:歌单|歌曲页|音乐页|歌词|歌曲本身)/u.test(text);
}

function packagedSkill(spec,skill) {
  if (spec.actions.includes("soundtrack")) soundtrackSkills.add(skill);
  return skill;
}

function supplementMethods(input,selected,team,entries,focus,overlap,objective) {
  if (!enabled.length || !input.autoSearch || !input.web || team.skills.length >= 5) return team;
  const {intent,decision} = objective || classify(input,selected);
  const allowed = new Map();
  for (const id of enabled) {
    const spec = templates.get(id);
    if (!spec.intents.includes(intent)) continue;
    if (spec.actions.includes("soundtrack") && (decision || !wantsSoundtrack(input))) continue;
    if (spec.actions.includes("visuals") && (input.vision === false || !input.images?.length)) continue;
    if (spec.actions.includes("covers") && input.vision === false) continue;
    allowed.set(spec.name,spec);
  }
  if (!allowed.size) return team;

  // Use the same intent, permission, and revision-specific feedback filters
  // as published experience. Required actions must survive as a complete set.
  const candidates = Array.from(allowed.values(),spec =>
    packagedSkill(spec,{name:spec.name,description:spec.stop,markdown:spec.step}));
  const {methods} = selectMethods(input,selected,candidates,entries,focus,overlap,objective);
  const combined = {skills:[...team.skills],methods:[...team.methods]};
  const covered = new Set(team.methods.flatMap(m => m.actions));
  for (const method of methods) {
    const spec = allowed.get(method.name);
    if (!spec || spec.actions.some(action => !method.actions.includes(action)) ||
        spec.actions.every(action => covered.has(action)) ||
        combined.skills.some(skill => skill.name === spec.name)) continue;
    const strategy = {actions:[...spec.actions],reason:method.reason,stop:spec.stop};
    combined.skills.push(packagedSkill(spec,{name:spec.name,description:method.reason,markdown:spec.step,strategy}));
    combined.methods.push({...method,...strategy});
    spec.actions.forEach(action => covered.add(action));
    if (combined.skills.length === 5) break;
  }
  return combined;
}

module.exports = {approvedIds,supplementMethods,systemCards};
