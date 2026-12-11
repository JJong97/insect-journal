'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const filename = process.env.INSECT_JOURNAL_HTML || path.join(__dirname, 'insect-journal.html');
const html = fs.readFileSync(filename, 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
let createCanvas;
try {
  const canvasModule = process.env.INSECT_JOURNAL_CANVAS || '@napi-rs/canvas';
  ({createCanvas} = require(canvasModule));
} catch (error) {
  if (process.env.INSECT_JOURNAL_CANVAS || error.code !== 'MODULE_NOT_FOUND') throw error;
}

function openGame(saved = null, AudioContext, {starter='장수풍뎅이',search=''}={}) {
  const noopCanvas = new Proxy({}, {get:(target, key) => target[key] ?? (()=>({addColorStop(){}}))});
  const nodes = {};
  const allocated = [];
  function element(tag = 'div') {
    let canvas;
    const node = {
      tag, children:[], events:{}, dataset:{}, attributes:{},
      textContent:'', classList:{toggle(){}},
      setAttribute(key,value) { this.attributes[key]=value; },
      addEventListener(key,callback) { this.events[key]=callback; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children=children; },
      get firstElementChild() { return this.children[0]; },
      get lastChild() { return this.children.at(-1); },
      focus(){},
      getContext() {
        if (!createCanvas) return noopCanvas;
        canvas ??= createCanvas(this.width || 660,this.height || 365);
        return canvas.getContext('2d');
      },
      raster() { return canvas; }
    };
    allocated.push(node);
    return node;
  }
  const tabs = ['care','shop','book'].map(tab=>Object.assign(element('button'),{dataset:{tab}}));
  const shopTabs = ['insects','supplies','decor'].map(shopCategory=>Object.assign(element('button'),{dataset:{shopCategory}}));
  let now=0, drawFrame;
  const document = {
    hidden:false,createElement:element,
    events:{},addEventListener(key,callback){this.events[key]=callback;},
    querySelectorAll:selector=>selector==='[data-tab]'?tabs:shopTabs,
    getElementById:key=>allocated.findLast(node=>node.id===key)??(nodes[key]??=element())
  };
  const sandbox = vm.createContext({
    document,URLSearchParams,window:{AudioContext,location:{search},matchMedia:()=>({matches:false}),confirm:()=>{throw Error('Unexpected browser confirmation');}},
    performance:{now:()=>now},requestAnimationFrame:function(callback){drawFrame=callback;},
    localStorage:{getItem:()=>saved,setItem:(_,value)=>{saved=value;}}
  });
  const run=source=>vm.runInContext(source,sandbox);
  vm.runInContext(script,sandbox);
  if(starter&&run('game.choosingStarter')) click(button(nodes.starterChoices,starter+' 선택'));
  return {
    nodes,run,save:()=>saved,
    tab:name=>click(tabs.find(node=>node.dataset.tab===name)),
    category:name=>click(shopTabs.find(node=>node.dataset.shopCategory===name)),
    frame(ms){now=ms;drawFrame(now);},
    element:key=>document.getElementById(key),
    get raster(){return nodes.scene.raster();}
  };
}
function descendant(node,match) {
  if(match(node)) return node;
  for(const child of node.children) {
    const result=descendant(child,match);
    if(result) return result;
  }
}
function click(node) {
  assert.ok(node && !node.disabled,'Expected an enabled control');
  node.events.click();
}
function button(root,label) {
  return descendant(root,node=>node.tag==='button'&&node.textContent.includes(label));
}
function stock(game,name) {
  const card=game.nodes.stock.children.find(node=>node.children[0].textContent===name);
  assert.ok(card,'Missing shop item '+name);
  return card;
}
function climate(game) {
  for(const [name,value] of [['temp',game.run('careNeeds(game.bug).limits[0]')],['humid',game.run('careNeeds(game.bug).limits[2]')]]) {
    const slider=game.element(name);
    slider.value=String(value);
    slider.events.input();
  }
}
function day(game) {
  if(button(game.nodes.next,'하루 보내기').disabled) {
    game.run('tickLarvalGrowth(performance.now());tickLarvalGrowth(performance.now()+larvalDayMs)');
  }
  click(button(game.nodes.next,'하루 보내기'));
}
function until(game,condition,prepare) {
  for(let count=0;count<18&&!game.run(condition);count++) {
    prepare(game);
    day(game);
  }
  assert.ok(game.run(condition),'Lifecycle did not reach '+condition);
}
function buy(game,name) {
  click(button(stock(game,name),'구매'));
}
function woodCare(game) {
  climate(game);
  if(game.run('careNeeds(game.bug).food==="wood"&&!nutrition("wood")')) {
    click(button(game.nodes.card,'발효톱밥 깔기'));
  }
}
function clearStarter(game) {
  until(game,'isAdult()',woodCare);
  click(button(game.nodes.next,'분양하기'));
}
function firstDigTime(game) {
  return game.run(`(() => {
    const steps=scene.outings[0].steps;
    const index=steps.findIndex(([action])=>action==='forage');
    return steps.slice(0,index).reduce((sum,[,ms])=>sum+ms,0)+steps[index][1]*.72;
  })()`);
}
function adopt(game,name) {
  click(button(game.nodes.next,'상점 열기'));
  click(button(stock(game,name+' 1령'),'들이기'));
}
function sellAdult(game) {
  const balance=game.run('game.coins');
  const price=game.run('salePrice(game.bug)');
  const sale=button(game.nodes.next,'분양하기');
  click(sale);
  assert.equal(game.run('game.coins'),balance+price);
  assert.equal(game.run('game.bug'),null);
  click(sale);
  assert.equal(game.run('game.coins'),balance+price);
}

test('new games offer every first insect with supplies and save the choice',()=>{
  for(const [name,kind,supplies] of [
    ['누에','silk',{paper:1,leaf:2}],['헤라클레스장수풍뎅이','hercules',{wood:2,banana:1}]
  ]) {
    const game=openGame(null,undefined,{starter:null});
    assert.equal(game.nodes.starter.hidden,false);
    assert.equal(game.nodes.care.hidden,true);
    assert.equal(game.nodes.starterChoices.children.length,9);
    assert.equal(game.run('game.bug'),null);
    const choice=button(game.nodes.starterChoices,name+' 선택');
    click(choice);
    assert.equal(game.nodes.starter.hidden,true);
    assert.equal(game.nodes.care.hidden,false);
    const saved=JSON.parse(game.save());
    assert.equal(saved.coins,40);
    assert.equal(saved.bug.stage,0);
    assert.equal(saved.bug.kind,kind);
    for(const [key,amount] of Object.entries(supplies)) assert.equal(saved.inventory[key],amount);
    assert.equal(openGame(game.save()).run('game.bug.kind'),kind);
  }
});

test('test mode starts with a fresh choice and leaves the normal save untouched',()=>{
  const normal=openGame();
  const saved=normal.save();
  const trial=openGame(saved,undefined,{starter:null,search:'?test=1'});
  assert.equal(trial.nodes.starter.hidden,false);
  assert.equal(trial.nodes.returnToGame.hidden,false);
  click(button(trial.nodes.starterChoices,'누에 선택'));
  assert.equal(trial.run('game.bug.kind'),'silk');
  assert.equal(trial.nodes.startTest.hidden,false);
  assert.equal(trial.save(),saved);
  assert.equal(openGame(saved).run('game.bug.kind'),'beetle');
});

test('sound starts enabled, begins after browser activation, and saves each toggle separately',()=>{
  const events=[];
  let activated=false;
  class AudioContext {
    currentTime=0;
    state='suspended';
    sampleRate=24000;
    destination={};
    resume() {
      if(activated) this.state='running';
      return Promise.resolve();
    }
    createGain() {
      return {connect(){},gain:{setTargetAtTime(){},setValueAtTime(){},exponentialRampToValueAtTime(){}}};
    }
    createBuffer() {return {getChannelData:()=>new Float32Array(this.sampleRate)};}
    createOscillator() {return {frequency:{},connect(){},start(){events.push('tone');},stop(){}};}
    createBiquadFilter() {return {frequency:{},Q:{},connect(){events.push(this.type);}};}
    createBufferSource() {return {connect(){},start(){events.push('noise');}};}
  }
  const game=openGame(null,AudioContext);
  assert.equal(game.nodes.musicToggle.attributes['aria-pressed'],'true');
  assert.equal(game.nodes.effectsToggle.attributes['aria-pressed'],'true');
  game.frame(64);
  assert.deepEqual(events,[]);
  activated=true;
  game.run('document.events.click()');
  game.run('scheduleMusic()');
  assert.deepEqual(events,['tone','tone','tone']);
  click(game.nodes.musicToggle);
  assert.deepEqual(JSON.parse(game.save()).sound,{music:false,effects:true});
  game.run('playInsectSound(game.bug,{action:"crawl"})');
  assert.deepEqual(events.slice(-2),['bandpass','noise']);
  game.run('playInsectSound(game.bug,{action:"eat"})');
  assert.equal(game.run('insectAudio.previousSound'),'chewSoil');
  game.run('playInsectSound(game.bug,{action:"fly"})');
  assert.deepEqual(events.slice(-3),['bandpass','noise','tone']);
  const before=events.length;
  game.tab('shop');
  game.run('playInsectSound(game.bug,{action:"crawl"})');
  assert.equal(events.length,before);
  click(game.nodes.effectsToggle);
  const restored=openGame(game.save(),AudioContext);
  assert.equal(restored.nodes.musicToggle.attributes['aria-pressed'],'false');
  assert.equal(restored.nodes.effectsToggle.attributes['aria-pressed'],'false');
  const olderSave=JSON.parse(game.save());
  delete olderSave.sound;
  const migrated=openGame(JSON.stringify(olderSave),AudioContext);
  assert.equal(migrated.nodes.musicToggle.attributes['aria-pressed'],'true');
  assert.equal(migrated.nodes.effectsToggle.attributes['aria-pressed'],'true');
});

test('shop tabs keep insects, supplies, and décor separate, including on reload',()=>{
  const game=openGame();
  game.tab('shop');
  assert.deepEqual(game.nodes.stock.children.map(card=>card.children[0].textContent),
    ['마른 모래','먹이 개미','당액 먹이','작은 먹이곤충','곡물 배합사료','발효톱밥','사육용 종이','곤충 젤리','바나나 조각','뽕잎 묶음','치자색소 누에 사료','자색 컬러 사료']);
  game.category('insects');
  assert.deepEqual(game.nodes.stock.children.map(card=>card.children[0].textContent),
    ['장수풍뎅이 1령','누에 1령','왕사슴벌레 1령','흰점박이꽃무지 1령','넓적사슴벌레 1령','헤라클레스장수풍뎅이 1령','개미귀신 1령','사마귀 1령 약충','쌍별귀뚜라미 1령 약충']);
  assert.ok(game.nodes.stock.children.every(card=>button(card,'들이기').disabled));
  game.category('decor');
  assert.deepEqual(game.nodes.stock.children.map(card=>card.children[0].textContent),['나무껍질']);
  buy(game,'나무껍질');
  game.tab('care');
  const select=descendant(game.nodes.card,node=>node.tag==='select');
  select.value='right';
  select.events.change();
  assert.equal(openGame(game.save()).run('game.bark'),'right');
});

test('starter beetle progresses, consumes jelly, records its shell, then sells once',()=>{
  const game=openGame();
  assert.equal(button(game.nodes.next,'하루 보내기').disabled,true);
  button(game.nodes.next,'하루 보내기').events.click();
  assert.equal(game.run('game.day'),1);
  assert.equal(game.run('game.bug.stage'),0);
  until(game,'isPupa(game.bug)',woodCare);
  assert.equal(game.run('pupaPhase(game.bug)'),0);
  climate(game);day(game);
  assert.equal(game.run('pupaPhase(game.bug)'),1);
  day(game);
  assert.equal(game.run('pupaPhase(game.bug)'),2);
  day(game);
  assert.ok(game.run('isAdult()'));
  click(button(game.nodes.card,'곤충 젤리 놓기'));day(game);
  assert.equal(game.run('game.food.left'),2);
  click(button(game.nodes.next,'번데기 허물 줍기'));
  assert.equal(game.run('game.book.beetle.pupalShell'),true);
  sellAdult(game);
  const loaded=openGame(game.save());
  assert.equal(loaded.run('game.book.beetle.adults.length'),1);
  assert.equal(loaded.run('game.bug'),null);
});

for(const [kind,name,food,trace] of [
  ['stag','왕사슴벌레','곤충 젤리','번데기 허물'],
  ['flower','흰점박이꽃무지','바나나 조각','톱밥 고치'],
  ['titan','넓적사슴벌레','곤충 젤리','번데기 허물'],
  ['hercules','헤라클레스장수풍뎅이','바나나 조각','번데기 허물']
]) test(name+' completes adoption, larval movement, eclosion, feeding, trace and sale',()=>{
  const game=openGame();
  clearStarter(game);
  adopt(game,name);
  assert.equal(game.nodes.tankTitle.textContent,name);
  if(kind==='titan'||kind==='hercules') {
    game.run('game.bug.sex="수컷"; game.bug.potential=species[game.bug.kind].sizes["수컷"][0]');
  }
  game.tab('shop');
  buy(game,'발효톱밥');buy(game,'발효톱밥');buy(game,food);
  game.tab('care');
  woodCare(game);game.frame(game.run('scene.entry?.duration??0')+firstDigTime(game));
  assert.equal(game.nodes.behavior.textContent,game.run('larvalTravelLabel[game.bug.kind]'));
  until(game,'isAdult()',woodCare);
  assert.match(game.nodes.card.children.map(node=>node.textContent).join(' '),/mm/);
  if(kind==='hercules') {
    const wings=()=>game.nodes.card.children.find(node=>node.textContent.startsWith('딱지날개')).textContent;
    assert.match(wings(),/올리브빛/);
    const humidity=game.element('humid');
    humidity.value='80';humidity.events.input();
    assert.match(wings(),/검은빛/);
    assert.match(openGame(game.save()).nodes.card.children.map(node=>node.textContent).join(' '),/검은빛/);
    humidity.value='79';humidity.events.input();
    assert.match(wings(),/올리브빛/);
  }
  const adultBefore=game.raster?.toBuffer('image/png');
  click(button(game.nodes.card,food+' 놓기'));
  game.frame(8500);
  day(game);
  assert.equal(game.run('game.food.left'),2);
  if(adultBefore) assert.notDeepEqual(game.raster.toBuffer('image/png'),adultBefore);
  click(button(game.nodes.next,trace+' 줍기'));
  game.tab('book');
  assert.match(game.nodes.count.textContent,/\/ 9종/);
  const guide=game.nodes.entries.children.find(card=>card.children[0].textContent===name);
  assert.match(guide.children.find(node=>node.tag==='canvas').attributes['aria-label'],new RegExp(trace));
  if(createCanvas) assert.ok(guide.children.find(node=>node.tag==='canvas').raster().toBuffer('image/png').length>1500);
  game.tab('care');sellAdult(game);
  const loaded=openGame(game.save());
  assert.equal(loaded.run('game.book.'+kind+'.adults.length'),1);
});

test('sawdust tunnels grow only at fresh sawdust, persist, and reset with new bedding',()=>{
  const game=openGame();
  woodCare(game);
  const entry=game.run('scene.entry?.duration??0');
  game.frame(entry+1200);
  assert.equal(game.run('game.floor.tunnels[0]'),0);
  game.frame(entry+firstDigTime(game));
  assert.ok(game.run('game.floor.tunnels[0]>0 && game.floor.tunnels[0]<1'));
  const saved=JSON.parse(game.save()).floor.tunnels[0];
  assert.ok(saved>0&&saved<=game.run('game.floor.tunnels[0]'));
  const loaded=openGame(game.save());
  assert.equal(loaded.run('game.floor.tunnels[0]'),saved);
  assert.equal(loaded.run(`(() => {
    const [rest,walk]=scene.outings[0].steps;
    return tunnelLarvalPose(scene,rest[1]+walk[1]/2,false).action;
  })()`),'tunnelWalk');
  assert.equal(loaded.run('game.floor.tunnels[0]'),saved);
  const first=game.run(`(() => {
    const {steps,duration}=scene.outings[0];
    const turn=steps.findIndex(([action])=>action==='turn');
    const beforeTurn=steps.slice(0,turn).reduce((sum,[,ms])=>sum+ms,0);
    return {beforeTurn,turnTime:steps[turn][1],returnTime:steps[turn+1][1],duration};
  })()`);
  game.frame(entry+first.beforeTurn+50);
  assert.equal(game.run('game.floor.tunnels[0]'),.5);
  assert.match(game.nodes.behavior.textContent,/방향을 바꾸는 중/);
  game.frame(entry+first.beforeTurn+first.turnTime+first.returnTime*.5);
  assert.match(game.nodes.behavior.textContent,/돌아가는 중/);
  game.frame(entry+first.duration+100);
  assert.match(game.nodes.behavior.textContent,/쉬는 중/);
  const firstRest=game.run('scene.lastPose.x');
  const direction=game.run('scene.direction');
  assert.ok((firstRest-game.run('game.floor.tunnelOrigin[0]'))*direction>0);
  const secondCut=game.run('scene.outings[1].steps.slice(0,2).reduce((sum,[,ms])=>sum+ms,0)');
  game.frame(entry+first.duration+secondCut+1100);
  assert.ok(game.run('game.floor.tunnels[0]>.5'));
  assert.equal(game.run('game.floor.left'),4,'several feeding bouts still use a single daily ration');
  const patrol=game.run('scene.outings.reduce((sum,outing)=>sum+outing.duration,0)');
  game.frame(entry+patrol+100);
  assert.match(game.nodes.behavior.textContent,/쉬는 중/);
  assert.ok((game.run('scene.lastPose.x')-firstRest)*direction>0);
  game.frame(entry+patrol+2000);
  assert.match(game.nodes.behavior.textContent,/빈 굴을 둘러보는 중/);
  assert.equal(game.run('game.floor.tunnels[0]'),1);
  assert.equal(game.run('game.floor.tunnels[1]'),0);

  day(game);
  assert.equal(game.run('game.floor.left'),3);
  const started=game.run('scene.started+(scene.entry?.duration??0)');
  const approach=game.run('scene.outings[0].steps.slice(0,2).map(([,ms])=>ms)');
  if(game.run('scene.outings[0].steps[1][0]==="tunnelWalk"')) {
    game.frame(started+approach[0]+approach[1]/2);
    assert.match(game.nodes.behavior.textContent,/남은 톱밥으로 이동/);
  }
  assert.equal(game.run('game.floor.tunnels[1]'),0);
  game.frame(started+firstDigTime(game));
  assert.ok(game.run('game.floor.tunnels[1]>0'));
  const beforeSkipping=game.run('JSON.stringify(game.floor.tunnels)');
  day(game);day(game);day(game);
  assert.equal(game.run('game.floor.left'),0);
  assert.equal(game.run('JSON.stringify(game.floor.tunnels)'),beforeSkipping);
  click(button(game.nodes.card,'발효톱밥 깔기'));
  assert.equal(game.run('game.floor.tunnels.every(progress=>progress===0)'),true);
});

test('skipping time or leaving the care tab does not carve uneaten sawdust',()=>{
  const game=openGame();
  woodCare(game);
  const entry=game.run('scene.entry.duration');
  game.frame(entry+4200);
  const progress=game.run('JSON.stringify(game.floor.tunnels)');
  game.tab('shop');
  game.frame(entry+80000);
  game.tab('care');
  assert.equal(game.run('JSON.stringify(game.floor.tunnels)'),progress);
  day(game);
  assert.equal(game.run('JSON.stringify(game.floor.tunnels)'),progress);
  assert.equal(game.run('scene.ration'),0,'resume from the connected incomplete branch');
});

test('larval growth rises while fed, then day advance commits the same growth once',()=>{
  const game=openGame();
  const label=game=>game.nodes.card.children[0].children[0].textContent;
  const note=game=>game.nodes.card.children[0].children[1].textContent;
  game.frame(6000);
  assert.match(label(game),/성장 0%/);
  assert.equal(note(game),'');
  woodCare(game);
  game.frame(28500);
  assert.match(label(game),/성장 50%/);
  assert.equal(note(game),'');
  assert.equal(button(game.nodes.next,'하루 보내기').disabled,true);
  assert.equal(game.run('game.bug.stage'),0);
  const loaded=openGame(game.save());
  assert.match(label(loaded),/성장 50%/);
  game.frame(51000);
  assert.match(label(game),/성장 100%/);
  assert.match(note(game),/하루 보내기/);
  assert.equal(button(game.nodes.next,'하루 보내기').disabled,false);
  assert.match(button(game.nodes.next,'하루 보내기').className,/day-ready/);
  assert.equal(game.run('game.floor.left'),4);
  day(game);
  assert.equal(game.run('game.bug.stage'),1);
  assert.equal(game.run('game.bug.progress'),0);
  assert.equal(game.run('game.floor.left'),3);
  assert.equal(note(game),'');
  assert.equal(button(game.nodes.next,'하루 보내기').disabled,true);
  assert.equal(button(game.nodes.next,'하루 보내기').className,'primary day-advance');
  climate(game);
  game.frame(96000);
  assert.match(label(game),/성장 50%/);
  assert.match(note(game),/하루 보내기/);
});

test('care alerts highlight missing bedding, spent sawdust, and species-specific food',()=>{
  const notice=(game,text)=>descendant(game.nodes.card,node=>node.tag==='span'&&node.textContent===text);
  const game=openGame();
  assert.ok(notice(game,'바닥재 필요'));
  assert.match(button(game.nodes.card,'발효톱밥 깔기').className,/day-ready/);
  game.run('game.floor={kind:"wood",left:0};renderCare()');
  assert.ok(notice(game,'새 톱밥 필요'));
  click(button(game.nodes.card,'발효톱밥 깔기'));
  assert.equal(notice(game,'새 톱밥 필요'),undefined);

  game.run('game.bug=insect("silk");game.floor={kind:"paper",left:null};game.food=null;renderCare()');
  assert.ok(notice(game,'상점에서 먹이 보충'));
  game.run('game.inventory.leaf=1;renderCare()');
  assert.ok(notice(game,'먹이 보충 필요'));
  const leaf=button(game.nodes.card,'뽕잎 묶음 놓기');
  assert.match(leaf.className,/day-ready/);
  click(leaf);
  assert.equal(notice(game,'먹이 보충 필요'),undefined);

  game.run('game.bug=insect("flower");game.bug.stage=4;game.food=null;renderCare()');
  assert.ok(notice(game,'상점에서 먹이 보충'));
  assert.equal(button(game.nodes.card,'바나나 조각 놓기').disabled,true);
  assert.equal(button(game.nodes.next,'하루 보내기').disabled,false);
});

test('stressful pupation can leave lasting traits and block flight',()=>{
  const game=openGame();
  until(game,'isPupa(game.bug)',woodCare);
  climate(game);
  game.run('game.bug.sex="수컷";game.bug.pupaStress=8;game.bug.progress=2;Math.random=()=>0;renderCare()');
  day(game);
  assert.equal(game.run('isAdult()'),true);
  assert.equal(game.run('game.bug.traits.legs.length'),2);
  assert.equal(game.run('game.bug.traits.horn'),'none');
  assert.equal(game.run('game.bug.traits.wing'),0);
  assert.equal(game.run('makeScene(game.bug,0).phases.some(step=>step.action==="fly")'),false);
  const restored=openGame(game.save());
  assert.equal(restored.run('game.book.beetle.adults[0].traits.horn'),'none');
  assert.ok(descendant(restored.nodes.card,node=>node.tag==='small'&&node.textContent.includes('비행 불가')));
  assert.equal(restored.run(`(() => {
    const rolls=[.01,.9,.9,.1,.95];Math.random=()=>rolls.shift();
    return emergenceTraits(game.bug).horn;
  })()`),'short');
});

test('climate and mold cause separate losses, and moldy bedding can be replaced early',()=>{
  const cold=openGame();
  woodCare(cold);
  cold.run('game.temp=18;game.humid=35;Math.random=()=>0;renderCare()');
  day(cold);
  assert.equal(cold.run('game.bug.death.cause'),'climate');
  assert.equal(cold.run('game.book.beetle.losses.climate'),1);
  click(button(cold.nodes.next,'사육통 정리'));
  assert.equal(cold.run('game.bug'),null);

  const mold=openGame();
  woodCare(mold);
  mold.run('game.floor.wetDays=1;game.humid=80;const rolls=[.9,0];Math.random=()=>rolls.shift()??.9;renderCare()');
  day(mold);
  assert.equal(mold.run('game.floor.mold'),1);
  assert.ok(mold.run('game.floor.left>0'));
  click(button(mold.nodes.card,'발효톱밥 깔기'));
  assert.equal(mold.run('game.floor.mold'),undefined);
  climate(mold);
  mold.run('game.floor.mold=2;Math.random=()=>0;renderCare()');
  day(mold);
  assert.equal(mold.run('game.bug.death.cause'),'mold');
});

test('a rare cordyceps infection yields one sale after the insect dies',()=>{
  const game=openGame();
  woodCare(game);
  game.run('game.floor.wetDays=1;game.humid=80;const rolls=[0,.9];Math.random=()=>rolls.shift()??.9;renderCare()');
  day(game);
  assert.equal(game.run('game.bug.infectionDays'),1);
  assert.equal(game.run('game.bug.death'),undefined);
  climate(game);day(game);day(game);
  assert.equal(game.run('game.bug.death.cause'),'cordyceps');
  assert.equal(game.run('game.book.beetle.losses.cordyceps'),1);
  const loaded=openGame(game.save());
  const balance=loaded.run('game.coins');
  const sale=button(loaded.nodes.next,'동충하초 판매');
  click(sale);click(sale);
  assert.equal(loaded.run('game.coins'),balance+160);
  assert.equal(loaded.run('game.bug'),null);
});

test('laying bedding, moving to the next day, and putting down food keep the larva at its current position',()=>{
  const position=game=>game.run('JSON.stringify([scene.lastPose.x,scene.lastPose.y])');
  const game=openGame();
  game.frame(4100);
  const onSurface=position(game);
  woodCare(game);
  assert.equal(position(game),onSurface);
  const entry=game.run('scene.entry.duration');
  game.frame(4100+entry+4100);
  const inTunnel=position(game);
  assert.notEqual(inTunnel,onSurface);
  day(game);
  assert.equal(game.run('game.bug.stage'),1);
  assert.equal(position(game),inTunnel);

  const silk=openGame();
  clearStarter(silk);
  adopt(silk,'누에');
  silk.tab('shop');buy(silk,'사육용 종이');buy(silk,'뽕잎 묶음');
  silk.tab('care');
  click(button(silk.nodes.card,'사육용 종이 깔기'));
  silk.frame(5600);
  const beforeFeeding=position(silk);
  click(button(silk.nodes.card,'뽕잎 묶음 놓기'));
  assert.equal(position(silk),beforeFeeding);
  silk.frame(6100);
  assert.ok(silk.run('scene.lastPose.x')>JSON.parse(beforeFeeding)[0],
    'The silkworm should head toward the leaves from where it was');
  silk.frame(5600+silk.run('scene.entry.duration')+50);
  assert.equal(silk.run('scene.lastPose.action'),'eat');
});

test('food drawings shrink only during eating and carry the committed quantity into the next day',()=>{
  for(const [kind,stage,key,left,use] of [
    ['beetle','species.beetle.instars+1','jelly',3,1],
    ['flower','species.flower.instars+1','banana',3,1],
    ['silk','0','leaf',4,1],['silk','4','leaf',4,2],['silk','4','blueFeed',3,3]
  ]) {
    const game=openGame();
    const sample=JSON.parse(game.run(`JSON.stringify((()=>{
      game.bug=insect('${kind}');
      game.bug.stage=${stage};
      game.bug.size=species['${kind}'].sizes[game.bug.sex][0];
      game.floor={kind:species['${kind}'].substrate};
      if(products['${key}'].dye) {
        game.bug.colorFeed='${key}';
        game.inventory['${key}']=1;
      } else game.food={kind:'${key}',left:${left}};
      let amount;
      const result=[];
      const original=visibleFoodAmount;
      try {
        visibleFoodAmount=(...args)=>(amount=original(...args));
        drawFood(game.bug,{action:'crawl'},0);
        drawFood(game.bug,{action:'eat'},100);
        result.push(amount);
        for(let now=200;now<=1700;now+=100) drawFood(game.bug,{action:'eat'},now);
        result.push(amount);
        drawFood(game.bug,{action:'rest'},1800);
        result.push(amount);
        result.push(products['${key}'].dye?game.inventory['${key}']:game.food.left);
        game.bug.larvalToday={elapsed:larvalDayMs,growth:.5};
        Math.random=()=>.99;
        advance();
        drawFood(game.bug,{action:'rest'},1900);
        result.push(amount);
      } finally {visibleFoodAmount=original;}
      return result;
    })())`));
    assert.equal(sample[0],left);
    assert.ok(Math.abs(sample[1]-(left-.94*use))<1e-9);
    assert.equal(sample[2],sample[1]);
    assert.equal(sample[3],key==='blueFeed'?1:left);
    assert.equal(sample[4],left-use);
  }
});

test('placing or replenishing adult food preserves position and leads directly to the dish',()=>{
  for(const [kind,key] of [['beetle','jelly'],['flower','banana']]) {
    const seed=openGame();
    seed.run(`game.bug=insect('${kind}');game.bug.stage=species.${kind}.instars+1;
      game.bug.size=species.${kind}.sizes[game.bug.sex][0];game.food=null;
      game.inventory.${key}=2;update()`);
    for(const time of [2450,6800]) {
      const game=openGame(seed.save());
      game.frame(time);
      const previous=JSON.parse(game.run('JSON.stringify(scene.lastPose)'));
      game.run(`applySupply('${key}')`);
      assert.equal(game.run('scene.lastPose.x'),previous.x);
      assert.equal(game.run('scene.lastPose.y'),previous.y);
      game.frame(time+400);
      assert.ok(game.run('scene.lastPose.x')>previous.x);
      game.frame(time+game.run('scene.entry.duration')+50);
      assert.equal(game.run('scene.lastPose.x'),482);
      assert.equal(game.run('scene.lastPose.y'),209);
      assert.equal(game.run('scene.lastPose.action'),'eat');
      const beforeReplacing=game.run('JSON.stringify(scene.lastPose)');
      game.run(`game.food.mold=true;applySupply('${key}')`);
      assert.equal(game.run('JSON.stringify(scene.lastPose)'),beforeReplacing);
    }
  }
});

test('fresh sawdust starts solid and the larva digs its first tunnel from its current position',()=>{
  const game=openGame();
  game.frame(4200);
  const before=game.run('JSON.stringify([scene.lastPose.x,scene.lastPose.y])');
  woodCare(game);
  assert.equal(game.run('JSON.stringify([game.floor.entry.x,game.floor.entry.y])'),before);
  assert.equal(game.run('game.floor.entry.progress'),0);
  const drawn=()=>game.run(`(() => {
    const original=line;
    const paths=[];
    try {
      line=(points)=>paths.push(points);
      drawSawdustTunnels(game.floor,scene.lastPose);
    } finally {line=original;}
    return paths;
  })()`);
  assert.equal(drawn().length,0);
  const started=game.run('scene.started+scene.entry.firstTurn');
  game.frame(started+700);
  assert.match(game.nodes.behavior.textContent,/톱밥을 먹으며 아래로 파고드는 중/);
  assert.ok(game.run('scene.lastPose.y>game.floor.entry.y'));
  assert.ok(game.run('scene.lastPose.digAngle>0'));
  assert.deepEqual(Array.from(drawn(),path=>JSON.stringify(path[0])),[before,before]);
  assert.equal(game.run('game.floor.tunnels.every(progress=>progress===0)'),true);
  const end=game.run('scene.started+scene.entry.duration');
  game.frame(end+firstDigTime(game));
  assert.equal(game.run('game.floor.entry.progress'),1);
  assert.ok(game.run('game.floor.tunnels[0]>0'));
  const loaded=openGame(game.save());
  assert.equal(loaded.run('game.floor.entry.progress'),1);
});

test('fresh bedding chooses a direction and routes, with shorter and narrower cuts for small larvae',()=>{
  const layBedding=(value,stage=0)=>{
    const game=openGame();
    game.run(`Math.random=()=>${value};game.bug.stage=${stage};renderCare()`);
    woodCare(game);
    return game;
  };
  const left=layBedding(.2);
  const right=layBedding(.8);
  assert.equal(left.run('scene.direction'),-1);
  assert.equal(right.run('scene.direction'),1);
  assert.notEqual(left.run('JSON.stringify(game.floor.routes)'),right.run('JSON.stringify(game.floor.routes)'));
  assert.equal(openGame(left.save()).run('JSON.stringify(game.floor.routes)'),left.run('JSON.stringify(game.floor.routes)'));
  const large=layBedding(.2,2);
  assert.ok(large.run('scene.cut.length')>left.run('scene.cut.length')*1.6);
  assert.ok(large.run('game.floor.width')>left.run('game.floor.width')*3);
  for(const game of [left,right]) {
    game.frame(game.run('scene.entry.duration')+firstDigTime(game));
    assert.equal(game.run('scene.lastPose.facing'),game.run('scene.direction'));
    assert.ok(game.run('drawSawdustTunnels(game.floor,scene.lastPose).every(tunnel=>tunnel.width===game.floor.width)'));
    const width=game.run('game.floor.width');
    day(game);
    assert.ok(game.run('game.floor.width')>width);
    assert.equal(game.run('scene.ration'),0);
  }
});

test('larva body follows a tunnel bend, and the new cut reaches the mouth',()=>{
  const game=openGame();
  woodCare(game);
  const result=game.run(`(() => {
    let time=0;
    for(const [action,ms] of scene.outings[0].steps) {
      if(action==='forage') {time+=ms/2;break;}
      time+=ms;
    }
    const pose=tunnelLarvalPose(scene,time,false);
    const tip=tunnelPoint(scene.cut,scene.cut.length*game.floor.tunnels[0]);
    const path=measureTunnel([[100,240],[140,240],[180,265]]);
    const distance=path.length*.48;
    const [x,y]=tunnelPoint(path,distance);
    const body=[{x:-22,y:0,angle:0},{x:0,y:0,angle:0},{x:22,y:0,angle:0}];
    bendLarvaAlongTunnel(body,{x,y,tunnelPath:path,tunnelDistance:distance,tunnelScale:1,facing:1},false);
    return {nose:pose.nose,tip,body,action:pose.action};
  })()`);
  assert.equal(result.action,'forage');
  assert.ok(Math.hypot(result.nose[0]-result.tip[0],result.nose[1]-result.tip[1])<.01);
  assert.ok(result.body[2].y-result.body[0].y>3);
  assert.notEqual(result.body[2].angle,result.body[0].angle);
});

test('a larva turning underground is composited through the excavated tunnel interior',()=>{
  const game=openGame();
  const result=game.run(`(() => {
    const originalMask=burrowMask,originalLarva=burrowLarva;
    const originalDraw=drawInsect;
    const layers=[];
    const fake=(overrides={})=>new Proxy(overrides,{get:(target,key)=>target[key]??(()=>{})});
    const maskCanvas={},larvaCanvas={};
    try {
      burrowMask=fake({canvas:maskCanvas,stroke(){layers.push(['interior',this.lineWidth]);},fillRect(){layers.push(['surface']);}});
      burrowLarva=fake({canvas:larvaCanvas,drawImage(image){layers.push(['mask',image===maskCanvas,this.globalCompositeOperation]);}});
      drawInsect=(_bug,_pose,g)=>layers.push(['larva',g===burrowLarva]);
      drawLarvaInBurrow(game.bug,{x:170,y:252,action:'turn'},[{exposed:[[154,252],[235,252]]}]);
      return JSON.stringify(layers);
    } finally {
      burrowMask=originalMask;burrowLarva=originalLarva;drawInsect=originalDraw;
    }
  })()`);
  assert.deepEqual(JSON.parse(result),[['interior',29],['larva',true],['mask',true,'destination-in']]);
});

test('pupation and shed skin stay at the larva position, and shadows stay above the sawdust',()=>{
  const game=openGame();
  const hasShadow=()=>game.run(`(() => {
    const original=oval;
    let drawn=false;
    try {
      oval=(x,y,rx,ry,angle,fill)=>{if(fill==='#52453245') drawn=true;};
      draw();
    } finally {oval=original;}
    return drawn;
  })()`);
  assert.equal(hasShadow(),true);
  woodCare(game);
  game.run('game.bug.stage=2;game.bug.progress=1;renderCare()');
  game.frame(24000);
  assert.ok(game.run('scene.lastPose.y>=221'));
  assert.equal(hasShadow(),false);
  const pose=game.run('JSON.stringify([scene.lastPose.x,scene.lastPose.y])');
  day(game);
  assert.equal(game.run('isPupa(game.bug)'),true);
  assert.equal(game.run('JSON.stringify([scene.lastPose.x,scene.lastPose.y])'),pose);
  const loaded=openGame(game.save());
  assert.equal(loaded.run('JSON.stringify([scene.lastPose.x,scene.lastPose.y])'),pose);
  until(loaded,'isAdult()',climate);
  assert.equal(loaded.run('JSON.stringify([game.bug.pupaSite.x,game.bug.pupaSite.y])'),pose);
  const emerging=JSON.parse(loaded.run('JSON.stringify([0,1550,3400,3500].map(time=>currentPose(time)))'));
  assert.equal(emerging[0].action,'emerge');
  assert.deepEqual([emerging[0].x,emerging[0].y],JSON.parse(pose));
  assert.ok(emerging[1].y<emerging[0].y);
  assert.ok(emerging[1].exitOpening>emerging[1].exitProgress);
  assert.equal(emerging[2].action,'emerge');
  assert.ok(emerging[2].y<221);
  assert.equal(emerging[3].y,209);
  assert.equal(emerging[3].facing,emerging[2].facing);
  assert.ok(loaded.run('game.floor.pupaChamber'));
  const shell=loaded.run(`(() => {
    const original=paintPupa;
    let shed=false;
    try {paintPupa=(_g,_bug,_plate,isShed)=>{shed=isShed;};draw();}
    finally {paintPupa=original;}
    return shed;
  })()`);
  assert.equal(shell,true);
});

test('each underground pupa emerges from its own chamber and reaches the surface',()=>{
  for(const kind of ['beetle','stag','titan','flower','hercules','antlion']) {
    const game=openGame();
    game.run(`
      Math.random=()=>.99;
      const spec=species['${kind}'];
      Object.assign(game.bug,{
        kind:'${kind}',stage:spec.instars,progress:spec.days[spec.instars]-1,
        potential:spec.sizes[game.bug.sex][1],pupaSite:{x:300,y:258,facing:1},
        turns:5,care:5
      });
      game.floor={kind:spec.substrate,left:4,pitReady:true,pupaChamber:true};
      renderCare();
    `);
    climate(game);
    day(game);
    assert.ok(game.run('isAdult()'),kind);
    assert.equal(game.run('currentPose(0).action'),'emerge',kind);
    assert.equal(game.run('currentPose(0).x'),300,kind);
    assert.equal(game.run('currentPose(0).y'),258,kind);
    assert.ok(game.run('currentPose(1800).y<258'),kind);
    assert.equal(game.run('currentPose(3500).y'),209,kind);
  }
});

test('stage and species lengths share a scale, including larger Hercules beetles',()=>{
  const game=openGame();
  const [pupae,adults,larvae,silk]=JSON.parse(game.run(`JSON.stringify((()=>{
    const sex=Object.keys(species.beetle.sizes).at(-1);
    const adult=kind=>({kind,sex,potential:species[kind].sizes[sex][1]});
    const beetle=adult('beetle'), hercules=adult('hercules');
    return [pupalLength(hercules)/pupalLength(beetle),
      adultScale(hercules)*148/(adultScale(beetle)*122),
      larvalScale({kind:'hercules',stage:2})*114/(larvalScale({kind:'beetle',stage:2})*110),
      cocoonScale({kind:'silk'})*58/pixelsPerMillimetre];
  })())`));
  assert.ok(pupae>1.7,pupae);
  assert.ok(adults>1.6,adults);
  assert.ok(larvae>1.8,larvae);
  assert.ok(Math.abs(silk-32)<1e-8,silk);
});

test('rhinoceros beetle grubs show a blue-grey rear and warm up near pupation',()=>{
  const game=openGame();
  const colors=JSON.parse(game.run(`JSON.stringify((()=>{
    const original=specimenGradient;
    const gradients=[];
    try {
      specimenGradient=(g,x,y,bottomX,bottomY,colors)=>{
        gradients.push(colors);
        return original(g,x,y,bottomX,bottomY,colors);
      };
      paintLarva(ctx,{kind:'beetle',stage:2,progress:1},{action:'crawl',phase:0});
    } finally {specimenGradient=original;}
    const tints=[
      beetlePrepupaTint({stage:1,progress:1.9}),
      beetlePrepupaTint({stage:2,progress:1}),
      beetlePrepupaTint({stage:2,progress:1.8}),
      beetlePrepupaTint({stage:3,progress:0})
    ];
    return {gradients,tints};
  })())`));
  assert.equal(colors.gradients.filter(stops=>stops.includes('#67798691')).length,3);
  assert.equal(colors.tints[0],0);
  assert.equal(colors.tints[1],0);
  assert.ok(colors.tints[2]>.65&&colors.tints[2]<1);
  assert.equal(colors.tints[3],1);
});

test('live pupae flex their abdomen before they start rocking ahead of emergence',()=>{
  const game=openGame();
  const samples=JSON.parse(game.run(`JSON.stringify((()=>{
    const bug={kind:'beetle',stage:species.beetle.instars,progress:0,pupaSite:{x:282,y:255,facing:-1}};
    const scene={bug,ground:260,pupa:true};
    const building=poseInScene(scene,2000);
    const early=poseInScene(scene,3400+1810);
    const idle=poseInScene(scene,3400+3500);
    bug.progress=1;
    const hard=poseInScene(scene,1520);
    bug.progress=2;
    const late=[1040,1250,1560,1810].map(time=>poseInScene(scene,time).pupaMotion.rock);
    reducedMotion.matches=true;
    const still=poseInScene(scene,1450);
    return {building,early,idle,hard,late,still};
  })())`));
  assert.equal(samples.building.action,'dig');
  assert.equal(samples.building.pupaMotion,undefined);
  assert.equal(samples.early.action,'pupa');
  assert.deepEqual([samples.early.x,samples.early.y,samples.early.facing],[282,255,-1]);
  assert.equal(samples.early.pupaMotion.rock,0);
  assert.ok(samples.early.pupaMotion.abdomen>2);
  assert.equal(samples.idle.pupaMotion,undefined);
  assert.equal(samples.hard.pupaMotion.abdomen,0);
  assert.ok(samples.hard.pupaMotion.rock>0);
  assert.deepEqual(samples.late.map(Math.sign),[1,-1,1,-1]);
  assert.equal(samples.still.pupaMotion,undefined);
});

test('silkworms keep their dyed skin while spinning and only live cocoons show a translucent pupa',()=>{
  const game=openGame();
  const samples=JSON.parse(game.run(`JSON.stringify((()=>{
    const gradient=specimenGradient,pupa=paintPupa;
    const colors=[],contents=[];
    const trace=new Proxy({globalAlpha:1,save(){},restore(){this.globalAlpha=1;}},
      {get:(target,key)=>target[key]??(()=>({addColorStop(){}}))});
    try {
      specimenGradient=(g,x0,y0,x1,y1,stops)=>{
        colors.push(stops);
        return gradient(g,x0,y0,x1,y1,stops);
      };
      for(const cocoonColor of ['blue','purple']) {
        const bug={kind:'silk',stage:4,progress:2,cocoonColor,colorMeals:2};
        const start=colors.length;
        paintSilkworm(trace,bug,{action:'rest'},false);
        const restingSkin=colors[start];
        bug.stage=species.silk.instars;
        bug.progress=0;
        const spin=colors.length;
        drawPupa(bug,{x:200,y:209,building:.5,phase:2,action:'spin',facing:1});
        contents.push({restingSkin,restingFace:colors[start+1],spinningSkin:colors[spin],spinningFace:colors[spin+1],
          expected:silkColors[cocoonColor].strong});

        const inside=[];
        paintPupa=(g,occupant,_plate,_shed,abdomen)=>inside.push([g.globalAlpha,occupant.progress,abdomen]);
        bug.progress=1;
        const motion={abdomen:1.2,rock:0};
        drawCocoon(trace,200,209,1,cocoonColor,false,motion,bug);
        drawCocoon(trace,200,209,1,cocoonColor,true,motion,bug);
        contents.at(-1).inside=inside;
      }
    } finally {specimenGradient=gradient;paintPupa=pupa;}
    return contents;
  })())`));
  for(const {restingSkin,restingFace,spinningSkin,spinningFace,expected,inside} of samples) {
    assert.deepEqual(restingSkin,expected);
    assert.deepEqual(restingFace,expected);
    assert.deepEqual(spinningSkin,expected);
    assert.deepEqual(spinningFace,expected);
    assert.deepEqual(inside,[[.4,1,1.2]]);
  }
});

test('live cocoon covers move while empty shells keep their original angle',()=>{
  const game=openGame();
  const angles=JSON.parse(game.run(`JSON.stringify((()=>{
    const expected=[];
    const trace=new Proxy({rotate(angle){expected.push(angle);}},
      {get:(target,key)=>target[key]??(()=>({addColorStop(){}}))});
    const motion={abdomen:2.8,rock:.05};
    drawCocoon(trace,0,0,1,'white',false,motion);
    drawCocoon(trace,0,0,1,'white',true,motion);
    drawEarthenCocoon(trace,0,0,1,false,motion);
    drawEarthenCocoon(trace,0,0,1,true,motion);
    return expected;
  })())`));
  assert.deepEqual(angles.map(angle=>angle.toFixed(4)),['-0.0900','-0.1400','-0.1225','-0.1600']);
});

test('beetle larvae keep the tail behind the abdomen in both directions and while digging a pupa chamber',()=>{
  const game=openGame();
  const frames=game.run(`['beetle','stag','titan','hercules','flower'].flatMap(kind=>{
    const bug={kind,stage:2};
    const scene=makeLarvalScene(bug,0,260,'wood',true);
    const originalOval=specimenOval;
    const samples=[];
    let segments=[];
    const capture=(action,drawFrame)=>{
      segments=[];
      drawFrame();
      samples.push({kind,action,segments});
    };
    try {
      specimenOval=(g,x,y,rx,ry,_angle,_fill,edge)=>{if(rx===ry&&edge==='#a98b65') segments.push({x,y});};
      let start=0;
      for(const step of scene.phases) {
        if(step.action!=='turn') {
          for(let i=0;i<32;i++) {
            const pose=larvalPose(scene,start+step.ms*i/32,false);
            capture(step.action,()=>drawInsect(bug,pose));
          }
        }
        start+=step.ms;
      }
      for(const phase of [0,Math.PI/2,Math.PI,3*Math.PI/2]) {
        capture('dig',()=>drawPupa({kind,stage:3},{x:312,y:260,building:.5,phase,action:'dig'}));
      }
    } finally {
      specimenOval=originalOval;
    }
    return samples;
  })`);
  for(const {kind,action,segments} of frames) {
    assert.equal(segments.length,10);
    assert.ok(segments.every(({x},i)=>i===0||x>segments[i-1].x),kind+' '+action+' tail stays behind the next segment');
    assert.ok(Math.abs(segments[0].y-segments[3].y)<4,kind+' '+action+' tail follows the abdomen near the ground');
  }
});

test('larvae turn head first, with continuous joint positions on both sides of the turn',()=>{
  const game=openGame();
  for(const facing of [1,-1]) {
    const samples=game.run(`Array.from({length:101},(_,frame)=>{
      const segments=Array.from({length:10},(_,i)=>({x:-53+i*10.2,y:5}));
      return turnLarvalSegments(segments,frame/100,${facing},false);
    })`);
    assert.equal(samples[0].at(-1).yaw,facing);
    assert.equal(samples[50].at(-1).yaw*facing<0,true,'head has turned past the frontal pose');
    assert.equal(samples[50][0].yaw*facing>0,true,'tail still follows the original direction');
    assert.ok(samples[31].at(-1).forward>.99,'head has its own frontal pose');
    assert.ok(Math.abs(samples[50].at(-1).y-samples[50][0].y)>15,'body has a visible bend in depth');
    assert.equal(samples[100][0].yaw,-facing);
    for(let frame=1;frame<samples.length;frame++) {
      for(let i=0;i<10;i++) {
        const a=samples[frame-1][i], b=samples[frame][i];
        assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<4,'joint does not jump across frames');
      }
    }
    assert.ok(Math.abs(samples[100].at(-1).x+samples[0].at(-1).x)<.001,'exit lines up with the opposite profile');
  }
});

test('a turning silkworm keeps round body sections without cutting out overlaps',()=>{
  const game=openGame();
  const frames=JSON.parse(game.run(`JSON.stringify((()=>{
    const frames=[];
    const original=traceSilkwormBody;
    try {
      traceSilkwormBody=(_g,segments,outline)=>{
        if(outline) return;
        const ellipses=[], joins=[];
        let points=[];
        const recorder={
          beginPath(){},
          moveTo(x,y){points=[[x,y]];},
          ellipse(x,y,rx,ry,_angle,_start,_end,counterclockwise){ellipses.push({x,y,rx,ry,counterclockwise});},
          lineTo(x,y){points.push([x,y]);},
          closePath(){if(points.length===4) joins.push(points);}
        };
        original(recorder,segments);
        frames.push({ellipses,joins,yaws:segments.map(segment=>segment.yaw)});
      };
      for(const facing of [1,-1]) {
        for(const turnProgress of [0,.25,.4,.5,.6,.75,1]) {
          paintLarva(ctx,{kind:'silk',stage:4},{action:'turn',facing,turnProgress});
        }
      }
    } finally {traceSilkwormBody=original;}
    return frames;
  })())`));
  assert.equal(frames.length,14);
  const rest=frames[0].ellipses;
  const span=frame=>Math.max(...frame.ellipses.map(({x})=>x))-Math.min(...frame.ellipses.map(({x})=>x));
  for(const [offset,facing] of [[0,1],[7,-1]]) {
    const early=frames[offset+1],midturn=frames[offset+3];
    assert.ok(early.yaws.at(-1)*facing<-.7);
    assert.equal(early.yaws[0],facing);
    assert.ok(span(midturn)>span(frames[offset])*.4,'The bent body still has visible width halfway through');
  }
  for(const {ellipses,joins} of frames) {
    assert.equal(ellipses.length,12);
    assert.equal(joins.length,11);
    for(const [index,{rx,ry,counterclockwise}] of ellipses.entries()) {
      assert.equal(rx,rest[index].rx);
      assert.equal(ry,rest[index].ry);
      assert.equal(Boolean(counterclockwise),false);
    }
    for(const [index,quad] of joins.entries()) {
      const signedArea=quad.reduce((area,[x,y],i)=>{
        const [nextX,nextY]=quad[(i+1)%quad.length];
        return area+x*nextY-nextX*y;
      },0);
      assert.ok(signedArea>0,'The bridge and segment paths must add to each other');
      assert.ok(Math.abs(Math.hypot(quad[1][0]-quad[2][0],quad[1][1]-quad[2][1])-2*ellipses[index+1].ry)<1e-9);
    }
  }
});

test('nearer silkworm segments cover the tucked tail until it straightens on either side',()=>{
  const game=openGame();
  const turns=JSON.parse(game.run(`JSON.stringify([1,-1].map(facing=>{
    const radii=[5.4,7.6,8.6,9.1,9.4,9.6,9.6,9.1,8.9,9.2,8.6,7.3];
    const body=radii.map((radius,i)=>({x:40+(i-11)*7.55,y:2,radius}));
    const folded=turnSilkwormSegments(body,.8,facing);
    const straight=turnSilkwormSegments(body,1,facing);
    const masks=silkwormOccluders(folded);
    const tail=folded[0];
    const covered=masks[0].some(({x,y,radius})=>Math.hypot(tail.x-x,tail.y-y)<radius*.93);
    const clips=[];
    const canvas=new Proxy({clip(rule){clips.push(rule);}},
      {get:(target,key)=>target[key]??(()=>({addColorStop(){}}))});
    paintLarva(canvas,{kind:'silk',stage:4},{action:'turn',phase:0,facing,turnProgress:.8});
    return {covered,maskedHorn:masks[1].length>0,tail:tail.x*facing,end:straight[0].x*facing,
      straightMasks:silkwormOccluders(straight).flat().length,clips:clips.filter(rule=>rule==='evenodd').length};
  }))`));
  for(const turn of turns) {
    assert.equal(turn.covered,true);
    assert.equal(turn.maskedHorn,true);
    assert.ok(turn.end-turn.tail>12);
    assert.equal(turn.straightMasks,0);
    assert.ok(turn.clips>0);
  }
});

test('larva head shading travels with the head during a turn',()=>{
  const game=openGame();
  for(const kind of ['beetle','silk','flower']) {
    const frames=game.run(`(() => {
      const gradient=specimenGradient, oval=specimenOval;
      const frames=[];
      try {
        specimenGradient=(_g,x0,y0,x1,y1,colors)=>({x0,y0,x1,y1,colors});
        specimenOval=(_g,x,y,_rx,ry,_angle,fill,edge)=>{
          if(edge==='#755638') frames.push({x,y,ry,fill});
        };
        for(const turnProgress of [0,.15,.31,.5,.7,1]) {
          paintLarva(ctx,{kind:${JSON.stringify(kind)},stage:0},{action:'turn',facing:1,turnProgress});
        }
      } finally {
        specimenGradient=gradient;
        specimenOval=oval;
      }
      return frames;
    })()`);
    assert.equal(frames.length,6);
    assert.ok(frames[0].x>frames.at(-1).x);
    for(const {x,y,ry,fill} of frames) {
      assert.equal(fill.x0,x);
      assert.equal(fill.x1,x);
      assert.ok(Math.abs(fill.y0-y+ry)<1e-9);
      assert.ok(Math.abs(fill.y1-y-ry)<1e-9);
      assert.deepEqual(fill.colors,frames[0].fill.colors);
    }
  }
});

test('surface insect foot height meets the shadow at both ends of its size range',()=>{
  const game=openGame();
  assert.equal(game.run(`Object.keys(species).every(kind=>{
    const spec=species[kind];
    const sex=Object.keys(spec.sizes)[0];
    return [0,adultStage(spec)].every(stage=>{
      const bug={kind,sex,stage,size:spec.sizes[sex][1]};
      const pose={x:300,y:209,ground:209,facing:1,action:'rest'};
      const {feet,scale,offset,sole}=groundContact(bug,pose);
      return Math.abs(pose.y+offset+feet*scale-sole)<1e-8&&sole===221;
    });
  })`),true);
});

test('antlion prey follows the pit wall, faces uphill while slipping, and stays caught',()=>{
  const game=openGame(null,undefined,{starter:'개미귀신'});
  game.run('game.floor={kind:"sand",pitReady:true};game.food={kind:"ants",left:3};scene=null;renderCare()');
  game.frame(0);
  const samples=JSON.parse(game.run(`JSON.stringify([1200,1800,3600,4350,4750].map(time=>{
    const pose=currentPose(time);
    return [pose.pitAngle,pose.action,pitAnt(pose.antTime,pose,larvalScale(game.bug))];
  }))`));
  assert.ok(samples.every(([angle])=>angle===-Math.PI/2));
  assert.equal(samples[0][2].facing,-1);
  assert.equal(samples[1][2].facing,1);
  assert.ok(samples[3][2].x<samples[2][2].x&&samples[3][2].y>samples[2][2].y);
  for(const [,,{x,y,angle}] of samples.slice(0,4)) {
    const contactX=x-4*Math.sin(angle),contactY=y+4*Math.cos(angle);
    assert.ok(Math.abs(contactY-game.run(`sandPitY(${contactX})`))<1e-8);
  }
  assert.equal(samples[4][1],'eat');
  assert.equal(samples[4][2].x,320);
  game.frame(6100);
  const reloaded=openGame(game.save());
  assert.equal(reloaded.run('game.food.caught'),1);
  assert.equal(reloaded.run('currentPose(12000).antTime'),null);
});

test('mantis catches two separate prey and leaves only surviving prey after reload',()=>{
  const game=openGame(null,undefined,{starter:'사마귀'});
  game.run('game.food={kind:"prey",left:3};scene=null;renderCare()');
  game.frame(0);
  assert.equal(game.run('scene.prey.length'),6);
  const captured=JSON.parse(game.run(`JSON.stringify(scene.phases.flatMap((step,index)=>step.prey===undefined
    ?[]:[currentPose(100+scene.phases.slice(0,index).reduce((time,phase)=>time+phase.ms,0)).preyHold]))`));
  assert.deepEqual(captured,[0,1]);
  game.frame(12000);
  assert.equal(game.run('game.food.caught'),2);
  assert.equal(game.run('game.food.left'),3);
  const reloaded=openGame(game.save());
  assert.equal(reloaded.run('currentPose(12000).caught'),2);
  assert.equal(reloaded.run('scene.phases.some(phase=>phase.action==="eat")'),false);
  assert.equal(reloaded.run('scene.prey.length-scene.lastPose.caught'),4);
});

for(const [name,kind,floor,food] of [
  ['개미귀신','antlion','마른 모래','먹이 개미'],
  ['사마귀','mantis','사육용 종이','작은 먹이곤충'],
  ['쌍별귀뚜라미','cricket','사육용 종이','곡물 배합사료']
]) test(name+' grows from the starter selection, takes its own food, and records an adult',()=>{
  const game=openGame(null,undefined,{starter:name});
  assert.equal(game.run('game.bug.kind'),kind);
  click(button(game.nodes.card, floor+' 깔기'));
  click(button(game.nodes.card,food+' 놓기'));
  climate(game);
  if(kind==='antlion') {
    game.frame(1000);
    assert.equal(game.run('scene.lastPose.action'),'pitDig');
    game.frame(5000);
    assert.equal(game.run('scene.lastPose.action'),'pitWait');
    game.frame(9400);
    assert.equal(game.run('scene.lastPose.action'),'eat');
    assert.ok(openGame(game.save()).run('game.floor.pitReady'));
  } else {
    const expected=kind==='mantis'?'stalk':'hop';
    assert.ok(game.run(`scene.phases.some(step=>step.action==='${expected}')`));
    assert.ok(game.run('!stages().includes("번데기")'));
  }
  until(game,'isAdult()',current=>{
    climate(current);
    if(current.run('!nutrition(careNeeds(game.bug).food)')) click(button(current.nodes.card,food+' 놓기'));
  });
  assert.equal(game.run(`game.book.${kind}.adults.length`),1);
  assert.equal(game.run(`game.book.${kind}.seen.includes(species.${kind}.instars)`),true);
  if(kind==='antlion') {
    assert.equal(game.run('insectName(game.bug)'),'명주잠자리');
    click(button(game.nodes.next,'모래 고치 줍기'));
    assert.equal(game.run('game.book.antlion.sandCocoon'),true);
  } else {
    assert.equal(game.run('availableTrace(game.bug)'),null);
    if(kind==='cricket') {
      game.run('game.bug.sex="수컷";scene=null;renderCare()');
      assert.ok(game.run('scene.phases.some(step=>step.action==="chirp")'));
      assert.equal(game.run('soundForPose(game.bug,{action:"chirp"})'),'chirp');
    }
  }
  game.tab('book');
  assert.ok(game.nodes.entries.children.some(card=>card.children[0].textContent===name));
  game.tab('care');
  sellAdult(game);
  assert.equal(game.run('game.bug'),null);
});

test('first instars render much smaller, and all species grow on their own size curves',()=>{
  const game=openGame();
  const sizes=JSON.parse(game.run(`JSON.stringify(Object.entries(species).map(([kind,{instars}])=>{
    const sizes=[];
    for(let stage=0;stage<instars;stage++) {
      const canvas=new Proxy({scale(x){sizes.push(Math.abs(x));}},
        {get:(target,key)=>target[key]??(()=>({addColorStop(){}}))});
      drawInsect({kind,stage},{x:300,y:210,action:'rest',facing:1},canvas);
    }
    return {kind,sizes};
  }))`));
  for(const {sizes:curve} of sizes) {
    assert.ok(curve[0]<.25);
    assert.ok(curve[0]<curve.at(-1)*.34);
    assert.ok(curve.every((value,index)=>index===0||value>curve[index-1]));
  }
  const end=kind=>sizes.find(entry=>entry.kind===kind).sizes.at(-1);
  assert.ok(end('flower')<end('beetle')&&end('beetle')<end('hercules'));
});

test('all six larvae use their own stride and stop to turn instead of sliding backwards',()=>{
  const game=openGame();
  const gaits=game.run(`Object.keys(larvalGaits).map(kind=>{
    const bug={kind,stage:2};
    const ground=kind==='silk'?209:260;
    const scene=makeLarvalScene(bug,0,ground,kind==='silk'?'leaf':'wood',true);
    const [rest,out,feed,turn,back]=scene.phases;
    const strideStart=rest.ms+scene.gait.period;
    const turnStart=rest.ms+out.ms+feed.ms;
    const sample=(time,still=false)=>larvalPose(scene,time,still);
    return {kind,ground,period:scene.gait.period,turnTime:turn.ms,start:sample(strideStart),
      gathering:sample(strideStart+scene.gait.period/4),
      pushing:sample(strideStart+scene.gait.period/2),
      beforeTurn:sample(turnStart),towardsHome:sample(turnStart+turn.ms+back.ms/2),
      stillA:sample(0,true),stillB:sample(turnStart,true)};
  })`);
  assert.equal(new Set(Array.from(gaits,gait=>gait.period)).size,6);
  for(const {kind,ground,turnTime,start,gathering,pushing,beforeTurn,towardsHome,stillA,stillB} of gaits) {
    assert.ok(turnTime>=2400&&turnTime<=3200,kind+' has time to complete a gradual turn');
    assert.ok(gathering.x-start.x<pushing.x-gathering.x,kind+' gains speed during the push');
    assert.equal(beforeTurn.action,'turn');
    assert.equal(towardsHome.facing,-1);
    assert.ok(towardsHome.x<beforeTurn.x);
    if(kind==='silk') assert.equal(pushing.y,ground);
    else assert.ok(pushing.y>ground);
    if(kind==='flower') assert.equal(pushing.chipEffort,0);
    assert.deepEqual(stillA,stillB);
  }
  assert.equal(game.run('larvalFootstep(Math.PI,1).lift'),0);
  assert.ok(game.run('larvalFootstep(.3*Math.PI,1).lift')>.9);
});

for (const [food,selectName,color] of [
  [null,null,'white'],['치자색소 누에 사료','치자색소 누에 사료','blue'],['자색 컬러 사료','자색 컬러 사료','purple']
]) test('silkworm produces '+color+' cocoon and retains it in the journal',()=>{
  const game=openGame();
  clearStarter(game);
  adopt(game,'누에');
  game.tab('shop');
  buy(game,'사육용 종이');buy(game,'뽕잎 묶음');buy(game,'뽕잎 묶음');
  if(food){buy(game,food);buy(game,food);}
  game.tab('care');
  assert.equal(button(game.nodes.card,'치자색소 누에 사료'),undefined);
  click(button(game.nodes.card,'사육용 종이 깔기'));
  click(button(game.nodes.card,'뽕잎 묶음 놓기'));
  until(game,'game.bug.stage===4',climate);
  climate(game);
  if(food) {
    click(button(game.nodes.card,selectName));day(game);
    assert.equal(game.run('game.bug.colorMeals'),1);
    day(game);
    assert.equal(game.run('game.bug.colorMeals'),2);
  } else {
    click(button(game.nodes.card,'뽕잎 묶음 놓기'));
    day(game);day(game);
  }
  until(game,'isAdult()',climate);
  assert.equal(game.run('game.book.silk.cocoonColors.'+color),true);
  assert.equal(game.run('careNeeds(game.bug).food'),null);
  click(button(game.nodes.next,'빈 고치 줍기'));
  assert.ok(game.run(color==='white'?'game.book.silk.emptyCocoon':'game.book.silk["emptyCocoon-'+color+'"]'));
  sellAdult(game);
});
