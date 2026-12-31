"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.join(__dirname,"..","..");

function extract(html,name){
  const re=new RegExp("\\n    ((?:async )?function "+name+"\\([\\s\\S]*?\\n    })");
  const m=html.match(re);
  assert.ok(m,"missing function "+name);
  return m[1];
}
function css(html,selector){
  const start=html.indexOf("\n    "+selector+" {");
  assert.ok(start>=0,"missing CSS "+selector);
  const a=html.indexOf("{",start)+1;
  return html.slice(a,html.indexOf("}",a));
}

function fixture(file="src/template.html"){
  const html=fs.readFileSync(path.join(root,file),"utf8");
  const elements={};
  function element(){
    return {
      innerHTML:"",className:"",dataset:{},listeners:{},nextElementSibling:null,scrolls:[],
      addEventListener(type,fn){this.listeners[type]=fn;},
      querySelectorAll(){return [];},
      querySelector(){return this;},
      scrollIntoView(o){this.scrolls.push(o);},
      insertAdjacentHTML(pos,value){
        assert.equal(pos,"afterend");
        const n=element();n.innerHTML=value;
        n.classList={contains:c=>c==="catalog-pagination"};
        n.remove=()=>{this.nextElementSibling=null;};
        this.nextElementSibling=n;
      }
    };
  }
  elements["clue-list"]=element();
  elements["steady-panel"]=element();
  const boxes={
    ".platform-filters-wrap":element(),
    ".time-filters-wrap":element(),
    ".risk-filters":element()
  };
  const make=n=>Array.from({length:n},(_,i)=>({
    id:i+1,title:"条目"+(i+1),keywords:i===0?[]:["共同词"],
    platform:i%2?"抖音":"微博",domainTags:i%2?["民生"]:["涉政"],
    discoveredAt:i<30?"2026-12-31 09:00":"2026-12-01 09:00"
  }));
  const rows={risk_main:make(47),overseas:make(41)};
  const ctx={
    MOD_MAIN:"risk_main",MOD_OVER:"overseas",MOD_STEADY:"steady_good",
    catalogPath:"risk_main",query:"",riskFilter:"all",timeFilter:"all",platformFilter:"all",
    customStart:"",customEnd:"",composing:false,pendingHighlight:null,listPlaceToken:0,
    currentUser:{uid:"test",anonymous:false},
    steadyState:{items:make(96),loaded:true,loading:false,error:"",unauthorized:false},
    document:{getElementById:id=>elements[id]||null},
    window:{matchMedia:()=>({matches:false})},
    writeSteadyBaseline(){},syncFilterChrome(){},ensureCustomDates(){},steadySyncTabAndStatus(){},
    esc:s=>String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"),
    steadyGuestHtml:()=>"此栏目仅对已登录团队成员开放",
    steadyCodeFor:(item,index)=> "SG-"+String(item.id||index+1).padStart(3,"0"),
    steadyValidImages:()=>[],steadyPlatformText:()=>"",steadySourceLinksHtml:()=>"",steadyPromotedHtml:()=>"",
    STEADY_COPY_SVG:"<svg></svg>",
    sortSteadyItems:items=>items,
    listRowsHtml:items=>items.map(x=>'<div class="row" data-id="'+x.id+'"></div>').join(""),
    inTimeRange:(c,filter)=>filter==="today"?String(c.foundAt).startsWith("12月31日"):true
  };
  ctx.filteredClues=()=>rows[ctx.catalogPath].filter(x=>
    (!ctx.query||String(x.id).includes(ctx.query)) &&
    (ctx.riskFilter==="all"||x.domainTags.includes(ctx.riskFilter)) &&
    (ctx.platformFilter==="all"||x.platform===ctx.platformFilter)
  );
  vm.createContext(ctx);
  const start=html.indexOf("    // ===== v2.12.0 线索列表分页 START =====");
  const end=html.indexOf("    // ===== v2.12.0 线索列表分页 END =====");
  assert.ok(start>=0&&end>start);
  const a=html.indexOf("    const steadyFilters =");
  const b=html.indexOf("    function renderSteadyPanel() {",a);
  assert.ok(a>=0&&b>a);
  const names=["isSteadyLoggedIn","steadyCardHtml","renderSteadyPanel","loadSteadyList","refreshList","rememberListPlace","bindSearch","bindPlatformFilters","bindTimeFilters","selectTimeFilter","bindFilters","setCatalogPath"];
  // setCatalogPath is only used through its state helpers below; avoid extracting unrelated dependencies.
  vm.runInContext(html.slice(start,end)+"\n"+html.slice(a,b)+"\n"+names.filter(n=>n!=="setCatalogPath").map(n=>extract(html,n)).join("\n"),ctx);
  const rootEl={querySelector:s=>boxes[s]||null};
  const search=element();
  ctx.bindSearch(search);ctx.bindPlatformFilters(rootEl);ctx.bindTimeFilters(rootEl);ctx.bindFilters(rootEl);
  function clickFilter(type,value){
    const box=boxes[type==="risk"?".risk-filters":"."+type+"-filters-wrap"];
    const attr="data-"+type+"-filter";
    const btn={getAttribute:()=>value};
    const target={closest:s=>s==="["+attr+"]"?btn:null};
    box.listeners.click({target});
  }
  const run=code=>vm.runInContext(code,ctx);
  const page=m=>run("catalogPagination["+JSON.stringify(m||ctx.catalogPath)+"].page");
  return {ctx,run,page,elements,boxes,rows,search,clickFilter,html};
}
const plain=x=>JSON.parse(JSON.stringify(x));

test("v2.12.0 splits filtered lists into pages of 20 and clamps after data shrinks",()=>{
  const {run,page}=fixture();
  assert.deepEqual(plain(run("catalogPageSlice(MOD_MAIN,Array.from({length:47},(_,i)=>i+1)).items")),Array.from({length:20},(_,i)=>i+1));
  run("catalogPagination[MOD_MAIN].page=2");
  let p=plain(run("catalogPageSlice(MOD_MAIN,Array.from({length:47},(_,i)=>i+1))"));
  assert.equal(p.items.length,20);assert.equal(p.items[0],21);assert.equal(p.items[19],40);
  run("catalogPagination[MOD_MAIN].page=3");
  p=plain(run("catalogPageSlice(MOD_MAIN,Array.from({length:47},(_,i)=>i+1))"));
  assert.deepEqual(p.items,[41,42,43,44,45,46,47]);
  run("catalogPageSlice(MOD_MAIN,Array.from({length:21},(_,i)=>i))");
  assert.equal(page(),2);
});

test("v2.12.0 keeps three catalog pages independent and scrolls smoothly to the list",()=>{
  const f=fixture();
  for(const [m,n] of [["risk_main",2],["overseas",3],["steady_good",5]]){
    f.ctx.catalogPath=m;
    assert.equal(f.run("changeCatalogPage("+JSON.stringify(m)+","+n+")"),true);
    const list=f.elements[m==="steady_good"?"steady-panel":"clue-list"];
    assert.equal(list.scrolls.at(-1).behavior,"smooth");
    assert.equal(list.scrolls.at(-1).block,"start");
  }
  f.ctx.catalogPath="risk_main";f.run("refreshList()");
  assert.deepEqual([f.page("risk_main"),f.page("overseas"),f.page("steady_good")],[2,3,5]);
  assert.equal(f.run("changeCatalogPage(MOD_OVER,1)"),false);
  assert.equal(f.run("changeCatalogPage(MOD_MAIN,0)"),false);
  assert.equal(f.run("changeCatalogPage(MOD_MAIN,4)"),false);
});

test("v2.12.0 renders pagination controls and hides pagination for 20 or fewer results",()=>{
  const {run}=fixture();
  for(const n of [0,1,19,20])assert.equal(run("catalogPaginationHtml(MOD_MAIN,catalogPageSlice(MOD_MAIN,Array("+n+").fill(0)))"),"");
  run("resetCatalogPage(MOD_MAIN)");
  const first=run("catalogPaginationHtml(MOD_MAIN,catalogPageSlice(MOD_MAIN,Array(21).fill(0)))");
  assert.match(first,/class="cp-step cp-prev"[^>]* disabled/);
  assert.doesNotMatch(first,/class="cp-step cp-next"[^>]* disabled/);
  assert.match(first,/aria-current="page"/);
  assert.match(first.replace(/<[^>]+>/g,""),/第1\/2页·共21条/);
  run("catalogPagination[MOD_MAIN].page=2");
  const last=run("catalogPaginationHtml(MOD_MAIN,catalogPageSlice(MOD_MAIN,Array(21).fill(0)))");
  assert.match(last,/class="cp-step cp-next"[^>]* disabled/);
});

test("v2.12.0 abbreviates long page ranges while retaining first, current and last pages",()=>{
  const {run}=fixture();
  const nums=(c,n)=>plain(run("catalogPageNumbers("+c+","+n+")"));
  assert.deepEqual(nums(1,5),[1,2,3,4,5]);
  assert.deepEqual(nums(7,7),[1,2,3,4,5,6,7]);
  assert.deepEqual(nums(1,12),[1,2,3,4,"…",12]);
  assert.deepEqual(nums(6,12),[1,"…",5,6,7,"…",12]);
  assert.deepEqual(nums(12,12),[1,"…",9,10,11,12]);
  assert.deepEqual(nums(4,12),[1,2,3,4,5,"…",12]);
  for(let c=1;c<=30;c++){
    const a=nums(c,30);
    assert.equal(a[0],1);assert.equal(a.at(-1),30);assert.ok(a.includes(c));
    for(let i=1;i<a.length;i++)if(typeof a[i]==="number"&&typeof a[i-1]==="number")assert.equal(a[i],a[i-1]+1);
  }
});

test("v2.12.0 filter and search controls reset only the active public catalog",()=>{
  for(const m of ["risk_main","overseas"]){
    for(const type of ["risk","platform","time","search","composition","custom"]){
      const f=fixture();
      f.ctx.catalogPath=m;f.run("refreshList()");
      f.run("catalogPagination[MOD_MAIN].page=2;catalogPagination[MOD_OVER].page=2;catalogPagination[MOD_STEADY].page=3;");
      if(type==="risk")f.clickFilter("risk","民生");
      if(type==="platform")f.clickFilter("platform","抖音");
      if(type==="time")f.clickFilter("time","today");
      if(type==="search")f.search.listeners.input({target:{value:"1"}});
      if(type==="composition"){
        f.search.listeners.compositionstart();
        f.search.listeners.input({target:{value:"1"},isComposing:true});
        assert.equal(f.page(m),2);
        f.search.listeners.compositionend({target:{value:"1"}});
      }
      if(type==="custom"){
        const start={value:"2026-12-30"};
        f.boxes[".time-filters-wrap"].listeners.change({target:{closest:s=>s==="[data-time-start]"?start:null}});
      }
      assert.equal(f.page(m),1,m+" "+type);
      const other=m==="risk_main"?"overseas":"risk_main";
      assert.equal(f.page(other),2,m+" "+type+" other");
      assert.equal(f.page("steady_good"),3);
    }
  }
  const f=fixture();
  f.run("refreshList()");
  f.search.listeners.input({target:{value:"47"}});
  assert.equal(f.elements["clue-list"].nextElementSibling,null);
  f.search.listeners.input({target:{value:""}});
  assert.ok(f.elements["clue-list"].nextElementSibling);
  f.search.listeners.input({target:{value:""}});
  assert.equal(f.page(),1);
});

test("v2.12.0 restores each catalog platform selection across tab switches",()=>{
  const f=fixture();
  f.run("selectCatalogPlatformModule(MOD_MAIN);platformFilter='抖音';");
  assert.equal(f.run("platformFilter=selectCatalogPlatformModule(MOD_OVER)"),"all");
  f.run("platformFilter='微博'");
  assert.equal(f.run("platformFilter=selectCatalogPlatformModule(MOD_STEADY)"),"all");
  assert.equal(f.run("platformFilter=selectCatalogPlatformModule(MOD_MAIN)"),"抖音");
  assert.equal(f.run("platformFilter=selectCatalogPlatformModule(MOD_OVER)"),"微博");
});

test("v2.12.0 supports asynchronously loaded steady data, filtering, search and guest privacy",async()=>{
  const f=fixture();
  const items=f.ctx.steadyState.items;
  f.ctx.catalogPath="steady_good";
  f.ctx.steadyState.items=[];f.ctx.steadyState.loaded=false;
  f.ctx.callFn=async(name,args)=>{
    assert.equal(name,"steadySeedsApi");assert.equal(args.action,"list");
    return {items,meta:null};
  };
  const loading=f.run("loadSteadyList(false)");
  assert.match(f.elements["steady-panel"].innerHTML,/正在加载/);
  assert.doesNotMatch(f.elements["steady-panel"].innerHTML,/catalog-pagination/);
  await loading;
  const panel=f.elements["steady-panel"];
  assert.equal((panel.innerHTML.match(/<article /g)||[]).length,20);
  assert.match(panel.innerHTML,/data-pagination="steady_good"/);
  f.run("changeCatalogPage(MOD_STEADY,5)");
  assert.equal((panel.innerHTML.match(/<article /g)||[]).length,16);
  assert.match(panel.innerHTML,/data-steady-copy="81"/);
  await f.run("loadSteadyList(true)");
  assert.equal(f.page("steady_good"),5);
  for(const change of [{risk:"民生"},{platform:"抖音"},{time:"today"},{query:"共同词"},{sort:"oldest"}]){
    f.run("catalogPagination[MOD_STEADY].page=2");
    f.ctx.setSteadyFilters(change);
    assert.equal(f.page("steady_good"),1,JSON.stringify(change));
    f.run('setSteadyFilters({query:"",risk:"all",platform:"all",time:"all",start:"",end:"",sort:"default"})');
  }
  f.run('setSteadyFilters({time:"today"})');
  assert.equal(f.run("steadyFilteredEntries().length"),30);
  f.run('setSteadyFilters({time:"all",query:"SG-096"})');
  assert.equal((panel.innerHTML.match(/<article /g)||[]).length,1);
  assert.doesNotMatch(panel.innerHTML,/catalog-pagination/);
  f.ctx.currentUser=null;
  f.run("renderSteadyPanel()");
  assert.equal(panel.innerHTML,"此栏目仅对已登录团队成员开放");
  assert.equal(f.run("changeCatalogPage(MOD_STEADY,1)"),false);
});

for(const file of ["src/template.html","index.html"]){
  test("v2.12.0 option B renders independent wrapped keyword blocks: "+file,()=>{
    const f=fixture(file);
    const out=f.ctx.steadyCardHtml({id:21,title:"测试",keywords:["第一条","<第二条>","","第三条"]},21,96);
    assert.match(out,/<ol class="sg-kws"><li class="sg-kw">第一条<\/li><li class="sg-kw">&lt;第二条&gt;<\/li><li class="sg-kw">第三条<\/li><\/ol>/);
    assert.match(out,/<span class="sg-keys-label">核心梗词<\/span><ol/);
    assert.match(out,/<button type="button" class="sg-copy" data-steady-copy="21">/);
    assert.doesNotMatch(f.ctx.steadyCardHtml({id:1,keywords:[]},0,1),/class="sg-keys"/);
    const h=f.html;
    assert.match(css(h,".sg-keys"),/align-items:flex-start/);
    assert.match(css(h,".sg-keys"),/border-top:1px solid #DDE0E4/);
    assert.match(css(h,".sg-keys"),/background:transparent/);
    const list=css(h,".sg-kws");
    for(const d of ["display:flex","flex:1 1 auto","flex-wrap:wrap","align-items:stretch","justify-content:flex-start","gap:8px","min-width:0"])assert.ok(list.includes(d),d);
    const item=css(h,".sg-kw");
    for(const d of ["max-width:100%","white-space:normal","overflow-wrap:break-word","line-height:1.5","border-left:2px solid","text-align:left","background:#F1F3F5"])assert.ok(item.includes(d),d);
    assert.match(css(h,".sg-copy"),/background:#fff/);
    assert.match(css(h,".sg-copy"),/color:#8B1E1E/);
    assert.match(css(h,".sg-keys-label"),/align-self:flex-start/);
    assert.match(css(h,".sg-copy"),/align-self:flex-start/);
    assert.match(h,/@media \(max-width:720px\) \{\s*\.sg-keys \{\s*display:grid;/);
    assert.match(css(h,".catalog-pagination .cp-num"),/font-variant-numeric:tabular-nums/);
  });
}

test("v2.12.0 pagination is limited to the two public catalogs and steady catalog",()=>{
  const h=fs.readFileSync(path.join(root,"src/template.html"),"utf8");
  assert.equal((h.match(/catalogPaginationHtml\(/g)||[]).length,3);
  assert.match(extract(h,"refreshList"),/catalogPaginationHtml\(catalogPath, p\)/);
  assert.match(extract(h,"renderSteadyPanel"),/catalogPaginationHtml\(MOD_STEADY, p\)/);
  const render=extract(h,"render");
  assert.doesNotMatch(render,/resetCatalogPage/);
});
