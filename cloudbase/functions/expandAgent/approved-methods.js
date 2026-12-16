"use strict";

const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {classify} = require("./planning");
const {selectMethods} = require("./strategies");

// These are closed, versioned procedures. A package can enable known IDs only.
// No external prompts, examples, platform names or URLs enter the planner.
const templates = new Map([
  ["cross-source-v1",{
    intents:["explore","trace"], actions:["cross","source"],
    name:"跨平台回查同一事件的原帖",
    step:"区分公开转述所在的平台和原作实际发布平台。有公开依据时可用平台别称补查，回到对应站点核对原帖、发布时间和作品标识。同一原作的多个转述合并，另行核对独立发布的变体。",
    stop:"核对后只剩同一原作的转载时停止，无法回到原帖时标为待核实。"
  }],
  ["cross-visual-v1",{
    intents:["explore","trace"], actions:["cross","visuals"],
    name:"跨平台核对同场景配图与原帖",
    step:"从已取得的完整作品界面辨认所属平台，排除工具页、聊天截图和个人主页缩略图网格。只有能在作品界面逐字核对的独特短语才可用于精确回查。区分图内原话和外部转述的配文，回原页核对图文归属。",
    stop:"缺少作品上下文或图内文字不可辨认时，保留为待核候选，不从配文推断原话。"
  }],
  ["sample-comments-v1",{
    intents:["explore"], actions:["comments"],
    name:"从公开评论抽样找变体",
    step:"先定位承载讨论的作品和对应评论区，再抽查少量有上下文的热门与近期回复。逐条核对实际读到的留言，区分正文、评论和回复，记录可复核的出处。",
    stop:"没有可读上下文时注明限制，已读回复不再带来新表达时停止抽样。"
  }],
  ["exact-covers-v1",{
    intents:["exact"], actions:["exact","covers","source"],
    name:"按原句查同款并核对封面和原帖",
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

function supplementMethods(input,selected,team,entries,focus,overlap) {
  if (!enabled.length || !input.autoSearch || !input.web || team.skills.length >= 5) return team;
  const {intent} = classify(input,selected);
  const allowed = new Map();
  for (const id of enabled) {
    const spec = templates.get(id);
    if (!spec.intents.includes(intent)) continue;
    if (spec.actions.includes("visuals") && (input.vision === false || !input.images?.length)) continue;
    if (spec.actions.includes("covers") && input.vision === false) continue;
    allowed.set(spec.name,spec);
  }
  if (!allowed.size) return team;

  // Use the same intent, permission, and revision-specific feedback filters
  // as published experience. Required actions must survive as a complete set.
  const candidates = Array.from(allowed.values(),spec =>
    ({name:spec.name,description:spec.stop,markdown:spec.step}));
  const {methods} = selectMethods(input,selected,candidates,entries,focus,overlap);
  const combined = {skills:[...team.skills],methods:[...team.methods]};
  const covered = new Set(team.methods.flatMap(m => m.actions));
  for (const method of methods) {
    const spec = allowed.get(method.name);
    if (!spec || spec.actions.some(action => !method.actions.includes(action)) ||
        spec.actions.every(action => covered.has(action)) ||
        combined.skills.some(skill => skill.name === spec.name)) continue;
    const strategy = {actions:[...spec.actions],reason:method.reason,stop:spec.stop};
    combined.skills.push({name:spec.name,description:method.reason,markdown:spec.step,strategy});
    combined.methods.push({...method,...strategy});
    spec.actions.forEach(action => covered.add(action));
    if (combined.skills.length === 5) break;
  }
  return combined;
}

module.exports = {approvedIds,supplementMethods};
