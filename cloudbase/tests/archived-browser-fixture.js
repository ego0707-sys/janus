"use strict";

// Offline compatibility harness for the stored data format. Never bundled with expandAgent.
const {service}=require("../functions/expandAgent");
const {followupText}=require("../functions/expandAgent/browser");
const {readStation,stationReply}=require("../functions/expandAgent/station");
const {createPush}=require("../functions/expandAgent/push");

exports.service=options=>service({...options,archiveFixture:params=>{
  let cached;
  const push=()=>cached ||= createPush(params);
  return {
    notify:options.notifyHandoff || ((uid,ticket)=>push().notify(uid,ticket)),
    stationReply,
    dispatch(store,uid,event) {
      if (event.action==="saveBrowserReport") return store.saveBrowserReport(uid,event);
      if (/^handoff(Open|Peek|Decide|Poll|Cancel|Transfer|Take)$/.test(event.action)) return store.handoff(uid,event);
      if (/^push(Info|Subscribe|Unsubscribe)$/.test(event.action)) return push().dispatch(uid,event);
    },
    prepare(input,event) {
      if (event.useBrowserReport!==undefined && typeof event.useBrowserReport!=="boolean") return false;
      if (event.useBrowserReport) {
        if (!input.web || !input.autoSearch || !input.continueRunId || input.sourceIndex!==-1 ||
            input.images.length || input.clueIds.length || input.text!==followupText) return false;
        input.useBrowserReport=true;
      }
      if (event.stationReview!==undefined) {
        input.stationReview=readStation(input,event.stationReview);
        if (!input.stationReview) return false;
      }
      return true;
    }
  };
}});
