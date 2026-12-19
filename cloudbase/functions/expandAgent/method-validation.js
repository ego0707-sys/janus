"use strict";

// Compare what two frozen procedures can substantiate from the *same* checked
// evidence. This is a paired replay of evidence requirements, not a claim
// about search recall, model performance or the cost of running a second arm.
// The caller supplies only deduplicated, time-bounded server observations and
// a closed vocabulary of proof labels. Nothing here reads user material.
const contains=(have,required)=>required.every(step=>have.includes(step));

function compare(events,trial) {
  const {baseline,candidate,frozen}=trial;
  let held=0,baselineHits=0,candidateHits=0,gained=0,lost=0,rejected=0,latest=false;
  for (const event of events) {
    if (event.started<=frozen) continue;
    held++;
    const before=event.pass && contains(event.steps,baseline);
    const after=event.pass && contains(event.steps,candidate);
    if (before) baselineHits++;
    if (after) candidateHits++;
    if (!event.pass) rejected++;
    // Every challenger retains all of its predecessor's obligations. A gain
    // means an additional verified check on one independent case, not another
    // discovery. A longer unsupported checklist earns no credit.
    if (after && candidate.length>baseline.length) gained++;
    if (before && !after) lost++;
    latest=after;
  }
  const accepted=latest && gained>=2 && candidateHits*4>=held*3 && lost===0;
  return {design:"paired_evidence_v1",baseline,candidate,held,baselineHits,candidateHits,
    gained,lost,rejected,decision:accepted?"promote":lost || held>=2?"retain":"await"};
}

// Look at the available prefix only. Freeze ONE challenger before opening
// its holdout. Never use a successful holdout to shop among subsets, combine
// two paths that did not co-occur or remove a check required by the incumbent.
function freeze(prior,event,baseline) {
  if (!event.pass || !contains(event.steps,baseline)) return;
  let trial;
  for (const older of prior) {
    if (!older.pass || !contains(older.steps,baseline)) continue;
    const candidate=event.steps.filter(s=>older.steps.includes(s));
    if (candidate.length<=(trial?.candidate || baseline).length) continue;
    trial={baseline,candidate,frozen:Math.max(older.observed,event.observed)};
  }
  return trial;
}

// Replay in observation order so expiry and corrected feedback have exactly
// the same effect as removing or amending the original observation. Each
// active revision keeps its frozen predecessor for a deterministic rollback.
function validateSteps(cycle,ordered) {
  const history=[],active=[];
  let pending,validation,trainingFloor=-Infinity;
  for (const raw of cycle) {
    const event={steps:ordered(raw.steps),pass:raw.pass===true,started:raw.started,observed:raw.observed};
    const sample=[...history,event];
    let decided=false;
    while (active.length) {
      const result=compare(sample,active.at(-1));
      if (result.decision==="promote") break;
      validation={...result,decision:"rollback"};
      active.pop();
      trainingFloor=event.observed;
      decided=true;
      pending=undefined;
    }
    if (pending && event.started>pending.frozen) {
      validation=compare(sample,pending);
      if (validation.decision==="promote") {
        active.push(pending);
        trainingFloor=event.observed;
        decided=true;
        pending=undefined;
      } else if (validation.lost) {
        // This path lost a previously supported check. Keep the incumbent.
        // A replacement cannot train on the discarded path's original pair.
        trainingFloor=pending.frozen;
        decided=true;
        pending=undefined;
      }
    }
    if (!pending && !decided && event.started>trainingFloor) {
      pending=freeze(history.filter(e=>e.started>trainingFloor),event,active.at(-1)?.candidate || []);
      if (pending) validation=compare(sample,pending);
    }
    history.push(event);
  }
  return {steps:active.at(-1)?.candidate || [],validation};
}

module.exports={validateSteps};
