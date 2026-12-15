// Local playground only. All data here concern invented six-column puzzles.
// Difficulty labels are exact shortest paths, not estimates of human effort.
import { bestByGaps, movesForOffsets } from '../shared/board-search.js';
import { replay } from '../engine/engine.js';

const roles = ['A','M','P','Q','B','C','D','E','F','H'];
const costs = [1,5,4,2,3,2,5,4,3,6];
const ascending = roles.map((_,i)=>i).sort((a,b)=>costs[a]-costs[b]);
const layouts = [
  ['ascending-demo','Ascending','Short paths first, then longer ones.',ascending],
  ['descending-demo','Descending','Long paths first, then shorter ones.',ascending.slice().reverse()],
  ['front-loaded-demo','Front-loaded','A hard start, a breather, then a second peak.',[9,1,2,3,0,6,7,4,8,5]],
  ['mixed-demo','Mixed','Alternate shorter and longer paths.',[3,6,8,2,0,9,4,7,5,1]],
  ['explicit-ids-demo','Mixed · variable rewards','Mixed order with 5, 10 or 15 coins per puzzle.',[3,6,8,2,0,9,4,7,5,1]],
];
// The terminal swap uses the end of the opening, never the end of play.
for (const start of ['A','H']) for (const j of [0,2,3]) {
  const seq = roles.map((_,i)=>i);
  const last=seq.length-1;
  const swap = i => { [seq[i],seq[last]]=[seq[last],seq[i]]; };
  if (start==='H') swap(0);
  if (j) swap(j-1);
  layouts.push([start+j,'Calibration · '+start+j,seq.map(i=>roles[i]).join(' · '),seq]);
}
export const designs = layouts.map(([id,name,label,indices])=>({
  id,name,label,indices,profile:indices.map(i=>costs[i]),
}));
const symbols=['AC','AG','AT','CG','CT','GT'];
const signature=p=>p.columns.slice().sort().join('/')+'|'+p.guides.map(x=>[...x].sort().join('')).join('/');
function stream(seed) {
  let s=seed>>>0;
  return n=>{
    s=(s+0x6d2b79f5)>>>0;
    let x=Math.imul(s^(s>>>15),s|1);
    x^=x+Math.imul(x^(x>>>7),x|61);
    return Math.floor(((x^(x>>>14))>>>0)*n/4294967296);
  };
}
function certify(puzzle, n, search=bestByGaps(puzzle,6)) {
  if (!search || search.best[n-1]>=puzzle.target || search.best[n]<puzzle.target)
    throw Error('Invalid playtest label');
  const offsets=search.config(n);
  // Always click the actual brick above contiguous spacers.
  const path=movesForOffsets(puzzle.columns,offsets);
  const columns=puzzle.columns.slice();
  for(const m of path) {
    const s=columns[m.col];
    while(s[m.pos]==='-') m.pos++;
    if(m.pos>=s.length) throw Error('Cannot place on an empty cell');
    columns[m.col]=s.slice(0,m.pos)+'-'+s.slice(m.pos);
  }
  const result=replay(puzzle,path);
  if(!result.ok || path.length!==n || result.detail.score<puzzle.target) throw Error('Failed playtest proof');
  return {puzzle,minMoves:n,solution:path.map(({col,pos,op})=>[col,pos,op])};
}

export function createPool(source){
  const seen=new Set();
  const original=[...source.practice,...source.puzzles];
  for(const p of original) seen.add(signature(p));
  if(seen.size!==original.length) throw Error('Duplicate board in playground');
  const random=stream(20261214);
  function generate(n) {
    for(;;) {
      const columns=Array.from({length:6},()=>Array.from({length:4},()=> 'ACGT'[random(4)]).join(''));
      const guides=Array.from({length:8},()=>symbols[random(symbols.length)]);
      const p={columns,guides,tokenLimit:6,heightCap:8,target:0};
      const key=signature(p);
      if(seen.has(key)) continue;
      const search=bestByGaps(p,6);
      if(!search || search.best[n]<=search.best[n-1]) continue;
      p.target=search.best[n-1]+1;
      seen.add(key);
      return certify(p,n,search);
    }
  }
  const practice=source.practice.map(p=>({...certify(p,2),reward:0}));
  const originals=[0,1,2,3,null,null,null,null,null,4];
  const opening=originals.map((i,k)=>({...(
    i==null ? generate(costs[k]) : certify(source.puzzles[i],costs[k])),role:roles[k]}));
  // Everyone can keep playing. A fresh balanced shuffle per six further
  // offers prevents either a final spike or a forced return to easy tasks.
  const tail=[], bag=[];
  function nextCost(){
    if(!bag.length){
      bag.push(1,2,3,4,5,6);
      for(let i=bag.length-1;i>0;i--){
        const j=random(i+1);
        [bag[j],bag[i]]=[bag[i],bag[j]];
      }
    }
    return bag.pop();
  }
  const rewardAt=(id,k)=>id==='explicit-ids-demo'?[5,10,10,15,15,10][k%6]:source.reward;
  // Only the public sandbox may vary a target on an existing layout.
  const options=new WeakMap();
  function targets(item) {
    if (!options.has(item.puzzle)) {
      const p=item.puzzle;
      const search=bestByGaps(p,p.tokenLimit);
      const levels=[];
      for(let target=p.target;target<=search.best.at(-1);target++){
        const minMoves=search.best.findIndex(score=>score>=target);
        levels.push({target,minMoves});
      }
      options.set(p,{levels,search});
    }
    return options.get(item.puzzle).levels;
  }
  function at(id,k,override=null){
    const design=designs.find(d=>d.id===id);
    if(!design || !Number.isSafeInteger(k) || k<0) throw Error('Unknown playground position');
    const i=k-opening.length;
    while(tail.length<=i)tail.push({...generate(nextCost()),role:'Pool '+(tail.length+1)});
    const item=i<0 ? opening[design.indices[k]] : tail[i];
    if (override!=null && override!==item.puzzle.target){
      const level=targets(item).find(x=>x.target===override);
      if(!level) throw Error('Target outside the verified range');
      const changed=certify({...item.puzzle,target:override},level.minMoves,options.get(item.puzzle).search);
      return {...changed,role:item.role,reward:rewardAt(id,k)};
    }
    return {...item,reward:rewardAt(id,k)};
  }
  return {practice,at,rewardAt,targets};
}
