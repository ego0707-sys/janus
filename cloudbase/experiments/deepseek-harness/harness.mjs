import { openVariants } from '../../functions/expandAgent/discovery.js';
import { Context } from '@deepseek-ai/cordis';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import SessionProjections from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import { ToolCallId } from '@deepseek-ai/dsh-llm';

const ordinary = Object.freeze({plan:1,search:5,inspect:8,assess:3});
const expanded = Object.freeze({...ordinary,search:8,inspect:12});
export const budgetFor = input => input && openVariants(input) ? expanded : ordinary;
const params = {
  plan:{},
  search:{query:{type:'string'},round:{type:'integer'}},
  inspect:{url:{type:'string'},requireImages:{type:'boolean'}},
  assess:{round:{type:'integer'}}
};

// One Cordis root per job, no persistent session backend, shell or file plugins.
// The engine owns materials, evidence and credentials. Only the public action
// and its per-call ID enter the native registry. A model cannot mint a call.
export async function createHarness(handlers, {signal,web,input}) {
  const budget = budgetFor(input);
  const ctx = new Context(), pending = new Map(), stats = {};
  let sequence = 0;
  try {
    for (const plugin of [SessionData,SessionProjections,SystemPrompt,Tools,NativeRegistry]) {
      await ctx.plugin(plugin);
    }
    await ctx.plugin({name:'janus-expand',inject:['tools'],apply(scope) {
      scope.tools.guard(exec => {
        const job = pending.get(exec.callId);
        if (!job || job.used || job.name !== exec.name) return 'Unbound call';
        if (!web && job.name !== 'plan') return 'Offline';
        if (stats[job.name] >= budget[job.name]) return 'Run budget exhausted';
        job.used = true;
        stats[job.name]++;
      });
      for (const [name, properties] of Object.entries(params)) {
        stats[name] = 0;
        scope.tools.register({
          name, description:'Janus expansion: ' + name, host:'independent',
          parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false},
          output:{schema:{type:'object',additionalProperties:true},render:() => [{type:'text',text:name + ' completed'}]},
          async execute(args,exec) {
            const job = pending.get(exec.callId);
            exec.signal.throwIfAborted();
            try {
              const value = await handlers[name]({...job.context,...args});
              // Canonical output crosses the official JSON snapshot and validation layer.
              return JSON.parse(JSON.stringify(value));
            } catch (error) {
              // Preserve local failure codes without passing provider errors to event logs.
              job.error = error;
              return {status:'failed'};
            }
          }
        });
      }
    }});
    const names = ctx.tools.getAll().map(tool => tool.name);
    if (names.length !== 4 || names.some(n => !Object.hasOwn(params,n))) throw Error('Unexpected registry');
    async function dispatch(name, context) {
      signal.throwIfAborted();
      const id = ToolCallId('expand-' + (++sequence));
      const args = Object.fromEntries(Object.keys(params[name]).map(k => [k,context[k]]));
      if (name === 'inspect') args.requireImages = !!args.requireImages;
      const job = {name,context};
      pending.set(id,job);
      try {
        const call = {type:'tool-call',id,name,arguments:JSON.stringify(args)};
        const batch = await ctx.tools.execute({calls:[call],signal});
        const entry = batch.results[0];
        if (job.error) throw job.error;
        if (entry?.callId !== id || entry.result.isError || !job.used) throw Error('Harness denied ' + name);
        return entry.result.value;
      } finally {
        pending.delete(id);
      }
    }
    return {
      tools:Object.fromEntries(names.map(name => [name, context => dispatch(name,context)])),
      stats, dispose:() => ctx.fiber.dispose()
    };
  } catch (error) {
    await ctx.fiber.dispose();
    throw error;
  }
}
