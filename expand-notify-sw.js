"use strict";

// Notifications only. This worker never handles site requests, caches pages,
// reads login state or accepts a navigation URL from a notification.
const home = new URL("./", self.location.href);
const index = new URL("index.html", home);
const name = "expand-notify-v1:" + home.pathname;
const binding = new URL(".expand-notify-device", home).href;
const tag = "expand-login:" + home.pathname;
const token = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const shape = (value, fields) => !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));

function appWindow(client) {
  if (client?.type !== "window" || client.frameType === "nested") return false;
  try {
    const url = new URL(client.url);
    return url.origin === home.origin && !url.username && !url.password &&
      (url.pathname === home.pathname || url.pathname === index.pathname);
  } catch { return false; }
}

function valid(data) {
  return shape(data, ["type","id","deviceId","expiresAtMs"]) && data.type === "expandLogin" &&
    token(data.id) && token(data.deviceId) && Number.isSafeInteger(data.expiresAtMs) &&
    data.expiresAtMs > Date.now() && data.expiresAtMs <= Date.now() + 15 * 60 * 1000;
}

// Serialize device changes with notification delivery. Only the current
// opaque device ID survives a worker restart. Missing storage fails closed.
let queue = Promise.resolve();
function run(event, operation) {
  queue = queue.then(operation).catch(() => false);
  event.waitUntil(queue);
}

async function current(cache) {
  const response = await cache.match(binding);
  return response ? response.text() : null;
}

async function bound(data) {
  if (!valid(data)) return false;
  const deviceId = await current(await caches.open(name));
  return data.deviceId === deviceId && valid(data);
}

async function update(message) {
  const cache = await caches.open(name);
  const old = await current(cache);
  const bind = message.type === "expand-bind";
  if (bind && old === message.deviceId) return true;
  // A stale tab must not sign out a newly bound device.
  if (!bind && old && old !== message.deviceId) return false;
  await cache.delete(binding);
  const active = await self.registration.getNotifications({tag});
  for (const notification of active) if (notification.tag === tag) notification.close();
  if (bind) await cache.put(binding, new Response(message.deviceId));
  return true;
}

self.addEventListener("message", event => {
  const message = event.data;
  if (!appWindow(event.source) || !shape(message, ["type","deviceId"]) ||
      !["expand-bind","expand-clear"].includes(message.type) || !token(message.deviceId)) return;
  run(event, async () => {
    const ok = await update(message).catch(() => false);
    event.ports?.[0]?.postMessage({ok});
  });
});

self.addEventListener("push", event => {
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (!valid(data)) return;
  run(event, async () => {
    if (!await bound(data)) return;
    await self.registration.showNotification("站内核查等你确认", {
      body:"在红孩子查看登录请求，可继续或跳过",
      icon:new URL("expand-icon-192.png",home).href,
      tag, renotify:false, data
    });
  });
});

self.addEventListener("notificationclick", event => {
  const notification = event.notification;
  if (notification.tag !== tag) return;
  notification.close();
  const data = notification.data;
  if (!valid(data)) return;
  run(event, async () => {
    if (!await bound(data)) return;
    const windows = await self.clients.matchAll({type:"window", includeUncontrolled:true});
    const client = windows.find(appWindow);
    if (!valid(data)) return;
    if (client) {
      const focused = await client.focus();
      if (appWindow(focused) && valid(data)) focused.postMessage({type:"expand-open",id:data.id});
    } else {
      await self.clients.openWindow(new URL("#expand?handoff="+data.id, home).href);
    }
  });
});
