"use strict";

/**
 * 经验分享 API。
 * 浏览器通过 callFunction({ name: "experienceApi", data: { action, ... } }) 调用。
 * 阿兰 Bot 用 HTTP POST（请求头 x-alan-secret）写入回复或提交 SKILL.md 草稿。
 */
const crypto = require("crypto");
const cloudbase = require("@cloudbase/node-sdk");
const { callerUid, firstRow, createdAtMs } = require("./callerUid");
const { buildSkill, firstQuestion } = require("./draft");

const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function openApp() {
  return cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
}

function clip(value, max) {
  const text = String(value || "").trim();
  return text.length > max ? text.slice(0, max) : text;
}

function nowMs() {
  return Date.now();
}

function idPart() {
  return crypto.randomBytes(6).toString("hex");
}

function beijingLabel(ms) {
  const date = new Date(ms || Date.now());
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type) => {
    const found = parts.find((p) => p.type === type);
    return found ? found.value : "";
  };
  const month = pick("month");
  const day = pick("day");
  return month && day ? month + "月" + day + "日" : "";
}

function isHttp(event) {
  return !!(event && (event.httpMethod || event.requestContext));
}

function headerValue(event, name) {
  const headers = (event && event.headers) || {};
  const wanted = name.toLowerCase();
  const key = Object.keys(headers).find((item) => item.toLowerCase() === wanted);
  return key ? headers[key] : "";
}

function httpResult(status, body) {
  return {
    statusCode: status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function parseHttpBody(event) {
  if (!event) return {};
  if (event.data && typeof event.data === "object") return event.data;
  let raw = event.body;
  if (!raw) return event;
  if (event.isBase64Encoded && typeof raw === "string") {
    raw = Buffer.from(raw, "base64").toString("utf8");
  }
  if (typeof raw === "string") {
    try { return JSON.parse(raw); } catch (err) { return {}; }
  }
  return typeof raw === "object" ? raw : {};
}

function alanSecretOk(event) {
  const expected = process.env.ALAN_WEBHOOK_SECRET || "";
  const got = String(headerValue(event, "x-alan-secret") || (event && event.secret) || "");
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function getPost(db, postId) {
  if (!postId || typeof postId !== "string" || !/^[A-Za-z0-9_-]{6,80}$/.test(postId)) return null;
  return firstRow(await db.collection("experience_posts").doc(postId).get());
}

async function listMessages(db, postId) {
  let rows = [];
  try {
    const res = await db.collection("experience_messages").where({ postId: postId }).limit(200).get();
    rows = (res && res.data) || [];
  } catch (err) {
    return [];
  }
  rows = rows.filter((row) => row && row.postId === postId);
  rows.sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0) || (Number(a.seq) || 0) - (Number(b.seq) || 0));
  return rows;
}

async function addMessage(db, post, payload) {
  const id = "m_" + idPart();
  const createdAtMsValue = nowMs();
  const seq = (Number(post.messageCount) || 0) + 1;
  const doc = {
    postId: post._id || post.id,
    role: payload.role,
    authorUid: payload.authorUid || "",
    authorName: clip(payload.authorName, 80),
    body: clip(payload.body, 8000),
    createdAt: db.serverDate(),
    createdAtMs: createdAtMsValue,
    seq: seq,
  };
  await db.collection("experience_messages").doc(id).set(doc);
  await db.collection("experience_posts").doc(doc.postId).update({
    messageCount: seq,
    updatedAt: db.serverDate(),
    updatedAtMs: createdAtMsValue,
  });
  return Object.assign({ _id: id }, doc);
}

async function getSkill(db, skillId) {
  if (!skillId) return null;
  return firstRow(await db.collection("experience_skills").doc(skillId).get());
}

async function skillBySlug(db, slug) {
  const res = await db.collection("experience_skills").where({ slug: slug, status: "published" }).limit(5).get();
  const rows = ((res && res.data) || []).filter((row) => row && row.slug === slug && row.status === "published");
  return rows[0] || null;
}

function publicPost(post, extra) {
  if (!post) return null;
  const id = post._id || post.id;
  return Object.assign({
    id: id,
    title: post.title || "",
    body: post.body || "",
    authorUid: post.authorUid || "",
    authorName: post.authorName || "",
    status: post.status || "asking",
    submittedLabel: post.submittedLabel || "",
    submittedAtMs: post.submittedAtMs || 0,
    updatedAtMs: post.updatedAtMs || 0,
    images: post.images || [],
    skillId: post.skillId || "",
    skillSlug: post.skillSlug || "",
    draftMarkdown: post.draftMarkdown || "",
    draftName: post.draftName || "",
    messageCount: post.messageCount || 0,
  }, extra || {});
}

function publicMessage(row) {
  return {
    id: row._id || row.id,
    role: row.role,
    authorName: row.authorName || "",
    body: row.body || "",
    createdAtMs: row.createdAtMs || 0,
    seq: row.seq || 0,
  };
}

function publicSkill(skill) {
  if (!skill) return null;
  return {
    id: skill._id || skill.id,
    name: skill.name || "",
    slug: skill.slug || "",
    description: skill.description || "",
    markdown: skill.markdown || "",
    authorName: skill.authorName || "",
    confirmedLabel: skill.confirmedLabel || "",
    confirmedAtMs: skill.confirmedAtMs || 0,
    postId: skill.postId || "",
    status: skill.status || "",
  };
}

function statusLabel(status) {
  if (status === "published") return "已形成方法";
  if (status === "pending_confirm") return "已整理，待确认";
  if (status === "asking") return "阿兰有新的提问";
  return "补充中";
}

async function notifyAlan(eventName, payload) {
  const url = process.env.ALAN_WEBHOOK_URL || "";
  const secret = process.env.ALAN_WEBHOOK_SECRET || "";
  if (!url) return { skipped: "unset" };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-alan-secret": secret,
      },
      body: JSON.stringify(Object.assign({ event: eventName, at: Date.now() }, payload)),
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    console.error("alan-webhook", err && err.message ? err.message : "failed");
    return { ok: false, error: "webhook" };
  }
}

function decodeImage(input) {
  if (!input || typeof input !== "object") return null;
  const mime = String(input.mime || input.type || "image/jpeg").toLowerCase();
  const ext = ALLOWED_IMAGE_TYPES[mime];
  if (!ext) return null;
  let raw = input.data || input.base64 || "";
  if (typeof raw !== "string" || !raw) return null;
  const comma = raw.indexOf(",");
  if (raw.startsWith("data:") && comma !== -1) raw = raw.slice(comma + 1);
  let buf;
  try { buf = Buffer.from(raw, "base64"); } catch (err) { return null; }
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
  return { ext: ext, buffer: buf, mime: mime };
}

async function saveImages(app, postId, images) {
  const list = Array.isArray(images) ? images.slice(0, MAX_IMAGES) : [];
  const saved = [];
  const storage = app.uploadFile ? app : app;
  for (let i = 0; i < list.length; i += 1) {
    const decoded = decodeImage(list[i]);
    if (!decoded) continue;
    const cloudPath = "experience/" + postId + "/" + (i + 1) + "-" + idPart() + "." + decoded.ext;
    try {
      const res = await app.uploadFile({
        cloudPath: cloudPath,
        fileContent: decoded.buffer,
      });
      const fileId = (res && (res.fileID || res.fileId || res.file_id)) || cloudPath;
      let url = "";
      try {
        const tmp = await app.getTempFileURL({ fileList: [fileId] });
        const file = tmp && (tmp.fileList || tmp) && (Array.isArray(tmp.fileList) ? tmp.fileList[0] : null);
        url = (file && (file.tempFileURL || file.url)) || "";
      } catch (err) {}
      saved.push({ fileId: fileId, url: url, name: "附图 " + (saved.length + 1) });
    } catch (err) {
      console.error("upload", err && err.message ? err.message : "failed");
    }
  }
  return saved;
}

async function maybeDemoAlan(db, post, messages, options) {
  if (process.env.ALAN_WEBHOOK_URL) return post;
  const mode = options && options.mode;
  const alanTurns = (messages || []).filter((m) => m.role === "alan");
  if (mode === "submit" && alanTurns.length === 0) {
    const question = firstQuestion(post.title, post.body, messages);
    if (question) {
      await addMessage(db, post, { role: "alan", authorName: "阿兰", body: question });
      await db.collection("experience_posts").doc(post._id || post.id).update({ status: "asking" });
      post.status = "asking";
    }
    return post;
  }
  if (mode === "reply") {
    const userTurns = (messages || []).filter((m) => m.role === "user");
    if (alanTurns.length === 1 && userTurns.length >= 1) {
      const question = firstQuestion(post.title, post.body, alanTurns);
      if (question) {
        const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get()) || post;
        await addMessage(db, latest, { role: "alan", authorName: "阿兰", body: question });
      }
      return post;
    }
    if (alanTurns.length >= 1 && userTurns.length >= 1) {
      const skill = buildSkill({
        title: post.title,
        body: post.body,
        authorName: post.authorName,
        postId: post._id || post.id,
        messages: messages,
      });
      const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get()) || post;
      await db.collection("experience_posts").doc(latest._id || latest.id).update({
        status: "pending_confirm",
        draftMarkdown: skill.markdown,
        draftName: skill.name,
        draftSlug: skill.slug,
        draftDescription: skill.description,
        updatedAt: db.serverDate(),
        updatedAtMs: nowMs(),
      });
      post.status = "pending_confirm";
      post.draftMarkdown = skill.markdown;
      post.draftName = skill.name;
      post.draftSlug = skill.slug;
    }
  }
  return post;
}

async function listMine(db, uid) {
  const res = await db.collection("experience_posts").where({ authorUid: uid }).limit(80).get();
  const rows = ((res && res.data) || []).filter((row) => row && row.authorUid === uid);
  rows.sort((a, b) => (Number(b.submittedAtMs) || 0) - (Number(a.submittedAtMs) || 0));
  return rows.map((row) => publicPost(row, { statusLabel: statusLabel(row.status) }));
}

async function listMethods(db) {
  const res = await db.collection("experience_skills").where({ status: "published" }).limit(80).get();
  const rows = ((res && res.data) || []).filter((row) => row && row.status === "published");
  rows.sort((a, b) => (Number(b.confirmedAtMs) || 0) - (Number(a.confirmedAtMs) || 0));
  return rows.map(publicSkill);
}

async function actionList(db, uid, event) {
  const tab = event && event.tab;
  if (tab === "methods") return { ok: true, methods: await listMethods(db) };
  return { ok: true, posts: await listMine(db, uid), methods: await listMethods(db) };
}

async function actionGet(db, uid, event) {
  const post = await getPost(db, event && event.postId);
  if (!post) return { ok: false, error: "missing" };
  if (post.authorUid !== uid && post.status !== "published") return { ok: false, error: "forbidden" };
  const messages = await listMessages(db, post._id || post.id);
  let skill = null;
  if (post.skillId) skill = await getSkill(db, post.skillId);
  const view = publicPost(post, { statusLabel: statusLabel(post.status) });
  if (post.authorUid !== uid) {
    view.draftMarkdown = "";
    view.draftName = post.status === "published" ? post.draftName : "";
  }
  return {
    ok: true,
    post: view,
    messages: messages.map(publicMessage),
    skill: publicSkill(skill),
  };
}

async function actionSubmit(app, db, uid, user, event) {
  const title = clip(event && event.title, 80);
  const body = clip(event && event.body, 8000);
  if (!title || !body) return { ok: false, error: "required" };
  const postId = "p_" + idPart();
  const submittedAtMs = nowMs();
  const images = await saveImages(app, postId, event && event.images);
  const post = {
    title: title,
    body: body,
    authorUid: uid,
    authorName: clip((user && user.displayName) || (event && event.displayName) || "已登录", 80),
    status: "asking",
    submittedLabel: beijingLabel(submittedAtMs) + "提交",
    submittedAtMs: submittedAtMs,
    updatedAtMs: submittedAtMs,
    createdAt: db.serverDate(),
    updatedAt: db.serverDate(),
    images: images,
    messageCount: 0,
    skillId: "",
  };
  await db.collection("experience_posts").doc(postId).set(post);
  post._id = postId;
  await maybeDemoAlan(db, post, [], { mode: "submit" });
  const latest = firstRow(await db.collection("experience_posts").doc(postId).get()) || post;
  const messages = await listMessages(db, postId);
  await notifyAlan("experience.submitted", {
    postId: postId,
    title: title,
    authorName: post.authorName,
    body: body,
    images: images.map((img) => ({ fileId: img.fileId, url: img.url })),
  });
  return { ok: true, post: publicPost(latest, { statusLabel: statusLabel(latest.status) }), messages: messages.map(publicMessage) };
}

async function actionReply(db, uid, user, event) {
  const post = await getPost(db, event && event.postId);
  if (!post) return { ok: false, error: "missing" };
  if (post.authorUid !== uid) return { ok: false, error: "forbidden" };
  if (post.status === "published") return { ok: false, error: "published" };
  const body = clip(event && event.body, 8000);
  if (!body) return { ok: false, error: "required" };
  await addMessage(db, post, {
    role: "user",
    authorUid: uid,
    authorName: clip((user && user.displayName) || post.authorName, 80),
    body: body,
  });
  const messages = await listMessages(db, post._id || post.id);
  await maybeDemoAlan(db, post, messages, { mode: "reply" });
  const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get()) || post;
  const all = await listMessages(db, latest._id || latest.id);
  await notifyAlan("experience.replied", {
    postId: latest._id || latest.id,
    title: latest.title,
    authorName: latest.authorName,
    body: body,
    status: latest.status,
    thread: all.map(publicMessage),
  });
  return { ok: true, post: publicPost(latest, { statusLabel: statusLabel(latest.status) }), messages: all.map(publicMessage) };
}

async function actionConfirm(db, uid, event) {
  const post = await getPost(db, event && event.postId);
  if (!post) return { ok: false, error: "missing" };
  if (post.authorUid !== uid) return { ok: false, error: "forbidden" };
  if (post.status === "published" && post.skillId) {
    const existing = await getSkill(db, post.skillId);
    return { ok: true, already: true, skill: publicSkill(existing), post: publicPost(post) };
  }
  if (!post.draftMarkdown) return { ok: false, error: "no-draft" };
  const confirmedAtMs = nowMs();
  const skillId = post.skillId || ("sk_" + idPart());
  const slug = post.draftSlug || ("skill-" + (post._id || post.id));
  const skill = {
    name: post.draftName || post.title,
    slug: slug,
    description: post.draftDescription || "",
    markdown: post.draftMarkdown,
    authorUid: uid,
    authorName: post.authorName,
    postId: post._id || post.id,
    status: "published",
    confirmedAt: db.serverDate(),
    confirmedAtMs: confirmedAtMs,
    confirmedLabel: beijingLabel(confirmedAtMs) + "确认后生效",
  };
  await db.collection("experience_skills").doc(skillId).set(skill);
  await db.collection("experience_posts").doc(post._id || post.id).update({
    status: "published",
    skillId: skillId,
    skillSlug: slug,
    updatedAt: db.serverDate(),
    updatedAtMs: confirmedAtMs,
  });
  skill._id = skillId;
  await notifyAlan("experience.confirmed", {
    postId: post._id || post.id,
    skillId: skillId,
    slug: slug,
    name: skill.name,
    markdown: skill.markdown,
  });
  const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get());
  return { ok: true, skill: publicSkill(skill), post: publicPost(latest || post, { statusLabel: "已形成方法" }) };
}

async function actionRevise(db, uid, event) {
  const post = await getPost(db, event && event.postId);
  if (!post) return { ok: false, error: "missing" };
  if (post.authorUid !== uid) return { ok: false, error: "forbidden" };
  if (post.status === "published") return { ok: false, error: "published" };
  const note = clip(event && event.body, 2000);
  const body = note
    ? "收到，我会按你的修改再整理一版。你提到：" + note
    : "好的，请直接写下需要改的地方，我会按你的说明再整理一版。";
  const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get()) || post;
  await addMessage(db, latest, { role: "alan", authorName: "阿兰", body: body });
  await db.collection("experience_posts").doc(latest._id || latest.id).update({
    status: "asking",
    updatedAt: db.serverDate(),
    updatedAtMs: nowMs(),
  });
  await notifyAlan("experience.revision_requested", {
    postId: latest._id || latest.id,
    title: latest.title,
    note: note,
  });
  const messages = await listMessages(db, latest._id || latest.id);
  const updated = firstRow(await db.collection("experience_posts").doc(latest._id || latest.id).get());
  return { ok: true, post: publicPost(updated || latest, { statusLabel: statusLabel("asking") }), messages: messages.map(publicMessage) };
}

async function actionGetSkill(db, uid, event) {
  const slug = clip(event && event.slug, 80);
  const skillId = clip(event && event.skillId, 80);
  let skill = null;
  if (skillId) skill = await getSkill(db, skillId);
  if (!skill && slug) skill = await skillBySlug(db, slug);
  if (!skill || skill.status !== "published") return { ok: false, error: "missing" };
  return { ok: true, skill: publicSkill(skill) };
}

async function alanPostMessage(db, body) {
  const post = await getPost(db, body.postId);
  if (!post) return { ok: false, error: "missing" };
  const text = clip(body.body, 8000);
  if (!text) return { ok: false, error: "required" };
  const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get()) || post;
  await addMessage(db, latest, { role: "alan", authorName: "阿兰", body: text });
  const patch = { status: "asking", updatedAt: db.serverDate(), updatedAtMs: nowMs() };
  await db.collection("experience_posts").doc(latest._id || latest.id).update(patch);
  const messages = await listMessages(db, latest._id || latest.id);
  const updated = firstRow(await db.collection("experience_posts").doc(latest._id || latest.id).get());
  return { ok: true, post: publicPost(updated || latest), messages: messages.map(publicMessage) };
}

async function alanProposeSkill(db, body) {
  const post = await getPost(db, body.postId);
  if (!post) return { ok: false, error: "missing" };
  let markdown = clip(body.markdown || (body.skill && body.skill.markdown), 20000);
  let name = clip(body.name || (body.skill && body.skill.name) || post.title, 80);
  let slug = clip(body.slug || (body.skill && body.skill.slug), 80);
  let description = clip(body.description || (body.skill && body.skill.description), 200);
  if (!markdown) {
    const messages = await listMessages(db, post._id || post.id);
    const built = buildSkill({
      title: name || post.title,
      body: post.body,
      authorName: post.authorName,
      postId: post._id || post.id,
      messages: messages,
    });
    markdown = built.markdown;
    name = built.name;
    slug = slug || built.slug;
    description = description || built.description;
  }
  slug = slug || ("skill-" + (post._id || post.id));
  await db.collection("experience_posts").doc(post._id || post.id).update({
    status: "pending_confirm",
    draftMarkdown: markdown,
    draftName: name,
    draftSlug: slug,
    draftDescription: description,
    updatedAt: db.serverDate(),
    updatedAtMs: nowMs(),
  });
  const latest = firstRow(await db.collection("experience_posts").doc(post._id || post.id).get());
  const messages = await listMessages(db, post._id || post.id);
  return { ok: true, post: publicPost(latest || post), messages: messages.map(publicMessage) };
}

async function alanListPending(db) {
  const res = await db.collection("experience_posts").limit(80).get();
  const rows = ((res && res.data) || []).filter((row) => row && row.status !== "published");
  rows.sort((a, b) => (Number(b.updatedAtMs) || 0) - (Number(a.updatedAtMs) || 0));
  const out = [];
  for (const row of rows) {
    const messages = await listMessages(db, row._id || row.id);
    out.push({ post: publicPost(row), messages: messages.map(publicMessage) });
  }
  return { ok: true, pending: out };
}

async function handleAlan(db, body) {
  const action = String((body && body.action) || "ping");
  if (action === "ping") return { ok: true, service: "experienceAlan" };
  if (action === "list_pending") return alanListPending(db);
  if (action === "get") {
    const post = await getPost(db, body.postId);
    if (!post) return { ok: false, error: "missing" };
    const messages = await listMessages(db, post._id || post.id);
    return { ok: true, post: publicPost(post), messages: messages.map(publicMessage) };
  }
  if (action === "post_message") return alanPostMessage(db, body);
  if (action === "propose_skill") return alanProposeSkill(db, body);
  return { ok: false, error: "action" };
}

async function loadUser(db, uid) {
  return firstRow(await db.collection("users").doc(uid).get()) || { uid: uid };
}

async function handleUserAction(app, db, uid, event) {
  const action = String((event && event.action) || "");
  const user = await loadUser(db, uid);
  if (action === "list") return actionList(db, uid, event);
  if (action === "get") return actionGet(db, uid, event);
  if (action === "submit") return actionSubmit(app, db, uid, user, event);
  if (action === "reply") return actionReply(db, uid, user, event);
  if (action === "confirm") return actionConfirm(db, uid, event);
  if (action === "revise") return actionRevise(db, uid, event);
  if (action === "getSkill") return actionGetSkill(db, uid, event);
  return { ok: false, error: "action" };
}

exports.main = async (event, context) => {
  if (isHttp(event)) {
    const method = String(event.httpMethod || "GET").toUpperCase();
    if (method === "GET") return httpResult(200, { ok: true, service: "experienceAlan" });
    if (method !== "POST") return httpResult(405, { ok: false, error: "method" });
    if (!alanSecretOk(event)) return httpResult(403, { ok: false, error: "forbidden" });
    try {
      const app = openApp();
      const result = await handleAlan(app.database(), parseHttpBody(event));
      return httpResult(result.ok ? 200 : 400, result);
    } catch (err) {
      console.error("experience-alan", err && err.message ? err.message : "failed");
      return httpResult(500, { ok: false, error: "server" });
    }
  }

  const app = openApp();
  const uid = await callerUid(app, event, context);
  if (!uid) return { ok: false, error: "auth" };
  try {
    return await handleUserAction(app, app.database(), uid, event);
  } catch (err) {
    console.error("experience-api", err && err.message ? err.message : "failed");
    return { ok: false, error: "server" };
  }
};
