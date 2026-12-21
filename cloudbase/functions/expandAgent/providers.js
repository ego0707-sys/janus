"use strict";

const { createHash } = require("node:crypto");
const { isIP } = require("node:net");
const { responses, chatCompletions } = require("./protocols");
const { deepseek } = require("./deepseek");
const { kimi, kimiName } = require("./kimi");
const { xSearch } = require("./native-search");

// API aliases are stable across vendor releases. Verified 2026-12-15 at
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ . Keep the alias for
// routing and persist the release label on new turns only.
const releases = new Map([
  ["deepseek-flash", "DeepSeek V4.1 Flash · 1214"],
  ["deepseek-v4-pro", "DeepSeek V4 Pro · 0813"]
]);

// Trusted server-side registration only. Clients can request an ID, never a URL,
// a protocol, a credential name or a replacement for a registered provider.
const builtins = [
  { id:"gpt", label:"GPT", prefix:"OPENAI", model:"gpt-6.3-astra", base:"https://api.openai.com/v1",
    adapter:responses({ include:["web_search_call.action.sources"], max_tool_calls:2, tool_choice:"required" }) },
  { id:"grok", label:"Grok", prefix:"XAI", model:"grok-4.7", base:"https://api.x.ai/v1",
    adapter:{...responses({ max_turns:2 }),xSearch} },
  { id:"deepseek", label:"DeepSeek", prefix:"DEEPSEEK", model:"deepseek-flash", base:"https://api.deepseek.com",
    adapter:deepseek, supportsImages:model => model === "deepseek-flash" },
  { id:"kimi", label:"Kimi", prefix:"MOONSHOT", model:"kimi-k3.1-pro", base:"https://api.moonshot.cn/v1",
    adapter:kimi, supportsImages:model => !!kimiName(model) }
];

const modelName = value => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(value);

function baseURL(value) {
  if (typeof value !== "string" || value.length > 300 || !/^https:\/\/[a-z0-9.-]+(\/[a-zA-Z0-9._~-]+)*\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname;
    if (isIP(host) || !host.includes(".") || /\.(localhost|local|internal|lan|home|arpa)$/.test(host) ||
        host.split(".").some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
        value.split("/").some(part => part === "." || part === "..")) return null;
    return url.href.replace(/\/$/, "");
  } catch { return null; }
}

// Compatible providers require only a server environment change. Never accept
// access tokens in this JSON or let it reference other providers' credentials.
function extraModels(raw) {
  if (!raw) return [];
  let list;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list) || list.length > 32) return [];
  const reserved = new Set(builtins.map(p => p.id));
  const result = [];
  for (const row of list) {
    if (!row || typeof row !== "object" || Object.keys(row).some(k =>
      !["id","label","protocol","baseUrl","model","vision","web"].includes(k))) continue;
    const { id, label, protocol, model, vision = false, web = false } = row;
    const base = baseURL(row.baseUrl);
    if (!base || typeof id !== "string" || !/^[a-z][a-z0-9_]{0,39}$/.test(id) ||
        Object.hasOwn(Object.prototype,id) || reserved.has(id) || !modelName(model) ||
        typeof label !== "string" || !label.trim() || label.length > 40 || /[<>\x00-\x1f]/.test(label) ||
        typeof vision !== "boolean" || typeof web !== "boolean") continue;
    let adapter;
    if (protocol === "responses") adapter = responses({tool_choice:"required",max_tool_calls:2});
    else if (protocol === "chat-completions" && !web) adapter = chatCompletions;
    else continue;
    reserved.add(id);
    result.push({ id, label:label.trim(), model, base, vision, web, adapter, protocol, prefix:"EXPAND_" + id.toUpperCase() });
  }
  return result;
}

function providers(env) {
  return [...builtins, ...extraModels(env.EXPAND_EXTRA_MODELS)].map(p => {
    const get = key => env[p.prefix+"_"+key]?.trim() || (p.id==="kimi" ? env["KIMI_"+key]?.trim() : undefined);
    const allowed = key => env[p.prefix+"_"+key]!=="0" && (p.id!=="kimi" || env["KIMI_"+key]!=="0");
    const model = p.protocol ? p.model : get("MODEL") || p.model;
    const secret = get("API_KEY");
    const worker = p.id==="gpt" && env.OPENAI_SCF_NAME!==undefined;
    const enabled = (worker ? !secret && model===p.model && require("./gpt-scf").activeWorker(env) : !!secret) &&
      modelName(model) && allowed("ENABLED");
    const vision = (p.vision ?? p.supportsImages?.(model) ?? true) && allowed("VISION");
    const web = !!p.adapter.search && p.web !== false && env.EXPAND_WEB !== "0" && allowed("WEB");
    const adapter = {...p.adapter};
    if (!web || !vision) delete adapter.imageSearch;
    if (!web) delete adapter.xSearch;
    else if (!vision && adapter.xSearch) adapter.xSearch = args => xSearch({...args,media:false});
    // A queued request must not be rerouted after a configuration change.
    const route = createHash("sha256").update(JSON.stringify([p.id, p.base, p.protocol, model, vision,
      ...(worker?[env.OPENAI_SCF_NAME]:[])])).digest("hex");
    const displayModel = enabled && (p.id==="kimi" ? kimiName(model) : p.id==="deepseek" && releases.get(model));
    return { ...p, adapter, model, ...(displayModel ? {displayModel} : {}), ...(worker?{worker:true}:{}), secret, enabled, vision, web, route, useLowEffort:!p.protocol && model === p.model };
  });
}

function resolveProvider(id, env = process.env) {
  return providers(env).find(p => p.id === id && p.enabled);
}

function capabilities(env = process.env) {
  const modelOptions = providers(env).filter(p=>p.id!=="kimi" || p.enabled).map(({ id, label, model, displayModel, enabled, vision, web, route, adapter }) =>
    ({ id, label, enabled, vision, web, ...(enabled ? {model,revision:route} : {}), ...(displayModel ? {displayModel} : {}),
      ...(enabled && adapter.imageSearch ? {imageSearch:true} : {}) }));
  const active = modelOptions.filter(p => p.enabled);
  const models = active.map(p => p.id);
  // The first ID initializes a blank conversation. Existing selections and
  // queued jobs continue to resolve their own ID and revision.
  const preferred = models.indexOf(env.EXPAND_DEFAULT_PROVIDER);
  if (preferred > 0) models.unshift(...models.splice(preferred, 1));
  return { models, web:active.some(p => p.web), searchMode:"auto", modelOptions };
}

module.exports = { capabilities, resolveProvider, modelName };
