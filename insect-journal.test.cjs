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

function openGame(saved = null) {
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
    querySelectorAll:selector=>selector==='[data-tab]'?tabs:shopTabs,
    getElementById:key=>allocated.findLast(node=>node.id===key)??(nodes[key]??=element())
  };
  const sandbox = vm.createContext({
    document,window:{matchMedia:()=>({matches:false}),confirm:()=>{throw Error('Unexpected browser confirmation');}},
    performance:{now:()=>now},requestAnimationFrame:function(callback){drawFrame=callback;},
    localStorage:{getItem:()=>saved,setItem:(_,value)=>{saved=value;}}
  });
  const run=source=>vm.runInContext(source,sandbox);
  vm.runInContext(script,sandbox);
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

test('shop tabs keep insects, supplies, and décor separate, including on reload',()=>{
  const game=openGame();
  game.tab('shop');
  assert.deepEqual(game.nodes.stock.children.map(card=>card.children[0].textContent),
    ['발효톱밥','사육용 종이','곤충 젤리','바나나 조각','뽕잎 묶음','치자색소 누에 사료','자색 컬러 사료']);
  game.category('insects');
  assert.deepEqual(game.nodes.stock.children.map(card=>card.children[0].textContent),
    ['장수풍뎅이 1령','누에 1령','왕사슴벌레 1령','흰점박이꽃무지 1령']);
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
  day(game);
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
  ['flower','흰점박이꽃무지','바나나 조각','톱밥 고치']
]) test(name+' completes adoption, larval movement, eclosion, feeding, trace and sale',()=>{
  const game=openGame();
  clearStarter(game);
  adopt(game,name);
  assert.equal(game.nodes.tankTitle.textContent,name);
  game.tab('shop');
  buy(game,'발효톱밥');buy(game,'발효톱밥');buy(game,food);
  game.tab('care');
  woodCare(game);game.frame(3600);
  assert.match(game.nodes.behavior.textContent,kind==='flower'?/등을 대고/:/톱밥을 파고/);
  until(game,'isAdult()',woodCare);
  assert.match(game.nodes.card.children.map(node=>node.textContent).join(' '),/mm/);
  const adultBefore=game.raster?.toBuffer('image/png');
  click(button(game.nodes.card,food+' 놓기'));
  game.frame(8500);
  day(game);
  assert.equal(game.run('game.food.left'),2);
  if(adultBefore) assert.notDeepEqual(game.raster.toBuffer('image/png'),adultBefore);
  click(button(game.nodes.next,trace+' 줍기'));
  game.tab('book');
  const guide=game.nodes.entries.children.find(card=>card.children[0].textContent===name);
  assert.match(guide.children.find(node=>node.tag==='canvas').attributes['aria-label'],new RegExp(trace));
  if(createCanvas) assert.ok(guide.children.find(node=>node.tag==='canvas').raster().toBuffer('image/png').length>1500);
  game.tab('care');sellAdult(game);
  const loaded=openGame(game.save());
  assert.equal(loaded.run('game.book.'+kind+'.adults.length'),1);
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
