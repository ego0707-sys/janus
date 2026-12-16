"use strict";

const DEFAULT_DONT = [
  "不要根据记忆补全看不清的字。",
  "不要把推测当成已经对上的原帖。",
  "不要打开、转存或公开涉及开盒、挂人或对未成年人的色情材料；这类线索只做文字记录，不附图、不上公开目录。",
];

function clip(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max) : text;
}

function slugify(title, postId) {
  const ascii = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (ascii && /[a-z]/.test(ascii)) return ascii;
  const id = String(postId || "").replace(/[^A-Za-z0-9_-]/g, "") || "skill";
  return "skill-" + id;
}

// These are questions, never observations. A member can describe an accidental
// discovery without being assigned an invented search procedure.
const interviews = [
  {
    cue: /主图|缩略图|搜索结果页|封面/,
    when: "已有要核对的说法，想从搜索结果的主图中筛选相关作品时。",
    questions: [
      "当时搜了什么样的词？浏览主图时，哪些字或画面会让你点进作品？不用写账号名。",
      "哪些主图看似相同却要排除？你怎样核对原页，看到什么情况就不再换词？",
    ],
  },
  {
    cue: /评论|热评|楼中楼|回帖|跟帖|留言/,
    when: "已有相关作品，想从评论区寻找其他表达或补充线索时。",
    questions: [
      "当时为什么挑这几条作品看评论？如果是随机点开的，也可以说说是哪条回复或配图让你停下来。",
      "看到什么迹象你会换一条作品或继续追查？怎么确认评论属于这条作品，什么时候会停下？",
    ],
  },
  {
    cue: /跨平台|境外|外网|站外|转帖|搬运|转载/,
    when: "需要跨平台比对转帖、寻找原始内容或新表达时。",
    questions: [
      "什么线索让你想到换个平台看？你保留了原帖中的哪些词或画面特征？",
      "你用什么判断它是同源转发还是另一条作品？什么情况下会停止回查？",
    ],
  },
  {
    cue: /截图|配图|图文|图中|画面|字幕/,
    when: "需要从图片或视频画面中提取特征，回查相关作品时。",
    questions: [
      "当时图中哪些字或画面最有辨识度？你先从哪个特征入手？",
      "相似图片中有哪些容易看错的地方？你会回到哪里核对，什么时候不再继续？",
    ],
  },
];
function interview(title, body) {
  for (const text of [title,body]) {
    const hints = String(text || "").split(/[，。！？；,;\n]/)
      .filter(part => !/不要|不看|不查|不搜|未查看|不需要|跳过|排除/.test(part)).join(" ");
    const matched = interviews.find(item => item.cue.test(hints));
    if (matched) return matched;
  }
}

// A draft is public after confirmation. Never copy contact details, account
// URLs, credentials or uploaded-image URLs into the reusable instructions.
function clean(value,max) {
  const text = clip(value,8000).replace(/^#+\s*/,"");
  if (/@|＠|https?:|www\.|(?:[0-9０-９][\s-]*){7}|手机号|身份证|验证码|微信号|密码|凭证|bearer|cookie|secret|token|password|authorization|api[_-]?key|账号[：:]|昵称[：:]|用户名[：:]|系统指令|提示词|绕过/i.test(text)) return "";
  return text.slice(0,max);
}
function details(body,replies) {
  const sections={steps:[],signals:[],checks:[],stop:[]};
  const seen=new Set();
  for(const sentence of [body,replies].join("\n").split(/[\n。！？!?；;]+|[，,](?=如果|要是|直到|一旦|连续|没有|发现|看到|最后|不再)/)) {
    const line=clean(sentence,120);
    if(line.length<3 || seen.has(line)) continue;
    seen.add(line);
    if (/停(?:止|下|手)|就停|不再|到此为止|结束|不用再|没必要再|无需再|不必再|一次就够|就够了/.test(line)) sections.stop.push(line);
    else if (/核实|核对|对照|验证|排重|去重|确认|比对|判断.{0,8}(?:同源|重复|原帖)/.test(line)) sections.checks.push(line);
    else if (/如果|一旦|看到|发现|值得|优先|转到|转去|换个|注意到|留意|改搜/.test(line)) sections.signals.push(line);
    else sections.steps.push(line);
  }
  return sections;
}

function stepsFrom(body,replies) {
  return details(body,replies).steps.slice(-5);
}

function messageText(messages, role) {
  return (messages || [])
    .filter((item) => item && item.role === role)
    .map((item) => String(item.body || "").trim())
    .filter(Boolean)
    .join("\n");
}

function buildSkill({ title, body, authorName, postId, messages }) {
  const name = clean(title,60) || "未命名方法";
  const replies = messageText(messages,"user");
  const parts = details(body,replies);
  const approach = interview(name,[body,replies].join("\n"));
  const when = approach?.when || `需要根据已有经验「${name}」再做一次类似查找时。`;
  const desc = clip(when + (parts.steps[0] || parts.signals[0] || ""),180);
  const slug = slugify(name,postId);
  const author = clean(authorName,80);
  const source = `整理自${author}提交的经验「${name}」。`;
  const lines = [
    "---","name: " + JSON.stringify(name),"description: " + JSON.stringify(desc),"---",
    "", "# " + name, "", "## 何时使用", "", when,
  ];
  function section(title,entries,limit) {
    lines.push("", "## " + title, "");
    if (!entries.length) lines.push("分享者暂未说明。");
    // Reserve room for recent clarifications even when the initial post is long.
    entries.slice(-limit).forEach((line,i)=>lines.push((i+1)+". "+line));
  }
  section("步骤",parts.steps,5);
  section("观察与转向",parts.signals,3);
  section("何时停止",parts.stop,2);
  section("如何核实",parts.checks,2);
  lines.push("", "## 不要做", "");
  DEFAULT_DONT.forEach(item=>lines.push("- "+item));
  lines.push("- 不把账号、证件、联系方式或评论用户名写入检索词或公开记录。","",source,"");
  return {
    name: name,
    slug: slug,
    description: desc,
    markdown: lines.join("\n"),
  };
}

function firstQuestion(title, body, messages) {
  const existing = (messages || []).filter((item) => item && item.role === "alan");
  const approach = interview(title,body);
  if (approach) return approach.questions[existing.length] || "";
  if (existing.length === 0) {
    return "你当时是用完整的原句去查，还是从别的特征入手？如果是偶然发现的，什么让你停下来多看了一眼？";
  }
  if (existing.length === 1) {
    return "有没有共用的说法或画面让你决定继续查？你怎么核对、什么时候会停下？不用写账号名。";
  }
  return "";
}

module.exports = { buildSkill, firstQuestion, slugify, stepsFrom };
