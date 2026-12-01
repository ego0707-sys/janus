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

function sentences(text) {
  return String(text || "")
    .split(/[\n。！？!?；;]+/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part.length >= 6);
}

function stepsFrom(body, replies) {
  const chunks = sentences(body).concat(sentences(replies));
  const steps = [];
  const seen = new Set();
  for (const chunk of chunks) {
    const line = clip(chunk, 120);
    if (!line || seen.has(line)) continue;
    seen.add(line);
    steps.push(line);
    if (steps.length >= 5) break;
  }
  if (!steps.length) {
    steps.push("先记下当时能看清的原句或界面特征，不要凭印象改写。");
    steps.push("用这句话去检索，看能否直接对上原帖或同一内容的其他转写。");
    steps.push("若结果很少或对不上，再改用其中更短、更不容易被改写的一段。");
    steps.push("对上之后，再对照不同转写里是否出现共用的说法，并记下来供后续检索。");
  }
  steps.push("只把可公开的检索词和界面特征写入记录。账号名、证件、私人信息和评论用户名不要写入检索词、说明或公开文案。");
  return steps;
}

function descriptionFrom(title, body) {
  const first = sentences(body)[0] || clip(body, 80);
  const base = first ? `在需要「${clip(title, 40)}」时使用。${first}` : `在需要「${clip(title, 40)}」时使用。`;
  return clip(base, 180);
}

function whenToUse(title, body) {
  const first = sentences(body)[0];
  if (first) return first + (first.endsWith("。") ? "" : "。");
  return `需要根据已有经验「${clip(title, 40)}」再做一次类似查找时。`;
}

function messageText(messages, role) {
  return (messages || [])
    .filter((item) => item && item.role === role)
    .map((item) => String(item.body || "").trim())
    .filter(Boolean)
    .join("\n");
}

function buildSkill({ title, body, authorName, postId, messages }) {
  const name = clip(title, 60) || "未命名方法";
  const replies = messageText(messages, "user");
  const steps = stepsFrom(body, replies);
  const desc = descriptionFrom(name, body);
  const when = whenToUse(name, body);
  const slug = slugify(name, postId);
  const source = authorName
    ? `整理自${authorName}提交的经验「${name}」。`
    : `整理自提交的经验「${name}」。`;
  const lines = [
    "---",
    "name: " + name,
    "description: " + desc,
    "---",
    "",
    "# " + name,
    "",
    "## 何时使用",
    "",
    when,
    "",
    "## 步骤",
    "",
  ];
  steps.forEach((step, i) => {
    lines.push((i + 1) + ". " + step);
  });
  lines.push("", "## 不要做", "");
  DEFAULT_DONT.forEach((item) => lines.push("- " + item));
  lines.push("", source, "");
  return {
    name: name,
    slug: slug,
    description: desc,
    markdown: lines.join("\n"),
  };
}

function firstQuestion(title, body, messages) {
  const existing = (messages || []).filter((item) => item && item.role === "alan");
  if (existing.length === 0) {
    return "你当时是先用完整的原句或标题去检索，还是先用其中一段更短、更不容易改写的话？";
  }
  if (existing.length === 1) {
    return "对上之后，标题或配文里有没有出现过共用的说法？如果有，方便补一句当时看到的原话。不必写账号名。";
  }
  return "";
}

module.exports = { buildSkill, firstQuestion, slugify, stepsFrom };
