"use strict";

const {createECDH, ECDH, randomBytes} = require("node:crypto");
const {Agent} = require("node:https");
const webPush = require("web-push");
const {read, hash, isId} = require("./store");

const subject = "https://ego0707-sys.github.io/janus/";
const invalid = {ok:false,error:"invalid"};
const unavailable = {ok:false,error:"unavailable",available:false,enabled:false};
const ref = (db,id) => db.collection("expand_quota").doc("push_" + id);
const ownerOf = uid => hash("push-owner",uid);
const indexes = item => [hash("push-device",item.deviceId), hash("push-endpoint",item.subscription.endpoint)];
const devices = async (db,owner) => (await read(ref(db,owner)))?.devices || [];
const token = (text,size) => typeof text === "string" && text.length === Math.ceil(size*4/3) &&
  Buffer.from(text,"base64url").toString("base64url") === text;

// Match the raw endpoint, before URL parsing can normalize ports, dots, or escapes.
// web-push posts directly over HTTPS and does not follow redirects.
const allowed = [
  /^https:\/\/web\.push\.apple\.com\/[A-Za-z0-9_-]{16,1024}$/,
  /^https:\/\/fcm\.googleapis\.com\/(?:fcm\/send|wp)\/[A-Za-z0-9_:-]{16,1024}$/,
  /^https:\/\/updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/[A-Za-z0-9_-]{16,1024}={0,2}$/
];

function subscription(value,at) {
  const {endpoint,expirationTime=null,keys} = value || {};
  const {p256dh,auth} = keys || {};
  if (typeof endpoint !== "string" || endpoint.length > 1100 || !allowed.some(re => re.test(endpoint)) ||
      (expirationTime !== null && (!Number.isSafeInteger(expirationTime) || expirationTime <= at)) ||
      !token(auth,16) || !token(p256dh,65)) return null;
  try {
    // Validate the uncompressed P-256 point, not just its length.
    if (ECDH.convertKey(p256dh,"prime256v1","base64url","base64url","uncompressed") !== p256dh) return null;
    return {endpoint,expirationTime,keys:{p256dh,auth}};
  } catch { return null; }
}

function validatePair({publicKey,privateKey}) {
  if (token(privateKey,32) && token(publicKey,65)) {
    const curve = createECDH("prime256v1");
    curve.setPrivateKey(privateKey,"base64url");
    if (curve.getPublicKey("base64url") === publicKey) return {publicKey,privateKey};
  }
  throw new Error("invalid VAPID configuration");
}

function createPush({db,env=process.env,now=Date.now,sendNotification=webPush.sendNotification,timeoutMs=2000}) {
  async function vapid() {
    const {EXPAND_VAPID_PUBLIC_KEY:publicKey,EXPAND_VAPID_PRIVATE_KEY:privateKey} = env;
    if (publicKey || privateKey) return validatePair({publicKey,privateKey});
    const id = hash("push-vapid",subject);
    const current = await read(ref(db,id));
    if (current) return validatePair(current);
    return db.runTransaction(async tx => {
      const doc = ref(tx,id), existing = await read(doc);
      if (existing) return validatePair(existing);
      const keys = validatePair(webPush.generateVAPIDKeys());
      await doc.set(keys);
      return keys;
    });
  }

  // Both the local ID and the browser endpoint can change independently.
  // Move their previous bindings and evict the oldest device atomically.
  async function change(owner,{add,drop}) {
    await db.runTransaction(async tx => {
      const owners = new Set([owner]), fresh = new Set(add ? indexes(add) : []);
      for (const id of fresh) {
        const link = await read(ref(tx,id));
        if (isId(link?.owner)) owners.add(link.owner);
      }
      const updates = new Map(), obsolete = new Set();
      for (const key of owners) {
        const previous = await devices(tx,key);
        const next = previous.filter(item => {
          if (add) return !indexes(item).some(id => fresh.has(id)) && subscription(item.subscription,now());
          return !drop(item);
        });
        if (add && key === owner) {
          next.unshift(add);
          next.splice(3);
        }
        for (const item of previous) {
          if (!next.includes(item)) for (const id of indexes(item)) obsolete.add(id);
        }
        if ((add && key === owner) || previous.length !== next.length) updates.set(key,next);
      }
      for (const [key,list] of updates) await ref(tx,key).set({devices:list});
      for (const id of obsolete) {
        if (fresh.has(id)) continue;
        const link = ref(tx,id);
        if (link.remove) await link.remove();
        else await link.set({revoked:true});
      }
      for (const id of fresh) await ref(tx,id).set({owner});
    });
  }

  async function dispatch(uid,event) {
    if (!uid) return {ok:false,error:"auth"};
    const {action,deviceId} = event || {};
    if (!["pushInfo","pushSubscribe","pushUnsubscribe"].includes(action) ||
        (!isId(deviceId) && !(action === "pushInfo" && deviceId === undefined))) return invalid;
    const owner = ownerOf(uid);
    try {
      if (action === "pushUnsubscribe") {
        // Even a broken key configuration must not block revocation.
        await change(owner,{drop:item => item.deviceId === deviceId});
        const keys = await vapid().catch(() => null);
        return {ok:true,available:!!keys,enabled:false,publicKey:keys?.publicKey || ""};
      }
      const sub = action === "pushSubscribe" && subscription(event.subscription,now());
      if (action === "pushSubscribe" && !sub) return invalid;
      const {publicKey} = await vapid();
      if (action === "pushSubscribe") {
        if (event.publicKey !== publicKey) return invalid;
        const add = {deviceId,publicKey,subscription:sub,revision:randomBytes(16).toString("hex")};
        await change(owner,{add});
        return {ok:true,available:true,enabled:true,publicKey};
      }
      const list = deviceId ? await devices(db,owner) : [];
      const enabled = list.some(item => item.deviceId === deviceId && item.publicKey === publicKey &&
        subscription(item.subscription,now()));
      return {ok:true,available:true,enabled,publicKey};
    } catch { return unavailable; }
  }

  async function deliver(sub,data,keys) {
    const left = data.expiresAtMs - now();
    if (left <= 0) return 0;
    const timeout = Math.min(timeoutMs,left), agent = new Agent();
    let timer;
    try {
      // Socket inactivity alone does not bound DNS or a slow response.
      const result = await Promise.race([
        sendNotification(sub,JSON.stringify(data),{agent,timeout,urgency:"high",
          TTL:Math.floor(left/1000),vapidDetails:{subject,...keys}}),
        new Promise(resolve => { timer = setTimeout(() => resolve(null),timeout); })
      ]);
      return result?.statusCode || 0;
    } catch (error) {
      // Provider exceptions may contain a full endpoint and response body.
      return error?.statusCode || 0;
    } finally {
      clearTimeout(timer);
      agent.destroy();
    }
  }

  async function notify(uid,ticket) {
    const {id,expiresAtMs} = ticket || {};
    let sent = 0;
    if (!uid || !isId(id) || !Number.isSafeInteger(expiresAtMs) ||
        expiresAtMs <= now() || expiresAtMs > now() + 15*60000) return {sent};
    const owner = ownerOf(uid);
    try {
      const list = await devices(db,owner);
      if (!list.length) return {sent};
      const keys = await vapid(), expired = new Set();
      await Promise.all(list.slice(0,3).map(async item => {
        const sub = subscription(item.subscription,now());
        if (!sub || !isId(item.deviceId) || item.publicKey !== keys.publicKey) {
          expired.add(item.revision);
          return;
        }
        const status = await deliver(sub,{type:"expandLogin",id,expiresAtMs,deviceId:item.deviceId},keys);
        if (status >= 200 && status < 300) sent++;
        if (status === 404 || status === 410) expired.add(item.revision);
      }));
      // A late 410 must not remove a replacement subscription.
      if (expired.size) await change(owner,{drop:item => expired.has(item.revision)});
    } catch {
      // The in-app handoff stays usable without push.
    }
    return {sent};
  }
  return {dispatch,notify};
}

module.exports = {createPush};
