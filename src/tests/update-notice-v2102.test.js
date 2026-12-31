"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const clone = (x) => JSON.parse(JSON.stringify(x));
const html = read("index.html");
const manifest = JSON.parse(read("update.json"));
const STATIC = ["storm_eye", "risk_main", "overseas", "impersonation", "topics", "industry"];
const DYNAMIC = ["steady_good", "experience"];
const SK = "janus_steady_baseline_v1";
const EK = "janus_experience_baseline_v1";

function slice(start, end) {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, "runtime section exists: " + start);
  return html.slice(a, b);
}

function steady(count, revision = 1) {
  return {
    count,
    updatedAtMs: 1000 + revision,
    latestId: count ? "SEED-20261230-" + String(count).padStart(3, "0") : ""
  };
}

function experience(count, revision = 1) {
  return Array.from({ length: count }, (_, i) => ({ updatedAt: "2026-12-30-" + revision + "-" + i }));
}

function runtime(options = {}) {
  const storage = new Map(Object.entries(options.storage || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const classes = new Set();
  const listeners = {};
  const notice = {
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    },
    setAttribute() {}
  };
  const list = { innerHTML: "", addEventListener() {} };
  const later = { addEventListener(type, fn) { listeners.later = fn; } };
  const noop = { hidden: false, addEventListener() {} };
  const els = {
    "update-notice": notice,
    "update-list": list,
    "update-time": { textContent: "" },
    "update-close": noop,
    "update-reload": noop,
    "update-later": later,
    "notify-opt": { ...noop }
  };
  const upd = clone(manifest);
  const win = { __UPDATE_BASE__: { revision: upd.revision, modules: clone(options.base || upd.modules) } };
  const state = {
    items: [], meta: null, count: null, baseline: null, loaded: false,
    loading: false, error: "", unauthorized: false, uid: "user"
  };
  const server = {
    steady: steady(options.count ?? 10),
    experience: experience(options.count ?? 10),
    listFails: false,
    mappedCode: null,
    calls: []
  };
  const ctx = {
    window: win,
    document: {
      hidden: false,
      getElementById(id) { return els[id] || null; },
      addEventListener() {}
    },
    location: { href: "https://ego0707-sys.github.io/janus/", hash: "", replace() {} },
    URL,
    UPDATE_NOTICE_ENABLED: true,
    META: { revision: upd.revision },
    esc: (s) => String(s ?? "").replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m])),
    fetch: async () => ({ ok: false }),
    setInterval: () => 1,
    currentUser: { uid: "user" },
    cbApp: {},
    STEADY_BASELINE_KEY: SK,
    MOD_STEADY: "steady_good",
    steadyState: state,
    isSteadyLoggedIn: () => true,
    steadySyncTabAndStatus() {},
    sortSteadyItems: (x) => x || [],
    renderSteadyPanel() {},
    catalogPath: "risk_main",
    isUnauthorizedErr: () => false,
    stopSteadyPolling() {},
    setCatalogPath() {},
    render() {},
    localStorage: {
      getItem: (k) => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v))
    },
    async callFn(name, data) {
      server.calls.push(name + ":" + data.action);
      if (name === "experienceApi") return { ok: true, posts: clone(server.experience), methods: [] };
      if (data.action === "meta") return clone(server.steady);
      if (data.action === "list") {
        if (server.listFails) throw new Error("unavailable");
        const meta = clone(server.steady);
        const items = meta.latestId ? [{
          id: meta.latestId,
          sgCode: server.mappedCode || ("SG-" + String(meta.count).padStart(3, "0"))
        }] : [];
        return { ok: true, items, meta };
      }
      throw new Error("unexpected call");
    }
  };
  vm.createContext(ctx);
  vm.runInContext(
    slice("// ===== 更新弹窗：全模块统一增量计算 START =====", "    function steadySyncTabAndStatus() {") + "\n" +
    slice("    async function loadSteadyList(force) {", "    function startSteadyPolling(uid) {"),
    ctx
  );
  const a = html.indexOf("(function setupUpdateNotice()");
  const b = html.indexOf("})();", a);
  vm.runInContext(html.slice(a, b + 5), ctx);

  return {
    ctx, win, server, storage, state,
    stored(k) { return storage.has(k) ? JSON.parse(storage.get(k)) : null; },
    visible() { return classes.has("is-visible"); },
    row(key) {
      const m = list.innerHTML.match(new RegExp('<a class="un-item"[^>]*data-un-key="' + key + '"[^>]*>([\\s\\S]*?)<\\/a>'));
      return m ? m[1].replace(/<[^>]+>/g, "") : "";
    },
    clearVisible() { list.innerHTML = ""; classes.delete("is-visible"); },
    dismiss() { listeners.later(); },
    reloadMemory() {
      state.baseline = null;
      vm.runInContext("expPollBaseline = null;", ctx);
    },
    setDynamic(key, count, revision = 2) {
      if (key === "steady_good") server.steady = steady(count, revision);
      else server.experience = experience(count, revision);
    },
    poll(key, initial = false) {
      return key === "steady_good" ? ctx.pollSteadyMeta("user", initial) : ctx.pollExperienceMeta("user", initial);
    }
  };
}

for (const key of STATIC) {
  test(key + ": initializes missing baselines and reports only actual increments", () => {
    const base = clone(manifest.modules);
    delete base[key];
    const r = runtime({ base });
    const current = clone(manifest);
    assert.equal(r.win.__applyUpdateManifest(current).length, 0);
    assert.equal(r.visible(), false);
    assert.equal(r.win.__diffUpdateModules(base, current.modules).length, 0);

    current.modules[key].count += 2;
    current.modules[key].hash = "increment-two";
    let entries = r.win.__applyUpdateManifest(current);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].key, key);
    assert.equal(entries[0].delta, 2);
    assert.match(r.row(key), /新增 2 /);

    const original = clone(manifest.modules);
    for (const change of [0, -1]) {
      const next = clone(original);
      next[key].count += change;
      next[key].hash = "unchanged-or-decreased-" + change;
      entries = r.win.__diffUpdateModules(original, next);
      assert.equal(entries.length, 1);
      assert.equal(entries[0].delta, 0);
      assert.match(entries[0].metaHtml, /内容已更新/);
      assert.doesNotMatch(entries[0].metaHtml, /新增/);
    }
    assert.equal(r.win.__diffUpdateModules(original, clone(original)).length, 0);

    for (const invalid of [undefined, null, "", -1, NaN, false]) {
      const old = clone(manifest.modules);
      old[key].count = invalid;
      const legacy = runtime({ base: old });
      assert.equal(legacy.win.__applyUpdateManifest(clone(manifest)).length, 0);
      const next = clone(manifest);
      next.modules[key].count += 2;
      next.modules[key].hash = "after-legacy";
      assert.equal(legacy.win.__applyUpdateManifest(next)[0].delta, 2);
    }

    const zero = clone(manifest.modules);
    zero[key].count = 0;
    const two = clone(manifest.modules);
    two[key].count = 2;
    two[key].hash = "from-zero";
    assert.equal(r.win.__diffUpdateModules(zero, two)[0].delta, 2);
  });
}

test("first manifest initializes all static modules silently when no baseline exists", () => {
  const r = runtime();
  // Recreate the notice with an empty embedded baseline.
  const first = runtime({ base: {} });
  assert.equal(first.win.__applyUpdateManifest(clone(manifest)).length, 0);
  assert.equal(first.visible(), false);
  assert.equal(r.win.__diffUpdateModules(null, manifest.modules).length, 0);
  const next = clone(manifest);
  for (const key of STATIC) {
    next.modules[key].count += 2;
    next.modules[key].hash += "-next";
  }
  assert.deepEqual(Array.from(first.win.__applyUpdateManifest(next), (e) => e.delta), STATIC.map(() => 2));
});

for (const key of DYNAMIC) {
  const storageKey = key === "steady_good" ? SK : EK;

  test(key + ": first fetch saves count silently and persists subsequent baselines", async () => {
    const r = runtime({ count: 62 });
    await r.poll(key, false);
    assert.equal(r.visible(), false);
    assert.equal(r.stored(storageKey).count, 62);

    r.reloadMemory();
    r.setDynamic(key, 64, 2);
    await r.poll(key);
    assert.match(r.row(key), /新增 2 /);
    assert.equal(r.stored(storageKey).count, 62, "unseen update keeps previous baseline");

    r.setDynamic(key, 65, 3);
    await r.poll(key);
    assert.match(r.row(key), /新增 3 /);
    r.dismiss();
    assert.equal(r.stored(storageKey).count, 65);

    r.clearVisible();
    await r.poll(key);
    assert.equal(r.visible(), false);
  });

  test(key + ": legacy baseline without a valid count is silently replaced", async () => {
    for (const invalid of [undefined, null, "", -1, "bad"]) {
      const legacy = key === "steady_good"
        ? { updatedAtMs: 1, latestId: "SEED-20261224-001" }
        : { fingerprint: "old" };
      if (invalid !== undefined) legacy.count = invalid;
      const r = runtime({ count: 62, storage: { [storageKey]: legacy } });
      await r.poll(key);
      assert.equal(r.visible(), false);
      assert.equal(r.stored(storageKey).count, 62);
      r.setDynamic(key, 64, 2);
      await r.poll(key);
      assert.match(r.row(key), /新增 2 /);
      assert.doesNotMatch(r.row(key), /新增 6[24]/);
    }
  });

  test(key + ": unchanged and decreased counts never report new items", async () => {
    const r = runtime({ count: 10 });
    await r.poll(key, true);
    await r.poll(key);
    assert.equal(r.visible(), false);

    r.setDynamic(key, 10, 2);
    await r.poll(key);
    assert.match(r.row(key), /内容已更新/);
    assert.doesNotMatch(r.row(key), /新增/);
    r.dismiss();

    r.setDynamic(key, 7, 3);
    await r.poll(key);
    assert.doesNotMatch(r.row(key), /新增/);
    assert.equal(r.stored(storageKey).count, 7);
    r.dismiss();

    r.setDynamic(key, 9, 4);
    await r.poll(key);
    assert.match(r.row(key), /新增 2 /);
  });

  test(key + ": recorded zero is a valid baseline", async () => {
    const r = runtime({ count: 0 });
    await r.poll(key);
    assert.equal(r.stored(storageKey).count, 0);
    r.reloadMemory();
    r.setDynamic(key, 2, 2);
    await r.poll(key);
    assert.match(r.row(key), /新增 2 /);
  });

  test(key + ": direct dynamic report without previous count is silent", () => {
    const r = runtime();
    const meta = key === "steady_good" ? steady(62) : { count: 62, fingerprint: "62:x" };
    if (key === "steady_good") r.win.__showSteadyUpdateNotice(meta, null);
    else r.win.__reportDynamicModuleUpdate(key, { count: 62, meta });
    assert.equal(r.visible(), false);
    assert.equal(r.stored(storageKey).count, 62);
  });
}

test("稳中向好 detects count increases even when timestamps do not change", async () => {
  const r = runtime({ count: 10 });
  await r.poll("steady_good", true);
  r.server.steady = Object.assign({}, r.server.steady, { count: 12 });
  await r.poll("steady_good");
  assert.match(r.row("steady_good"), /新增 2 /);
});

test("稳中向好 loading the list records its count", async () => {
  const r = runtime({ count: 62 });
  await r.ctx.loadSteadyList(true);
  assert.equal(r.stored(SK).count, 62);
  r.setDynamic("steady_good", 64, 2);
  await r.poll("steady_good");
  assert.match(r.row("steady_good"), /新增 2 .*SG-064/);
});

test("稳中向好 popup uses authoritative SG codes and never exposes internal IDs", async () => {
  const r = runtime({ count: 60 });
  await r.poll("steady_good", true);
  r.setDynamic("steady_good", 62, 2);
  r.server.mappedCode = "SG-058";
  await r.poll("steady_good");
  assert.match(r.row("steady_good"), /新增 2 条线索 · 最新 ?SG-058/);
  assert.doesNotMatch(r.row("steady_good"), /SEED-/);
  const calls = r.server.calls.filter((x) => x === "steadySeedsApi:list").length;
  await r.poll("steady_good");
  assert.equal(r.server.calls.filter((x) => x === "steadySeedsApi:list").length, calls);

  const cases = [
    [{ count: 12, latestId: "SEED-20261230-099", latestSgCode: "SG-012" }, "SG-012"],
    [{ count: 12, latestId: "SEED-20261230-012" }, "SG-012"],
    [{ count: 12, latestId: "sg-12" }, "SG-012"],
    [{ count: 12, latestId: "SG-1234" }, "SG-1234"],
    [{ count: 12, latestId: "SEED-unknown" }, ""],
    [{ count: 12, latestId: "internal" }, ""]
  ];
  for (const [meta, expected] of cases) {
    const t = runtime();
    t.win.__showSteadyUpdateNotice(meta, { count: 10 });
    const text = t.row("steady_good");
    assert.match(text, /新增 2 /);
    assert.doesNotMatch(text, /SEED-|internal/);
    if (expected) assert.ok(text.includes("最新" + expected), text);
    else assert.doesNotMatch(text, /最新/);
  }

  const fallback = runtime({ count: 10 });
  await fallback.poll("steady_good", true);
  fallback.setDynamic("steady_good", 12, 2);
  fallback.server.listFails = true;
  await fallback.poll("steady_good");
  assert.match(fallback.row("steady_good"), /SG-012/);
  assert.doesNotMatch(fallback.row("steady_good"), /SEED-/);

  const other = clone(manifest.modules);
  other.risk_main.hash = "changed";
  other.risk_main.count += 1;
  other.risk_main.latestId = "SEED-20261230-001";
  assert.equal(r.win.__diffUpdateModules(manifest.modules, other)[0].latestId, "");
});

test("Storm Eye list platform groups wrap toward the timestamp on desktop and mobile", () => {
  for (const file of ["src/template.html", "index.html"]) {
    const text = read(file);
    assert.match(text, /@media \(min-width: 801px\)\s*\{\s*\.wb \.a-row\[data-se-open\]\s*\{\s*grid-template-columns:\s*118px minmax\(0, 1fr\) 240px;/);
    assert.match(text, /\.wb \.a-row\[data-se-open\] \.r \.pcaps\s*\{[^}]*flex-wrap:\s*wrap;[^}]*justify-content:\s*flex-end;[^}]*align-content:\s*flex-start;[^}]*gap:\s*7px 6px;/);
    assert.match(text, /\.wb \.a-row\[data-se-open\] \.t\s*\{[^}]*text-align:\s*justify;[^}]*text-justify:\s*inter-ideograph;[^}]*text-align-last:\s*auto;[^}]*line-break:\s*strict;/);
    assert.match(text, /\.wb \.a-row \.r \.pcaps\s*\{[^}]*flex-wrap:\s*wrap;[^}]*justify-content:\s*flex-end;[^}]*width:\s*100%;/);
    assert.match(text, /@media \(max-width: 800px\)\s*\{\s*\.wb \.a-row \.r \.pcaps\s*\{\s*justify-content:\s*flex-start;/);
  }
});
