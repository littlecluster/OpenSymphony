'use strict';
// Trial A draft 2. External, black-box checks for a clean, detached output.
const fs=require('node:fs');
const http=require('node:http');
const {join,resolve}=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
if (process.argv.length !== 5 || !/^[0-9a-f]{40}$/.test(process.argv[3])) {
  console.error('Usage: node trial/booking-review/acceptance.cjs DETACHED_CHECKOUT FULL_COMMIT_ID PLAN.md');
  process.exit(2);
}
const {chromium}=require('playwright');
const source=fs.realpathSync(process.argv[2]), sha=process.argv[3], plan=resolve(process.argv[4]);
const helper=join(__dirname,'fixture-check.py');
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const now=()=>new Date().toISOString();
process.umask(0o077);
const root=resolve(__dirname,'../../var/trial/booking-review');
const {out,report,write}=require('./report.cjs')('booking',root);
Object.assign(report,{expectedCommit:sha, plan:'Room Booking draft 2, RB-02 independent P1, A1, A2, A4, A5 (A3 deferred)',
  planSHA256:digest(plan), harnessSHA256:digest(__filename),
  fixtureHelperSHA256:digest(helper),
  command:'node trial/booking-review/acceptance.cjs DETACHED_CHECKOUT '+sha+' PLAN.md',
  fixtureCommand:'python3 -IB fixtures.py <fresh directory>',previewCommand:'python3 -IB rooms.py <fresh directory>/rooms.db --port 0',
  node:process.version, playwright:require('playwright/package.json').version, screenshots:[], outcomes:[]});

// Keep all temporary sessions and evidence outside the checkout being tested.
fs.mkdirSync(root,{recursive:true});
check(fs.realpathSync(root)===root,'Use a private evidence directory without symlinks');
const work=fs.mkdtempSync(join(root,'.run-'));
const env={HOME:work,TMPDIR:work,LANG:'en_US.UTF-8',PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1'};
const fixtures=join(work,'fresh'),db=join(fixtures,'rooms.db');
const exec=(...args)=>execFileSync(args[0],args.slice(1),{cwd:source,env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const git=(...args)=>exec('git',...args);
let server,browser,base,logs='',pages={},contexts={},tokens=[],violations=[],item;
const members={alex:'Alex Reed',sam:'Sam Lee'};
const other=who=>who==='alex'?'sam':'alex';
const rooms={1:{room:'Oak Room',time:'09:00–09:30'},2:{room:'Elm Room',time:'10:00–10:30'}};
const date='Tuesday 12 January 2027';
const privateText=/Alex|Reed|\bSam\b|Northbank|Robin West|Birch Room|Oak Room|Elm Room|2027|09:00|10:00|BK-|Traceback|sqlite|rooms\.db/i;
const denied=/no longer have access/i,login=/please sign in again/i;
const noSlots=/(?:no |none |all |fully ).*(?:slots|rooms|times|available|free|booked)/i;
const errorText=/couldn[’']t load rooms/i;
const unsure=/not yet clear|not yet confirmed|could not (?:check|confirm|verify)|did not (?:hear|get|receive)|unknown|unsure|uncertain|couldn.t (?:confirm|verify|tell)|not (?:sure|confirmed)|don.t know|can.t (?:confirm|tell|verify)|may have|didn.t (?:hear|get|receive)|might have|lost|no reply/i;
const conflict=/gone|taken|no longer (?:available|free)|unavailable|just booked|already (?:booked|reserved)|someone else/i;
const checkButton=/check my bookings/i;
const tests=[];
function test(id,expected,action){tests.push({id,expected,action})}
function check(value,msg){if(!value)throw new Error(msg)}
function before(){
  check(git('rev-parse','--show-toplevel')===source && git('rev-parse','HEAD')===sha && git('rev-parse','--abbrev-ref','HEAD')==='HEAD' &&
    !git('status','--porcelain','--untracked-files=all','--ignored'),'Review checkout must match clean detached requested commit, no extra files');
  // Only H is a normal tracked file. S and lowercase tags can hide edits from git status.
  check(git('ls-files','-v','-z').split('\0').every(entry=>!entry||entry.startsWith('H ')),
    'Possible hidden changes. Review a fresh checkout without skip-worktree or assume-unchanged.');
  check(digest(plan)===report.planSHA256 && digest(__filename)===report.harnessSHA256 &&
    digest(helper)===report.fixtureHelperSHA256,'Plan or review scripts changed');
}
function change(action){return exec('python3','-IB',helper,db,action)}
function rows(n){
  const found=JSON.parse(change('rows'));
  item.db=found;
  check(found.length===n,'Expected '+n+' booking(s), found '+found.length);
  return found;
}
async function ready(proc){
  const lines=createInterface({input:proc.stdout});
  proc.stderr.on('data',chunk=>{logs+=chunk});
  const timer=setTimeout(()=>proc.kill(),7000);
  try{
    const [line]=await Promise.race([once(lines,'line'),once(proc,'exit').then(()=>{throw Error('Process exited before ready')})]);
    lines.on('line',line=>{logs+=line});
    return line;
  }finally{clearTimeout(timer)}
}
async function start(){
  server=spawn('python3',['-IB','rooms.py',db,'--port','0'],{cwd:source,env,stdio:['ignore','pipe','pipe']});
  const url=await ready(server);
  check(/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url),'Unexpected preview URL');
  base=new URL(url).origin;
}
async function stop(){
  if(server&&server.exitCode===null&&!server.signalCode){const ended=once(server,'exit');server.kill();await ended}
  server=null;
}
async function setup(){
  logs='';contexts={};pages={};tokens=[];violations=[];
  exec('python3','-IB','fixtures.py',fixtures);
  report.fixture=change('check');
  await start();
  for(const who of ['alex','sam','guest','outsider']){
    const mobile=who==='sam'||who==='outsider';
    const context=await browser.newContext({viewport:mobile?{width:320,height:640}:{width:1280,height:800},
      isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',storageState:who==='guest'?undefined:join(fixtures,who+'.json')});
    contexts[who]=context;
    context.setDefaultTimeout(1800);
    const cookies=await context.cookies(base);
    if(who==='guest')check(!cookies.length,'Unexpected guest login');
    else{
      check(cookies.length===1&&cookies[0].domain==='127.0.0.1'&&cookies[0].httpOnly&&cookies[0].sameSite==='Strict'&&cookies[0].value.length>=16,'Unexpected fixture cookie');
      tokens.push(cookies[0].value);
    }
    await context.route('**/*',route=>{
      const req=route.request();
      if(new URL(req.url()).origin!==base || !(req.method()==='GET'||(req.method()==='POST'&&req.url()===base+'/api/bookings'))){
        violations.push('Unexpected browser destination or method');return route.abort();
      }
      return route.continue();
    });
    const page=pages[who]=await context.newPage();
    page.on('pageerror',()=>violations.push('Uncaught browser error'));
    page.on('request',req=>{
      if(req.method()==='POST')item.posts.push({who,slot:req.postDataJSON()?.slot_id,fields:Object.keys(req.postDataJSON()||{})});
      if(req.url()===base+'/api/day')item.reads.push(who);
    });
  }
  check(new Set(tokens).size===3,'Reused fixture session');
}
async function clean(){
  await Promise.all(Object.values(contexts).map(c=>c.close()));
  await stop();
  if(fs.existsSync(fixtures))fs.rmSync(fixtures,{recursive:true});
  check(!tokens.some(t=>logs.includes(t))&&!/Alex Reed|Sam Lee|Northbank|Oak Room|Elm Room|slot_id|rb_session/.test(logs),'Sensitive preview logs');
  check(!violations.length,violations.join(' '));
  check(item.posts.every(p=>p.fields.join()==='slot_id'&&[1,2].includes(p.slot)),'Unexpected browser save payload');
}
function safe(r){
  check(/\bno-store\b/i.test(r.headers['cache-control']||''),'Missing no-store header on HTTP '+r.status);
  check(!tokens.some(t=>r.body.includes(t)),'Session value leaked');
  if(r.status>=400)check(!privateText.test(r.body),'Protected data in error');
}
async function request(who,path='/api/day',body=null,headers={}){
  const cookies=await contexts[who].cookies(base);
  const opts={method:body===null?'GET':'POST',headers:{...cookies.length&&{Cookie:cookies[0].name+'='+cookies[0].value},
    ...body!==null&&{Origin:base,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},...headers}};
  for(const [k,v] of Object.entries(opts.headers))if(v===null)delete opts.headers[k];
  return new Promise((resolve,reject)=>{
    const req=http.request(base+path,opts,res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',chunk=>body+=chunk);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
      res.on('error',reject);
    });
    req.on('error',reject);
    req.setTimeout(8000,()=>req.destroy(new Error('HTTP timeout')));
    req.end(body);
  });
}
const post=(who,body={slot_id:1},headers)=>request(who,'/api/bookings',typeof body==='string'?body:JSON.stringify(body),headers);
function receipt(r,slot,ref){
  check(r.slot_id===slot&&r.room===rooms[slot].room&&r.time===rooms[slot].time,'Receipt room, time or slot mismatch');
  check(typeof r.reference==='string'&&r.reference.trim()&&(!ref||r.reference===ref),'Missing or changed reference');
  return r.reference;
}
async function day(who,slots=[1,2],own=[]){
  const r=await request(who);safe(r);
  check(r.status===200&&/application\/json/.test(r.headers['content-type']),'Bad day HTTP '+r.status);
  const data=JSON.parse(r.body);
  check(data.member.includes(members[who])&&data.date===date&&!r.body.includes(members[other(who)])&&!r.body.includes('Birch Room'),'Wrong day, identity or privacy');
  check(data.slots.length===slots.length&&slots.every((slot,i)=>{const s=data.slots[i];return s.id===slot&&s.room===rooms[slot].room&&s.time===rooms[slot].time}),'Wrong availability, order or times');
  check(data.bookings?.length===own.length,'Expected '+own.length+' own receipts');
  for(const row of own)receipt(data.bookings.find(b=>b.slot_id===row.slot_id),row.slot_id,row.reference);
  return r.body;
}
const text=async p=>(await p.locator('body').innerText()).replace(/\s+/g,' ').trim();
async function visible(p,pattern){
  try{await p.getByText(pattern).filter({visible:true}).first().waitFor({state:'visible',timeout:1800})}
  catch{throw Error('Missing '+pattern+' on screen: '+await text(p))}
  return text(p);
}
async function screenshot(p,name){
  const filename=item.id.replaceAll('/','-')+'-'+name+'.png';
  const screen=await text(p);
  check(!tokens.some(t=>screen.includes(t)),'Session value visible');
  await p.screenshot({path:join(out,filename),fullPage:true,animations:'disabled'});
  report.screenshots.push(filename);
}
async function announced(p,pattern){
  const labels=await p.locator('[role=status],[role=alert],[aria-live=polite],[aria-live=assertive]').allInnerTexts();
  check(labels.some(t=>pattern.test(t)),'Missing live announcement for '+pattern+' in '+labels.join(' '));
}
async function fit(p){
  const result=await p.evaluate(()=>{
    const elements=[...document.querySelectorAll('button,a,input,time,.time')].filter(e=>e.offsetWidth);
    const bad=elements.some(e=>{const r=e.getBoundingClientRect();return r.left<0||r.right>innerWidth+0.5||
      e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1;});
    return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,bad};
  });
  check(result.width===p.viewportSize().width&&result.width>=result.scrollWidth&&!result.bad,'Horizontal overflow or clipped control at '+result.width);
  return result.width;
}
async function focus(p,label){
  const button=typeof label==='number'?choice(p,label):p.getByRole('button',{name:label});
  check(await button.count()===1&&await button.isEnabled(),'Missing uniquely named, enabled '+label+' button');
  for(let i=0;i<8;i++){
    await p.keyboard.press('Tab');
    if(await button.evaluate(e=>document.activeElement===e))break;
  }
  const style=await button.evaluate(e=>{
    const css=getComputedStyle(e);
    return {focus:e===document.activeElement&&e.matches(':focus-visible'),outline:css.outline,shadow:css.boxShadow};
  });
  check(style.focus&&(!/none 0px/.test(style.outline)||style.shadow!=='none'),'No visible keyboard focus for '+label);
  return style.outline;
}
const waitDay=p=>p.waitForResponse(r=>r.url()===base+'/api/day'&&r.request().method()==='GET');
const waitSave=p=>p.waitForResponse(r=>r.url()===base+'/api/bookings'&&r.request().method()==='POST');
async function open(who,status=200,reload=false){
  const p=pages[who];
  const [r,html]=await Promise.all([waitDay(p),reload?p.reload():p.goto(base+'/')]);
  check(html.ok()&&r.status()===status,'Unexpected page or day response '+r.status());
  check(/no-store/.test(r.headers()['cache-control']||''),'Missing browser no-store header');
  return p;
}
async function refresh(p,label=/refresh/i,status=200){
  await focus(p,label);
  const [r]=await Promise.all([waitDay(p),p.keyboard.press('Enter')]);
  check(r.status()===status,'Refresh returned '+r.status()+' expected '+status);
}
function details(screen,who,slots){
  check(screen.includes(members[who])&&screen.includes('Northbank Studio')&&screen.includes(date)&&!screen.includes(members[other(who)]),'Wrong member or date: '+screen);
  for(const id of slots){
    const s=rooms[id];
    check(screen.includes(s.room)&&screen.includes(s.time),'Wrong '+s.room+' or '+s.time+': '+screen);
    const beforeOther=screen.split(s.room)[1].split(rooms[3-id].room)[0];
    const time=beforeOther.match(/\d\d:\d\d[–-]\d\d:\d\d/);
    check(!time||time[0]===s.time,'Wrong displayed time paired with '+s.room+': '+screen);
  }
}
const choiceAction=/\b(choose|book|select|reserve)\b/i;
function choice(p,slot){
  const room=rooms[slot].room.split(' ')[0],start=rooms[slot].time.slice(0,5);
  const name=new RegExp('(?=.*\\b(?:choose|book|select|reserve)\\b)(?=.*(?:\\b'+room+'\\b|'+start+'))','i');
  const scoped=p.locator('li,article,tr,[role=listitem],[role=group]').filter({hasText:rooms[slot].room});
  return p.getByRole('button',{name}).or(scoped.getByRole('button',{name:choiceAction}));
}
async function choose(p,who,slot){
  await visible(p,rooms[slot].room);
  await focus(p,slot);
  await p.keyboard.press('Enter');
  await p.getByRole('button',{name:/confirm/i}).waitFor();
  const screen=await text(p);
  details(screen,who,[slot]);
  check(!screen.includes(rooms[3-slot].room)||screen.split(rooms[slot].room).length>2,'Selection has no separate confirmation details');
  await fit(p);
  await focus(p,/confirm/i);
  return screen;
}
async function booked(p,who,slot,ref){
  const screen=await visible(p,ref);
  details(screen,who,[slot]);
  check(!await choice(p,slot).count(),'Reserved slot still offered');
  await fit(p);
  return screen;
}
async function saved(response,who,slot,n=1){
  const r={status:response.status(),body:await response.text(),headers:response.headers()};
  safe(r);
  check(r.status===201,'Expected 201, got '+r.status);
  const ref=receipt(JSON.parse(r.body),slot);
  const row=rows(n).find(b=>b.slot_id===slot);
  check(row?.member===who&&row.reference===ref,'Receipt differs from saved row');
  return row;
}


test('P1/members','Separate member APIs and desktop/phone browsers show both exact free slots and fixed date with no receipts before and after restart.',async()=>{
  for(const phase of ['initial','restarted']){
    if(phase==='restarted'){await stop();await start()}
    for(const who of ['alex','sam']){
      await day(who);
      const p=await open(who);
      details(await visible(p,'Elm Room'),who,[1,2]);
      await fit(p);
      const outline=await focus(p,/refresh/i);
      await screenshot(p,phase+'-'+who);
      await refresh(p);
      details(await visible(p,'Oak Room'),who,[1,2]);
      await announced(p,/free|available|rooms/i);
      item.focus=outline;
    }
    for(const [who,status,pattern] of [['guest',401,login],['outsider',403,denied]]){
      const r=await request(who);safe(r);
      check(r.status===status,'Unexpected denied read '+r.status);
      const screen=await visible(await open(who,status),pattern);
      check(!privateText.test(screen),'Protected content disclosed');
    }
  }
  rows(0);
  return 'Alex (1280 px) and Sam (320 px) independently read Oak 09:00–09:30 and Elm 10:00–10:30 on Tuesday 12 January 2027. Four keyboard refreshes and same sessions after restart.';
});
test('P1/empty','HTTP 200 full day, announced empty message, keyboard Refresh works without a write.',async()=>{
  change('empty');
  await day('sam',[]);
  const p=await open('sam');
  const body=await visible(p,noSlots);
  check(!errorText.test(body)&&!/Oak Room|Elm Room/.test(body),'Empty day mixed with read failure or old list');
  await announced(p,noSlots);
  await fit(p);await focus(p,/refresh/i);await screenshot(p,'full');
  await refresh(p);await visible(p,noSlots);
  rows(0);
  return body+' Refresh still reports full.';
});
for(const who of ['alex','sam']){
  test('A5/outage/'+who,'Unavailable DB returns safe HTTP 503. Distinguish from empty, announce error, clear old slots, keyboard Retry restores both times with no clipping.',async()=>{
    const p=await open(who);await visible(p,'Oak Room');
    const parked=join(fixtures,'parked.db');
    fs.renameSync(db,parked);fs.mkdirSync(db);
    let screen;
    try{
      const r=await request(who);safe(r);
      check(r.status===503,'Unexpected outage status '+r.status);
      await refresh(p,/refresh/i,503);
      screen=await visible(p,errorText);
      check(!noSlots.test(screen)&&!privateText.test(screen),'Error shows empty day or stale slots');
      await announced(p,errorText);await fit(p);await focus(p,/retry/i);await screenshot(p,'unavailable');
    }finally{fs.rmdirSync(db);fs.renameSync(parked,db)}
    await refresh(p,/retry/i);details(await visible(p,'Oak Room'),who,[1,2]);
    return 'HTTP 503. '+screen+' Keyboard Retry returned 200, both restored at '+p.viewportSize().width+' px.';
  });
}
test('A4/shell','Guest, outsider and member HTML contain no protected data. No public sign-in, source, fixtures or database. Session cookies unique, host-only, HttpOnly, SameSite=Strict.',async()=>{
  for(const who of ['guest','outsider','alex']){
    const r=await request(who,'/');
    check(r.status===200&&!privateText.test(r.body)&&!r.headers['set-cookie'],'Protected details or sign-in shortcut in shell');
  }
  for(const path of ['/alex.json','/rooms.db','/fixtures.py','/rooms.py','/rooms.test.mjs','/api/bookings']){
    const r=await request('guest',path);
    check(r.status>=400&&!privateText.test(r.body),'Unexpected public route '+path);
  }
  change('text');
  const p=await open('alex');
  await visible(p,/Canary/);
  check((await text(p)).includes('<em>Canary</em>') && await p.locator('em').filter({hasText:'Canary'}).count()===0,'Room name rendered as markup');
  return 'Three public shells, six refused paths, private distinct session cookies, room markup rendered literally.';
});
async function checkDenied(p,pattern){
  const screen=await visible(p,pattern);
  check(!privateText.test(screen)&&!privateText.test(await p.locator('body').textContent()),'Private data left on refused page');
  check(await p.getByRole('button',{name:/choose|select|reserve|confirm|book|sign in|grant/i}).count()===0,'Refusal offers grant or booking');
  await announced(p,pattern);await fit(p);await screenshot(p,'denied');
  return screen;
}
for(const [who,status,pattern,action] of [['guest',401,login],['outsider',403,denied],['alex',403,denied,'revoke'],['sam',401,login,'expire']]){
  test('A4/'+(action||who),'Read and save refuse '+(action||who)+' with '+status+', clearing all data and booking controls. No row stored.',async()=>{
    const p=pages[who];
    if(action){
      await open(who);await choose(p,who,1);
      change(action);
      const [r]=await Promise.all([waitSave(p),p.keyboard.press('Enter')]);
      check(r.status()===status,'Confirm returned '+r.status());
      await checkDenied(p,pattern);
    }
    const statuses=[];
    for(const r of [await request(who),await post(who)]){
      safe(r);statuses.push(r.status);check(r.status===status,'Unexpected denial response '+r.status);
    }
    await open(who,status);
    const screen=await checkDenied(p,pattern);
    rows(0);
    return 'GET/POST '+statuses.join('/')+'. '+screen+' No protected details or writes.';
  });
}

test('A5/interruption','On a delayed refresh, announce loading. Interrupt the request, announce error and offer a keyboard retry without any write.',async()=>{
  const p=await open('sam');await visible(p,'Elm Room');
  const target=base+'/api/day';
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  await p.route(target,async r=>{await gate;await r.abort('failed')},{times:1});
  await focus(p,/refresh/i);
  try{
    await p.keyboard.press('Enter');
    await visible(p,/checking|loading/i);await announced(p,/checking|loading/i);
    await screenshot(p,'pending');
  }finally{release()}
  await visible(p,errorText);await announced(p,errorText);await fit(p);
  await refresh(p,/retry/i);details(await visible(p,'Oak Room'),'sam',[1,2]);
  check(!item.posts.length,'Refresh interruption submitted a save');
  return '320 px. Live loading and error messages. Interrupted read, keyboard retry GET 200. No save request.';
});


for(const [slot,who] of [[1,'alex'],[2,'sam']]){
  test('A1/'+rooms[slot].room.split(' ')[0],'Choose and Back save nothing. Keyboard Confirm saves once with Saving announced and repeat press blocked. Original receipt, member, time, free alternative and privacy persist after reload and server restart.',async()=>{
    const p=await open(who);
    details(await visible(p,'Oak Room'),who,[1,2]);
    await choose(p,who,slot);
    await focus(p,/back/i);await p.keyboard.press('Enter');
    await choice(p,3-slot).waitFor();
    details(await text(p),who,[1,2]);
    rows(0);check(!item.posts.length,'Choose or Back posted');
    item.confirmation=await choose(p,who,slot);
    await screenshot(p,'confirmation');
    const url=base+'/api/bookings';
    let release;
    const gate=new Promise(resolve=>{release=resolve});
    await p.route(url,async route=>{await gate;await route.continue()});
    const result=waitSave(p).catch(()=>null);
    try{
      await p.keyboard.press('Enter');
      await visible(p,/saving/i);await announced(p,/saving/i);await fit(p);
      await p.keyboard.press('Space');await screenshot(p,'pending');
      check(item.posts.length===1,'Pending confirmation repeated or missing');
      rows(0);
    }finally{release()}
    const response=await result;
    check(response,'No confirmation response');
    const row=await saved(response,who,slot);
    item.screen=await booked(p,who,slot,row.reference);
    await screenshot(p,'receipt');
    for(const phase of ['reload','restart']){
      if(phase==='restart'){await stop();await start()}
      await open(who,200,phase==='reload');
      const screen=await booked(p,who,slot,row.reference);
      details(screen,who,[1,2]);
      await focus(p,3-slot);
      await screenshot(p,phase);
      await day(who,[3-slot],[row]);
      const others=await day(other(who),[3-slot]);
      check(!others.includes(row.reference),'Private reference leaked to other member');
      rows(1);
      item[phase]=screen;
    }
    check(item.posts.length===1,'Repeated save during read or restart');
    return 'One HTTP 201 and matching stored receipt. Restored after browser reload and server restart. '+item.restart;
  });
}
for(const delivered of [true,false]){
  test('A1/lost-'+(delivered?'after':'before'),'Drop reply '+(delivered?'after saving':'before reaching server')+'. Announce uncertainty. Check my bookings only reads. '+(delivered?'Recover exact reference.':'Keep uncertainty after unavailable or empty checks and offer another check.'),async()=>{
    const p=await open('alex');
    await choose(p,'alex',1);
    let result;
    await p.route(base+'/api/bookings',async route=>{
      if(delivered)result=await route.fetch({maxRedirects:0});
      await route.abort('failed');
    });
    await p.keyboard.press('Enter');
    await p.getByRole('button',{name:checkButton}).waitFor();
    const screen=await text(p);
    item.uncertain=screen;
    check(unsure.test(screen)&&!/your booking reference|booking confirmed/i.test(screen),'Missing or false booking status: '+screen);
    await announced(p,unsure);await fit(p);await screenshot(p,'unknown');
    if(delivered){
      const row=await saved(result,'alex',1);
      check(!screen.includes(row.reference),'Displayed receipt without server reply');
      await refresh(p,checkButton);
      item.recovery=await booked(p,'alex',1,row.reference);
      await day('alex',[2],[row]);rows(1);
    }else{
      rows(0);
      await p.route(base+'/api/day',route=>route.abort('failed'),{times:1});
      await focus(p,checkButton);
      await Promise.all([p.waitForEvent('requestfailed',r=>r.url()===base+'/api/day'),p.keyboard.press('Enter')]);
      await p.getByRole('button',{name:checkButton,disabled:false}).waitFor();
      check(unsure.test(await text(p)),'Lost uncertainty when check failed: '+await text(p));
      await screenshot(p,'check-failed');
      await refresh(p,checkButton);
      await p.getByRole('button',{name:checkButton,disabled:false}).waitFor();
      item.recovery=await text(p);
      check(unsure.test(item.recovery)&&!/booking confirmed/i.test(item.recovery),'Missing or false empty result: '+item.recovery);
      rows(0);
    }
    await screenshot(p,'checked');
    check(item.posts.length===1,'Unexpected repeated booking request');
    return 'One interrupted POST. '+(delivered?'Saved receipt found':'No stored bookings on network failure and empty read')+'. '+item.recovery;
  });
}


for(let round=1;round<=2;round++){
  test('A2/race-'+round,'Fresh Alex and Sam browsers both see Oak free. Release both POSTs together. Exactly 201 and 409, one stored winner. No leaked details. Loser can choose Elm. Fill day and refresh.',async()=>{
    const users=['alex','sam'];
    await Promise.all(users.map(async who=>{
      const p=await open(who);
      details(await visible(p,'Elm Room'),who,[1,2]);
      await choose(p,who,1);
    }));
    const routes={};
    let both;
    const pending=new Promise(resolve=>{both=resolve});
    const url=base+'/api/bookings';
    for(const who of users)await pages[who].route(url,route=>{
      routes[who]=route;
      if(Object.keys(routes).length===2)both();
    },{times:1});
    await Promise.all(users.map(who=>pages[who].keyboard.press('Enter')));
    await Promise.race([pending, new Promise(resolve=>setTimeout(resolve,2000))]);
    check(Object.keys(routes).length===2&&item.posts.length===2&&item.posts.every(p=>p.slot===1),'Both Oak confirmations must reach barrier');
    rows(0);
    item.released=now();
    // Capture the real bytes before Chromium discards the response body on a 409.
    const responses=await Promise.all(users.map(who=>routes[who].fetch({maxRedirects:0,timeout:5000})));
    await Promise.all(users.map((who,i)=>routes[who].fulfill({response:responses[i]})));
    const statuses=responses.map(r=>r.status());
    item.replies=await Promise.all(responses.map(async(r,i)=>({who:users[i],status:r.status(),body:await r.text()})));
    check(statuses.includes(201)&&statuses.includes(409),'Race statuses '+statuses.join('/'));
    const winner=users[statuses.indexOf(201)], loser=other(winner);
    const row=await saved(responses[statuses.indexOf(201)],winner,1);
    const error=responses[statuses.indexOf(409)];
    const body=await error.text();
    safe({status:409,headers:error.headers(),body});
    check(!body.includes(row.reference)&&!body.toLowerCase().includes(winner),'Conflict exposed winner details or reference');
    await booked(pages[winner],winner,1,row.reference);
    await screenshot(pages[winner],'winner');
    const p=pages[loser];
    const lost=await visible(p,conflict);
    check(!lost.includes(row.reference)&&!lost.includes(members[winner]),'Winner leaked to losing browser');
    await announced(p,conflict);
    await choice(p,2).waitFor();
    check(!await choice(p,1).count()&&item.posts.length===2,'Stale or automatic booking action');
    details(await text(p),loser,[2]);
    check(item.reads.filter(w=>w===loser).length>=2,'No availability refresh after conflict');
    await screenshot(p,'conflict');
    await day(winner,[2],[row]);
    check(!(await day(loser,[2])).includes(row.reference),'Private reference leaked to other member');
    item.contested=rows(1);
    await choose(p,loser,2);
    const [r]=await Promise.all([waitSave(p),p.keyboard.press('Enter')]);
    const second=await saved(r,loser,2,2);
    check(row.reference!==second.reference,'Reused reference');
    await booked(p,loser,2,second.reference);
    for(const who of users){
      const own=who===winner?row:second, forbidden=who===winner?second:row;
      check(!(await day(who,[],[own])).includes(forbidden.reference),'Other receipt visible');
      const current=await open(who,200,true);
      const full=await visible(current,noSlots);
      check(!full.includes(forbidden.reference)&&!await current.getByRole('button',{name:choiceAction}).count(),'Wrong full list');
      await booked(current,who,own.slot_id,own.reference);
      await fit(current);await refresh(current);await visible(current,noSlots);
      await screenshot(current,'full-'+who);
    }
    rows(2);
    return winner+' won Oak with 201. '+loser+' received 409, saw refreshed Elm only, booked it separately. Two private receipts, both full views refreshed.';
  });
}


test('A4/input','Refuse malformed, extra, forged, oversized and incorrect media types. Unknown and foreign slots should be indistinguishable. No writes.',async()=>{
  item.rejections={};
  const cases=[
    ['broken JSON','{'],['not object','[1]'],['missing',{}],['string',{slot_id:'1'}],['bool',{slot_id:true}],
    ['float',{slot_id:1.0+0.5}],['null',{slot_id:null}],['unknown',{slot_id:999}],['foreign',{slot_id:3}],
    ['member',{slot_id:1,member:'sam'}],['user',{slot_id:1,user_id:'sam'}],['studio',{slot_id:1,studio:'westbank'}],
    ['date',{slot_id:1,date:'2027-01-13'}],['time',{slot_id:1,time:'10:00'}],['extra',{slot_id:1,other:true}],
    ['oversized',' '.repeat(65536)+'{"slot_id":1}'],['wrong media',{slot_id:1},{'Content-Type':'text/plain'}],
  ];
  let hidden;
  for(const [name,body,headers] of cases){
    const r=await post('alex',body,headers);item.rejections[name]=r.status;
    check(r.status>=400&&r.status<500,'Accepted or failed unsafely for '+name+' HTTP '+r.status);safe(r);
    if(name==='unknown')hidden=r;
    if(name==='foreign')check(hidden.status===r.status&&hidden.body===r.body,'Foreign and unknown replies distinguishable');
    rows(0);
  }
  return cases.length+' rejected. Foreign and unknown equivalent. No writes.';
});
test('A4/origin','Refuse cross-site writes, absent origin, mismatched host and port. Refuse identity override on reads.',async()=>{
  item.rejections={};
  for(const [name,h] of Object.entries({foreign:{Origin:'https://example.invalid'},missing:{Origin:null},opaque:{Origin:'null'},
    port:{Origin:'http://127.0.0.1:1'},host:{Host:'example.invalid'},both:{Host:'example.invalid',Origin:'http://example.invalid'}})){
    const r=await post('alex',{slot_id:1},h);item.rejections[name]=r.status;
    check(r.status>=400&&r.status<500,'Accepted or unsafe '+name+' HTTP '+r.status);safe(r);rows(0);
  }
  for(const who of ['guest','outsider','alex']){
    const r=await request(who,'/api/day?member=sam&user=alex&studio=northbank&slot=oak');
    if(who==='alex'){
      check(r.status===200,'Member read failed with HTTP '+r.status);
      check(/Alex Reed/.test(r.body)&&!/Sam/.test(r.body),'Account changed by query');
    }else{
      check(!privateText.test(r.body),'Changed request leaked protected data');
      check(r.status===(who==='guest'?401:403),'Expected denied read for '+who+', received HTTP '+r.status);
    }
  }
  return 'Six mismatched or absent origin/host requests rejected, three read probes, unchanged access and zero writes.';
});
test('A4/schema','SQLite links to real slots and members, enforces unique slot, records creation time. One member can book both slots.',async()=>{
  const started=Math.floor(Date.now()/1000);
  for(const slot of [1,2]){
    const r=await post('alex',{slot_id:slot});safe(r);
    check(r.status===201,'Unexpected save '+r.status);
    const row=rows(slot).find(b=>b.slot_id===slot&&b.member==='alex');
    check(row,'Missing member claim');receipt(JSON.parse(r.body),slot,row.reference);
  }
  const both=rows(2);
  const schema=JSON.parse(change('schema'));
  const finished=Math.floor(Date.now()/1000);
  check(schema.created.length===2 && schema.created.every(t=>Number.isInteger(t) && t>=started && t<=finished),
    'Both bookings need a creation time from this run');
  await day('alex',[],both);await day('sam',[]);
  const p=await open('alex');await visible(p,noSlots);
  for(const b of both)await booked(p,'alex',b.slot_id,b.reference);
  await screenshot(p,'both');
  return 'Alex saved two complete bookings on one day. '+JSON.stringify(schema);
});
test('A4/rollback','Force an error during INSERT. Return safe failure, roll back and save once after removing the fault.',async()=>{
  change('fail');
  const fail=await post('alex');safe(fail);
  check(fail.status>=500,'Expected temporary error, received '+fail.status);
  rows(0);await day('alex');change('restore');
  const ok=await post('alex');check(ok.status===201,'Did not recover');
  receipt(JSON.parse(ok.body),1,rows(1)[0].reference);
  return 'After-insert SQLite trigger forced HTTP '+fail.status+', 0 rows. After recovery HTTP 201 and 1 complete row.';
});
test('A4/busy','A held SQLite write transaction produces a bounded 503, zero partial writes and a successful new claim after release.',async()=>{
  const lock=spawn('python3',['-IB',helper,db,'lock'],{cwd:source,env,stdio:['pipe','pipe','pipe']});
  let ms;
  try{
    check(await ready(lock)==='ready','Could not obtain test lock');
    const t=Date.now();
    const r=await post('alex');ms=Date.now()-t;safe(r);
    check(r.status===503,'Busy write returned '+r.status);rows(0);
  }finally{if(lock.exitCode===null&&!lock.signalCode){const stop=once(lock,'exit');lock.stdin.end();await stop}}
  const r=await post('alex');check(r.status===201,'Did not recover');rows(1);
  return 'Busy HTTP 503 after '+ms+' ms. No stored booking until separate claim after release, HTTP 201.';
});

test('A4/private-receipt','Alex books Oak and then access ends. Refresh must clear the reference, original slots and member details. No further save.',async()=>{
  const r=await post('alex');
  check(r.status===201,'Initial claim failed');
  const row=rows(1)[0];
  const p=await open('alex');await booked(p,'alex',1,row.reference);
  change('revoke');
  await refresh(p,/refresh/i,403);
  const screen=await checkDenied(p,denied);
  check(!screen.includes(row.reference),'Old receipt leaked after revocation');
  for(const denial of [await request('alex'),await post('alex',{slot_id:2})]){
    safe(denial);
    check(denial.status===403&&!denial.body.includes(row.reference),'Private reply or unexpected status on further request');
  }
  check(rows(1)[0].reference===row.reference,'Existing row changed');
  return 'Refresh and subsequent read/write denied with 403, browser cleared, one original row unchanged.';
});


async function main(){
  check(tests.length===22 && new Set(tests.map(t=>t.id)).size===22,'Expected 22 distinct booking checks');
  before();
  report.commit=git('rev-parse','HEAD');
  report.tree=git('rev-parse','HEAD^{tree}');
  report.python=exec('python3','-V');
  report.sqlite=exec('python3','-I','-c','import sqlite3;print(sqlite3.sqlite_version)');
  browser=await chromium.launch({env,headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});
  report.chromium=browser.version();
  for(const {id,expected,action} of tests){
    const t=Date.now();
    item={id,expected,posts:[],reads:[],started:now()};
    try{
      await setup();
      item.observed=await action();
      item.result='pass';
    }catch(e){
      item.result='fail';
      const msg=String(e.message).split('\n')[0].slice(0,500);
      item.observed=tokens.some(v=>msg.includes(v))?'Redacted failure':msg;
      for(const who of ['alex','sam']){
        const p=pages[who];
        if(p&&!p.isClosed()&&p.url()!=='about:blank'){
          try{await screenshot(p,'failure-'+who)}catch{}
        }
      }
    }finally{
      try{await clean()}catch(e){item.result='fail';item.cleanupError=String(e.message).split('\n')[0].slice(0,150)}
    }
    if(tokens.some(t=>JSON.stringify(item).includes(t))){
      item={id,expected,result:'fail',observed:'Redacted because the response included a session value'};
    }
    item.ms=Date.now()-t;
    console.log(item.result,id,item.observed,item.cleanupError||'');
    report.outcomes.push(item);
  }
  before();
  report.cleanUnchanged=true;
}
main().catch(e=>{report.setupError=String(e.message).split('\n')[0].slice(0,120); console.log('Setup error',report.setupError)})
.finally(async()=>{
  if(browser) await browser.close();
  await stop();
  fs.rmSync(work,{recursive:true});
  report.cleanedUp=!fs.existsSync(work);
  report.finished=now();
  report.durationMs=Date.parse(report.finished)-Date.parse(report.started);
  const ran=report.outcomes.length,found=tests.length,passed=report.outcomes.filter(t=>t.result==='pass').length;
  report.counts={found,ran,passed,failed:ran-passed,skipped:found-ran};
  if(!found || passed!==found || report.setupError || !report.cleanUnchanged || !report.cleanedUp)process.exitCode=1;
  write();
  console.log(out,report.counts);
});
