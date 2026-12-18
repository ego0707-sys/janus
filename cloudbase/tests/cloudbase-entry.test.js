"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

test("the installed CloudBase SDK loads inside a clean function process and reads trusted SCF identity", () => {
  // The SDK starts a background refresh timer. Exit after these local, read-only
  // checks, before any network activity. No credentials are inherited.
  const source = `
    const { main } = require("./index");
    (async () => {
      const runtime = { TCB_ENV:"janus-local-test", TCB_UUID:"member", TCB_ISANONYMOUS_USER:"false" };
      const cap = { action:"capabilities" };
      const result = await main(cap, { environment:JSON.stringify(runtime) });
      const decoded = await main(cap, { environment:runtime });
      const anonymous = await main(cap, { environment:{...runtime, TCB_ISANONYMOUS_USER:"true"} });
      const fake = await main({ ...cap, TCB_UUID:"member" }, { environment:{ TCB_ENV:"janus-local-test" } });
      process.stdout.write(JSON.stringify([result, decoded, anonymous, fake]), () => process.exit(0));
    })();
  `;
  const reply = execFileSync(process.execPath, ["-e",source], {
    cwd:path.join(__dirname,"../functions/expandAgent"), encoding:"utf8", timeout:10000,
    env:{ TCB_ENV:"janus-local-test", SCF_NAMESPACE:"janus-local-test", TCB_CONTEXT_KEYS:"TCB_ENV" }
  });
  const result = { ok:true, version:"expand-v1", browserFollowup:false, stationReview:false, models:[], web:false, searchMode:"auto",
    modelOptions:["GPT","Grok","DeepSeek"].map(label => ({
      id:label.toLowerCase(), label, enabled:false, vision:true, web:true
    })) };
  const denied = { ok:false, error:"auth" };
  assert.deepEqual(JSON.parse(reply),[result,result,denied,denied]);
});
