import {REFERENCE_COLLECTION} from './reference-collection.js';
import {buildScenesA} from './reference-scenes-a.js';
import {buildScenesB} from './reference-scenes-b.js';
import {buildScenesC} from './reference-scenes-c.js';
import {buildStudioScenes} from './reference-scenes-studio.js';

// A fixed logical playfield and a fixed physics tick keep previews, seeks and exports identical.
const TAU = Math.PI * 2;
const DT = 1 / 90;
const WIDTH = 400;
const HEIGHT = 346;
const CX = 200;
const CY = 172;
const RADIUS = 146;
const ICE = ['#ff785e','#ffd26e','#65e5ae','#68cfff','#a48aff','#ff87c5'];
const common = ['speed','color','secondary_color','ball_size','timer','goal'];
const info = (name, goal, round, options) => ({
  name, goal, round, options: [...common,...options].map(key => 'animation_' + key),
});

const legacyInfo = {
  rings: info('Кольца','Пройди все кольца',24,['count','gravity','ring_count','ring_gap','ring_offset','ring_width','spin']),
  spiral: info('Спираль','Разбей всё стекло',22,['gravity']),
  arena: info('Поглощение','Останется один',23,['count']),
  trail: info('След','Выдержи 16 отскоков',21,['gravity']),
  territory: info('Квадраты','Захвати 72 клетки',24,[]),
  trap: info('Ловушка','Выберись из ловушки',23,['spin','ring_gap']),
  shaft: info('Шахта','Доберись до финиша',22,['gravity','spike_count']),
  funnel: info('Воронка','Заполни золотой отсек',20,['gravity','count']),
  breaker: info('Разрушитель','Разбей все блоки',26,[]),
  lasers: info('Лазеры','Переживи 8 проходов',22,['spin']),
  bounce: info('Прыжки','Набери 20 очков',19,['gravity','count','multiplier']),
};

const clamp = (v,lo,hi) => Math.min(hi,Math.max(lo,v));
const value = (obj,key,fallback,low,high) => {
  const raw = obj['animation_' + key];
  return raw == null || !Number.isFinite(+raw) ? fallback : clamp(+raw,low,high);
};
const colorValue = (raw,fallback) => /^#[0-9a-f]{6}$/i.test(raw) ? raw : fallback;
const colored = (base,alpha) => base + Math.round(clamp(alpha,0,1)*255).toString(16).padStart(2,'0');
const wrapped = a => Math.atan2(Math.sin(a),Math.cos(a));
const mix = (a,b,f) => a+(b-a)*f;

function hash(seed, index) {
  let n = (seed >>> 0) ^ Math.imul(index+1,0x9e3779b1);
  n = Math.imul(n ^ (n >>> 16),0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13),0xc2b2ae35);
  return (n ^ (n >>> 16)) >>> 0;
}

export function newGameSeed() {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
}

const legacyPalettes = {
  rings:['#fff3e3','#ff6156'],spiral:['#53dbef','#f4fdff'],arena:['#f9edc8','#7ae0bf'],
  trail:['#aeea53','#9973ff'],territory:['#f2f5ef','#72d7af'],trap:['#fff0d5','#f74f68'],
  shaft:['#f0fbfb','#4fe4ae'],funnel:['#faeedf','#ffbd5d'],breaker:['#fff6e5','#fc785a'],
  lasers:['#6acfff','#ff5d72'],bounce:['#e8fff8','#63df9b'],
};

function configuration(settings) {
  const id = resolveScene(settings.animation_preset);
  const [primary,accent] = scenePalette(id);
  return {
    id, seed: (settings.animation_seed ?? 2026) >>> 0,
    primary: colorValue(settings.animation_color,primary), accent: colorValue(settings.animation_secondary_color,accent),
    background: colorValue(settings.animation_background,sceneInfo(id).background||'#000000'),
    speed: value(settings,'speed',id==='pressure_race'?1.5:1,.2,4), gravity: value(settings,'gravity',1,.05,3),
    size: value(settings,'ball_size',100,14,220)/100, count: Math.round(value(settings,'count',id==='arena'?7:id==='funnel'?5:1,1,10)),
    spin: value(settings,'spin',id==='rings'?.65:1,-3,3),
    rings: Math.round(value(settings,'ring_count',id==='gate_carousel'?12:16,1,18)), gap: value(settings,'ring_gap',38,0,180)*Math.PI/180,
    offset: value(settings,'ring_offset',0,-360,360)*Math.PI/180,
    thickness: value(settings,'ring_width',4,1,26), spikes: Math.round(value(settings,'spike_count',9,3,18)),
    multiplier: Math.round(value(settings,'multiplier',2,1,4)),
    timer: settings.animation_timer ?? !newScenes[id], goal: settings.animation_goal ?? !newScenes[id],
  };
}

function random(s,lo=0,hi=1) {
  // Mulberry32. Keep PRNG state with the simulation so rewinding resets every event too.
  let word = s.rng = (s.rng + 0x6d2b79f5) >>> 0;
  word = Math.imul(word ^ (word >>> 15), word | 1);
  word ^= word + Math.imul(word ^ (word >>> 7), word | 61);
  return lo + (hi-lo)*((word ^ (word >>> 14)) >>> 0)/4294967296;
}
const coin = s => random(s)<.5 ? -1 : 1;
const body = (x,y,vx,vy,r,color) => ({x,y,vx,vy,r,color,trail:[]});
const newBody = (s,x,y,speed,r,color) => {
  const a=random(s,0,TAU);
  return body(x,y,Math.cos(a)*speed,Math.sin(a)*speed,r,color);
};

function travel(b,g=0) {
  b.vy += g*DT;
  b.x += b.vx*DT;
  b.y += b.vy*DT;
}
function velocity(b,speed) {
  const old=Math.hypot(b.vx,b.vy) || 1;
  b.vx*=speed/old;
  b.vy*=speed/old;
}
function reflect(b,nx,ny,elasticity=1) {
  const approach=b.vx*nx+b.vy*ny;
  if(approach>=0) return false;
  b.vx-=(1+elasticity)*approach*nx;
  b.vy-=(1+elasticity)*approach*ny;
  return true;
}
function rail(b,x1,y1,x2,y2,extra=0,elasticity=.72,motion) {
  const dx=x2-x1, dy=y2-y1;
  const fraction=clamp(((b.x-x1)*dx+(b.y-y1)*dy)/(dx*dx+dy*dy || 1),0,1);
  const px=x1+fraction*dx, py=y1+fraction*dy;
  const distance=Math.hypot(b.x-px,b.y-py);
  if(distance>=b.r+extra || distance<1e-8) return false;
  const nx=(b.x-px)/distance, ny=(b.y-py)/distance;
  b.x=px+nx*(b.r+extra+.02);
  b.y=py+ny*(b.r+extra+.02);
  if(!motion) return reflect(b,nx,ny,elasticity);
  const [vx,vy]=motion(px,py);
  b.vx-=vx;b.vy-=vy;
  const impact=reflect(b,nx,ny,elasticity);
  b.vx+=vx;b.vy+=vy;
  return impact;
}
function circleWall(b,radius) {
  const dx=b.x-CX,dy=b.y-CY,dist=Math.hypot(dx,dy);
  if (dist+b.r<=radius || !dist) return false;
  b.x=CX+dx/dist*(radius-b.r);
  b.y=CY+dy/dist*(radius-b.r);
  return reflect(b,-dx/dist,-dy/dist);
}
function sideWalls(b,left,right) {
  if(b.x-b.r<left) { b.x=left+b.r; b.vx=Math.abs(b.vx); }
  if(b.x+b.r>right) { b.x=right-b.r; b.vx=-Math.abs(b.vx); }
}
function burst(s,x,y,color,shards=false,count=9) {
  for(let i=0;i<count;i++) {
    const a=random(s,0,TAU),speed=random(s,30,shards?136:90);
    s.particles.push({x,y,vx:Math.cos(a)*speed,vy:Math.sin(a)*speed-(shards?44:0),age:0,
      life:random(s,.28,shards?1.25:.67),rotation:random(s,0,TAU),spin:random(s,-7,7),
      size:random(s,1.4,shards?5:3.4),color,shards});
  }
  if(s.particles.length>220) s.particles.splice(0,s.particles.length-220);
}
function finish(s,won,message) {
  if (s.result) return;
  s.result={won,message,at:s.t};
}
function base(s,count=1) {
  s.target=count;
  s.score=0;
}
function roundState(c,chapter,wave) {
  const s={c,chapter,wave,rng:hash(hash(c.seed,chapter),wave),tick:0,t:0,balls:[],particles:[],
    result:null,score:0,target:1,detail:'',events:0};
  games[c.id].start(s);
  return s;
}
function tick(s) {
  s.tick++;
  s.t=s.tick*DT;
  if(!s.result) games[s.c.id].step(s);
  else games[s.c.id].settle?.(s);
  if(s.tick%3===0) for(const ball of s.balls) {
    ball.trail.push([ball.x,ball.y]);
    if(ball.trail.length>10) ball.trail.shift();
  }
  for(const p of s.particles) {
    p.age+=DT; p.vy+=(p.shards?248:64)*DT;
    p.x+=p.vx*DT; p.y+=p.vy*DT; p.rotation+=p.spin*DT;
  }
  s.particles=s.particles.filter(p=>p.age<p.life);
}

function ringGap(s,index,radius,ballRadius) {
  const span=Math.max(s.c.gap/2,ballRadius/radius+.075);
  const wait=Math.max(0,(s.rings[index].passedAt??s.t)-(s.rings[index-1]?.passedAt??0));
  return Math.min(Math.PI*.48,span+(index<=s.score?Math.min(.38,wait*.095):0));
}
function ringRadius(s,i) { return mix(45,152,s.c.rings===1?1:i/(s.c.rings-1)); }

const rings = {
  start(s) {
    base(s,s.c.rings);
    const phase=random(s,0,TAU);
    s.rings=Array.from({length:s.target},(_,i)=>({
      angle:phase+s.c.offset+i*.082+random(s,-.09,.09),
      omega:s.c.spin*mix(1.03,.63,i/s.target)*random(s,.93,1.07),
      passedAt:null,
    }));
    s.balls=Array.from({length:s.c.count},()=>newBody(s,CX+random(s,-10,10),CY+random(s,-10,10),
      random(s,139,191),clamp(3.7*s.c.size,2.2,7.5),'#83edfb'));
  },
  step(s) {
    for(const ring of s.rings) ring.angle+=ring.omega*DT;
    for(const b of s.balls) {
      const before=Math.hypot(b.x-CX,b.y-CY);
      travel(b,37*s.c.gravity);
      if(s.score>=s.target) continue;
      const r=ringRadius(s,s.score);
      const dx=b.x-CX,dy=b.y-CY,d=Math.hypot(dx,dy);
      if(d+b.r<r) continue;
      const a=Math.atan2(dy,dx),gate=s.rings[s.score];
      const open=ringGap(s,s.score,r,b.r);
      if(Math.abs(wrapped(a-gate.angle))<open) {
        if(before<=r&&d>r) {
          gate.omega=-gate.omega;
          gate.passedAt=s.t;
          burst(s,b.x,b.y,s.c.accent,false,7);s.score++;s.events++;
          if(s.score===s.target) finish(s,true,'Все кольца пройдены');
        }
      } else if(circleWall(b,r)) {
        velocity(b,clamp(Math.hypot(b.vx,b.vy),147,218));
        s.events++;
      }
    }
  },
  settle(s) {
    for(const ring of s.rings) ring.angle+=ring.omega*DT;
  },
  draw(g,s) {
    for(const [i,ring] of s.rings.entries()) {
      const age=ring.passedAt===null?0:s.t-ring.passedAt;
      if(age>1.3) continue;
      const a=ring.angle,r=ringRadius(s,i);
      const gap=ringGap(s,i,r,s.balls[0]?.r||4);
      const color=blend(s.c.primary,s.c.accent,i/Math.max(1,s.target-1));
      const weight=clamp(s.c.thickness*.47,.8,Math.max(1.4,Math.min(5.4,68/s.target)));
      arc(g,CX,CY,r,a+gap,a+TAU-gap,ring.passedAt===null?color:colored(color,.83*(1-age/1.3)),weight);
    }
  },
};

const turns=TAU*2.45;
function spiralPoint(s,p,dr=0) {
  const a=s.phase+s.hand*p, r=151-129*p/turns+dr;
  return [CX+r*Math.cos(a),CY+r*Math.sin(a)];
}
function spiralTangent(s,p) {
  const a=s.phase+s.hand*p, r=151-129*p/turns;
  const dx=-129/turns*Math.cos(a)-s.hand*r*Math.sin(a);
  const dy=-129/turns*Math.sin(a)+s.hand*r*Math.cos(a);
  const length=Math.hypot(dx,dy);
  return [dx/length,dy/length,length];
}
function shatter(s,pane,x,y) {
  if(!pane.live) return;
  pane.live=false;
  s.score++; s.events++;
  burst(s,x,y,s.c.primary,true,9);
}
const spiral = {
  start(s) {
    s.phase=random(s,-2.8,2.8); s.hand=coin(s);
    s.p=0; s.speed=random(s,203,246);
    s.gates=[]; s.rails=[];
    // Lay the panes at equal travel distances, so the core remains readable and the outer
    // turn has the same density. The two rail edges and all panes share one centreline.
    const samples=Array.from({length:301},(_,i)=>spiralPoint(s,turns*i/300));
    const distances=[0];
    for(let i=1;i<samples.length;i++) distances.push(distances[i-1]+Math.hypot(samples[i][0]-samples[i-1][0],samples[i][1]-samples[i-1][1]));
    const n=Math.floor(random(s,76,94)); base(s,n);
    let index=1;
    for(let i=0;i<n;i++) {
      const distance=distances.at(-1)*(i+.8+random(s,-.07,.07))/(n+1);
      while(index<300 && distances[index]<distance) index++;
      const fraction=(distance-distances[index-1])/(distances[index]-distances[index-1]);
      const p=turns*(index-1+fraction)/300;
      const [x,y]=spiralPoint(s,p);
      s.gates.push({p,x,y,live:true,angle:s.phase+s.hand*p});
    }
    for(const dr of [-13,13]) s.rails.push(Array.from({length:245},(_,i)=>spiralPoint(s,turns*i/244,dr)));
    const [x,y]=spiralPoint(s,0);
    s.balls=[body(x,y,0,0,clamp(7.9*s.c.size,4,11),s.c.accent)];
  },
  step(s) {
    const b=s.balls[0];
    if(s.drop) {
      travel(b,310*s.c.gravity+45);
      for(const gate of s.gates) if(gate.live) {
        const dx=b.x-gate.x,dy=b.y-gate.y;
        const along=dx*Math.cos(gate.angle)+dy*Math.sin(gate.angle);
        const cross=-dx*Math.sin(gate.angle)+dy*Math.cos(gate.angle);
        if(Math.abs(along)<13+b.r && Math.abs(cross)<1.8+b.r) shatter(s,gate,gate.x,gate.y);
      }
      if(b.y-b.r>HEIGHT+20) {
        s.balls=[];
        finish(s,s.score>=s.target,s.score>=s.target?'Стекло разбито':'Шар упал');
      }
      return;
    }
    const [tx,ty,length]=spiralTangent(s,s.p);
    s.speed+=(106*s.c.gravity*ty-4.3)*DT;
    if(s.speed<31) {
      s.drop=true; b.vx=0; b.vy=0;
      return;
    }
    s.p=Math.min(turns,s.p+s.speed/length*DT);
    b.vx=tx*s.speed; b.vy=ty*s.speed;
    [b.x,b.y]=spiralPoint(s,s.p);
    for(const pane of s.gates) if(pane.live && pane.p<=s.p+b.r/length) {
      shatter(s,pane,pane.x,pane.y); s.speed*=.998;
    }
    if(s.p>=turns) {
      // The runner leaves the open end of the track and falls through the centre.
      s.drop=true;b.vx=tx*s.speed*.45;b.vy=ty*s.speed*.45;
    }
  },
  settle(s) {
    // The timeout must not freeze a marble in free fall.
    const b=s.balls[0];
    if(s.drop&&b) {
      travel(b,310*s.c.gravity+45);
      if(b.y-b.r>HEIGHT+20) s.balls=[];
    }
  },
  draw(g,s) {
    for(const rail of s.rails) polyline(g,rail,colored(s.c.primary,.64),1.2);
    for(const p of s.gates) if(p.live) {
      g.save(); g.translate(p.x,p.y); g.rotate(p.angle);
      g.fillStyle=colored(s.c.primary,.27);g.fillRect(-12,-3.5,24,7);
      line(g,-12,-3.5,12,-3.5,colored(s.c.primary,.91),1);
      line(g,-2.5,-3.5,0,.5,colored(s.c.primary,.75),.8);line(g,0,.5,-1.7,2.5,colored(s.c.primary,.75),.8);
      g.restore();
    }
    const [x,y]=spiralPoint(s,turns);
    arc(g,x,y,5,0,TAU,s.c.primary,1.5);
  },
};

function bumpBodies(a,b,elasticity=1) {
  const dx=b.x-a.x,dy=b.y-a.y,distance=Math.hypot(dx,dy);
  if(distance===0||distance>=a.r+b.r) return false;
  const nx=dx/distance,ny=dy/distance,overlap=a.r+b.r-distance;
  const massA=a.r*a.r,massB=b.r*b.r,weight=massA+massB;
  a.x-=nx*(overlap+.02)*massB/weight;a.y-=ny*(overlap+.02)*massB/weight;
  b.x+=nx*(overlap+.02)*massA/weight;b.y+=ny*(overlap+.02)*massA/weight;
  const along=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
  if(along>=0) return false;
  const impulse=-along*(1+elasticity)/weight;
  a.vx-=nx*impulse*massB;a.vy-=ny*impulse*massB;
  b.vx+=nx*impulse*massA;b.vy+=ny*impulse*massA;
  return true;
}
function arenaFood(s) {
  const angle=random(s,0,TAU),radius=random(s,4,s.radius*.7);
  return {x:CX+Math.cos(angle)*radius,y:CY+Math.sin(angle)*radius};
}
const arena = {
  start(s) {
    base(s,Math.max(2,s.c.count)-1);
    const n=s.target+1;
    for(let i=0;i<n;i++) {
      const a=TAU*i/n+random(s,-.12,.12),d=random(s,71,109);
      s.balls.push(newBody(s,CX+Math.cos(a)*d,CY+Math.sin(a)*d,random(s,78,119),
        clamp(random(s,8,11.6)*s.c.size,4,17),i===0?s.c.primary:i===1?s.c.accent:ICE[(i-2)%ICE.length]));
    }
    s.radius=RADIUS;
    s.food=Array.from({length:5},()=>arenaFood(s));
  },
  step(s) {
    s.radius=Math.max(29,RADIUS-Math.max(0,s.t-3)*9.4);
    for(const b of s.balls) {
      travel(b);
      circleWall(b,Math.max(s.radius,b.r+1));
      for(let i=0;i<s.food.length;i++) {
        const dot=s.food[i];
        if(Math.hypot(dot.x-CX,dot.y-CY)>s.radius-4) {s.food[i]=arenaFood(s);continue;}
        if(Math.hypot(b.x-dot.x,b.y-dot.y)>b.r+3) continue;
        b.r=Math.min(34,Math.sqrt(b.r*b.r+21));
        s.food[i]=arenaFood(s);s.events++;
      }
    }
    for(let i=0;i<s.balls.length;i++) {
      const a=s.balls[i];
      if(a.out) continue;
      for(let j=i+1;j<s.balls.length;j++) {
        const b=s.balls[j];
        if(b.out||Math.hypot(b.x-a.x,b.y-a.y)>=a.r+b.r) continue;
        const keep=a.r>b.r?a:b,other=keep===a?b:a;
        // Early contacts between peers bounce. A visibly bigger marble can swallow a rival.
        if(keep.r<other.r*mix(1.21,1.015,clamp((RADIUS-s.radius)/112,0,1))) {
          if(bumpBodies(a,b)) s.events++;
          continue;
        }
        const m1=keep.r**2,m2=other.r**2;
        keep.vx=(keep.vx*m1+other.vx*m2)/(m1+m2);
        keep.vy=(keep.vy*m1+other.vy*m2)/(m1+m2);
        if(Math.hypot(keep.vx,keep.vy)<1) keep.vx=19;
        velocity(keep,clamp(Math.hypot(keep.vx,keep.vy),67,114));
        keep.r=Math.min(43,Math.sqrt(m1+m2));keep.grew=s.t;
        other.out=true;s.score++;s.events++;
        burst(s,other.x,other.y,other.color,false,14);
        if(a.out) break;
      }
    }
    s.balls=s.balls.filter(b=>!b.out);
    if(s.balls.length===1) finish(s,true,'Остался один');
  },
  draw(g,s) {
    const glow=g.createRadialGradient(CX,CY,0,CX,CY,s.radius);
    glow.addColorStop(0,colored(s.c.accent,.18));glow.addColorStop(1,colored(s.c.accent,.035));
    disc(g,CX,CY,s.radius,glow);arc(g,CX,CY,s.radius,0,TAU,s.c.primary,1.6);
    for(const dot of s.food) disc(g,dot.x,dot.y,2.2,colored(s.c.primary,.63));
    for(const b of s.balls) if(s.t-(b.grew??-2)<.45) {
      const fade=(s.t-b.grew)/.45;
      arc(g,b.x,b.y,b.r+4+fade*21,0,TAU,colored(b.color,1-fade),2.4);
    }
    const ranks=[...s.balls].sort((a,b)=>b.r-a.r);
    for(const [i,b] of ranks.entries()) {
      const x=CX+(i-(ranks.length-1)/2)*21;
      disc(g,x,329,clamp(b.r*.24,2.8,7),b.color);
    }
  },
};

const trail = {
  start(s) {
    const p=random(s,-.48,.48);
    s.balls=[body(CX+random(s,-65,65),CY-80,Math.sin(p)*161,130,clamp(s.c.size*7,3,13),s.c.primary)];
    base(s,16); s.ink=[]; s.hue=random(s,0,360);
  },
  step(s) {
    const b=s.balls[0]; travel(b,116*s.c.gravity);
    if(circleWall(b,RADIUS)) {
      s.score++;s.events++;
      b.r=Math.min(97,b.r+4.3);circleWall(b,RADIUS);
      const a=random(s,-.23,.23),vx=b.vx,vy=b.vy;
      b.vx=vx*Math.cos(a)-vy*Math.sin(a); b.vy=vx*Math.sin(a)+vy*Math.cos(a);
      velocity(b,clamp(150+s.score*6.9,148,280));
      b.color='hsl('+Math.round((s.hue+s.score*43)%360)+' 88% 70%)';
      if(s.score>=s.target) finish(s,true,'Все 16 отскоков');
    }
    if(s.tick%3===0) {
      s.ink.push({x:b.x,y:b.y,r:b.r,color:b.color});
      if(s.ink.length>185) s.ink.shift();
    }
  },
  draw(g,s) {
    g.save();
    g.beginPath();g.arc(CX,CY,RADIUS,0,TAU);g.clip();
    for(const [i,p] of s.ink.entries()) {
      g.globalAlpha=.13+.4*i/s.ink.length;
      arc(g,p.x,p.y,p.r,0,TAU,p.color,1);
    }
    g.restore();arc(g,CX,CY,RADIUS,0,TAU,s.c.accent,1.5);
  },
};

const territoryColors=(s)=>[s.c.accent,'#ff7267','#79acff','#ffce70'];
const tileSide=18,tileLeft=38,tileTop=10,tiles=18;
const territory = {
  start(s) {
    base(s,72);s.field=new Int8Array(tiles*tiles).fill(-1);s.changed=new Float32Array(tiles*tiles);s.counts=[0,0,0,0];
    const colors=territoryColors(s);
    for(let i=0;i<4;i++) {
      const left=i%2===0,top=i<2;
      const speed=random(s,91,139),a=random(s,.42,1.12);
      s.balls.push(body((left?55:345)+random(s,-4.5,4.5),(top?29:317)+random(s,-4.5,4.5),Math.cos(a)*speed*(left?1:-1),Math.sin(a)*speed*(top?1:-1),
        clamp(5.5*s.c.size,3.8,10),colors[i]));
    }
  },
  step(s) {
    for(const [i,b] of s.balls.entries()) {
      travel(b);
      sideWalls(b,tileLeft,tileLeft+tileSide*tiles);
      if(b.y<tileTop+b.r) { b.y=tileTop+b.r; b.vy=Math.abs(b.vy); }
      if(b.y>tileTop+tileSide*tiles-b.r) { b.y=tileTop+tileSide*tiles-b.r; b.vy=-Math.abs(b.vy); }
      for(let j=0;j<i;j++) {
        const o=s.balls[j],dx=b.x-o.x,dy=b.y-o.y,d=Math.hypot(dx,dy);
        if(d>0 && d<b.r+o.r) {
          const nx=dx/d,ny=dy/d,imp=(b.vx-o.vx)*nx+(b.vy-o.vy)*ny;
          const separate=(b.r+o.r-d)/2+.01;
          b.x+=nx*separate;b.y+=ny*separate;o.x-=nx*separate;o.y-=ny*separate;
          if(imp<0){b.vx-=imp*nx;b.vy-=imp*ny;o.vx+=imp*nx;o.vy+=imp*ny;}
        }
      }
      const ix=clamp(Math.floor((b.x-tileLeft)/tileSide),0,tiles-1);
      const iy=clamp(Math.floor((b.y-tileTop)/tileSide),0,tiles-1), cell=iy*tiles+ix;
      const previous=s.field[cell];
      if(previous!==i) {
        if(previous>=0) s.counts[previous]--;
        s.field[cell]=i;s.changed[cell]=s.t;s.counts[i]++;s.events++;
      }
    }
    s.score=Math.max(...s.counts);s.leader=s.counts.indexOf(s.score);
    if(s.score>=s.target) finish(s,true,'Победил квадрат '+(s.leader+1));
  },
  draw(g,s) {
    const colors=territoryColors(s);
    for(let i=0;i<s.field.length;i++) {
      const owner=s.field[i]; if(owner<0) continue;
      g.fillStyle=colored(colors[owner],.34+.45*Math.max(0,1-(s.t-s.changed[i])*2));
      g.fillRect(tileLeft+i%tiles*tileSide+1,tileTop+Math.floor(i/tiles)*tileSide+1,tileSide-2,tileSide-2);
    }
    g.strokeStyle=colored(s.c.primary,.72);g.lineWidth=1.1;g.strokeRect(tileLeft,tileTop,tileSide*tiles,tileSide*tiles);
    for(let i=0;i<4;i++) label(g,'■ '+s.counts[i],tileLeft+40+i*81,342,12,colors[i],'center');
  },
};

function trapContact(b,radius,center,aperture,wallSpeed) {
  const dx=b.x-CX,dy=b.y-CY,d=Math.hypot(dx,dy);
  if(d+b.r<radius||d===0) return '';
  if(Math.abs(wrapped(Math.atan2(dy,dx)-center))<aperture) return d>=radius?'passed':'';
  const nx=dx/d,ny=dy/d;
  b.x=CX+nx*(radius-b.r-.04);b.y=CY+ny*(radius-b.r-.04);
  b.vx-=nx*wallSpeed;b.vy-=ny*wallSpeed;
  const impact=reflect(b,-nx,-ny,.9);
  b.vx+=nx*wallSpeed;b.vy+=ny*wallSpeed;
  return impact?'hit':'';
}
const trap = {
  start(s) {
    base(s,2);
    s.opening=random(s,0,TAU);s.exit=s.opening+random(s,-.78,.78);
    s.spin=random(s,.56,.98)*coin(s)*s.c.spin;s.radius=131;
    s.balls=[newBody(s,CX+random(s,-22,22),CY+random(s,-22,22),151,clamp(5.8*s.c.size,3,10),s.c.primary)];
  },
  step(s) {
    const b=s.balls[0];
    const radius=Math.max(30,s.radius-7.5*DT);
    const wallSpeed=(radius-s.radius)/DT;
    s.radius=radius;s.opening+=s.spin*DT;s.exit-=s.spin*.34*DT;
    travel(b,36);
    if(s.score<2) {
      const trapGap=Math.max(.32,s.c.gap*.67);
      const contact=s.score===0?trapContact(b,radius,s.opening,trapGap,wallSpeed):trapContact(b,RADIUS,s.exit,Math.max(.4,trapGap*.88),0);
      if(contact==='passed') {s.score++;s.events++;burst(s,b.x,b.y,s.c.primary,false,13);}
      else if(contact==='hit') {s.events++;s.hitAt=s.t;velocity(b,clamp(Math.hypot(b.vx,b.vy),135,235));}
      return;
    }
    if(Math.hypot(b.x-CX,b.y-CY)>RADIUS+b.r+18) finish(s,true,'Выход найден');
  },
  draw(g,s) {
    const gap=Math.max(.32,s.c.gap*.67),exitGap=Math.max(.4,gap*.88);
    arc(g,CX,CY,RADIUS,s.exit+exitGap,s.exit+TAU-exitGap,colored(s.c.primary,.54),1.7);
    const exitX=CX+RADIUS*Math.cos(s.exit),exitY=CY+RADIUS*Math.sin(s.exit);
    disc(g,exitX,exitY,3.5,s.c.primary);
    const recentHit=Math.max(0,1-(s.t-(s.hitAt??-1))*4);
    const color=blend(s.c.accent,s.c.primary,recentHit);
    arc(g,CX,CY,s.radius,s.opening+gap,s.opening+TAU-gap,colored(color,s.score===0?.95:.33),3);
    if(s.score===0) {
      arc(g,CX,CY,s.radius-5,s.opening+gap,s.opening+TAU-gap,colored(color,.3),1.1);
    }
  },
};

const shaft = {
  start(s) {
    s.gates=Array.from({length:6},(_,i)=>({y:103+i*70,phase:random(s,0,TAU),rate:random(s,.75,1.55)*coin(s),hits:0,
      glass:2+i%2,broken:false,cleared:false}));
    base(s,s.gates.length);
    s.balls=[body(random(s,135,268),24,random(s,42,79)*coin(s),35,clamp(6*s.c.size,3,10),s.c.accent)];
    s.cam=0;
  },
  step(s) {
    const b=s.balls[0];
    const oldY=b.y;
    travel(b,262*s.c.gravity+55);
    const left=shaftLeft(s,b.y)+b.r,right=WIDTH-shaftLeft(s,b.y)-b.r;
    if(b.x<left || b.x>right) {
      const hitLeft=b.x<left;
      const wallSlope=(shaftLeft(s,b.y+.5)-shaftLeft(s,b.y-.5))*(hitLeft?1:-1);
      const side=hitLeft?1:-1, length=Math.hypot(1,wallSlope);
      reflect(b,side/length,-side*wallSlope/length,.88);
      b.x=clamp(b.x,left,right);
    }
    for(const gate of s.gates) {
      if(gate.cleared) continue;
      const gap=shaftGap(s,gate);
      if(!gate.broken && oldY+b.r<=gate.y+1 && b.y+b.r>=gate.y && b.vy>0 && Math.abs(b.x-gap)>23-b.r) {
        gate.hits++;s.events++;
        if(gate.hits>=gate.glass) {gate.broken=true;burst(s,b.x,gate.y,s.c.primary,true,13);}
        else {
          b.y=gate.y-b.r-.05; b.vy=-clamp(b.vy*.62,38,133);
          b.vx=clamp(b.vx*.8+Math.sign(gap-b.x)*30,-115,115);
          burst(s,b.x,gate.y,s.c.accent,false,4);
        }
      }
      if(b.y-b.r>gate.y) {gate.cleared=true;s.score++;s.events++;}
    }
    s.cam=Math.max(s.cam,clamp(b.y-185,0,222));
    if(b.y>=517) finish(s,true,'Дно достигнуто');
  },
  draw(g,s) {
    g.save();g.translate(0,-s.cam);
    const pts=[];
    const step=shaftpitch(s);
    for(let i=0;i*step<610;i++) pts.push([i%2?69:51,i*step]);
    polyline(g,pts,colored(s.c.primary,.7),1.4);
    polyline(g,pts.map(([x,y])=>[WIDTH-x,y]),colored(s.c.primary,.7),1.4);
    for(const [i,p] of s.gates.entries()) if(!p.broken) {
      const x=shaftGap(s,p),left=shaftLeft(s,p.y),shade=colored(s.c.accent,clamp(.97-p.hits*.25,.3,1));
      line(g,left,p.y,x-23,p.y,shade,2.4);line(g,x+23,p.y,WIDTH-left,p.y,shade,2.4);
      label(g,'0'+(i+1),33,p.y,11,colored(s.c.primary,.62),'center');
    }
    g.fillStyle=colored(s.c.accent,.24);g.fillRect(54,516,292,24);
    for(let col=0;col<18;col++) for(let row=0;row<2;row++) {
      if((col+row)%2===0) {g.fillStyle=s.c.accent;g.fillRect(54+16*col,518+10*row,16,10);}
    }
    line(g,54,542,346,542,s.c.accent,2);g.restore();
  },
};
const shaftpitch=s=>174/s.c.spikes;
function shaftLeft(s,y){const r=Math.abs(y/shaftpitch(s))%2;return 51+18*(r<=1?r:2-r);}
function shaftGap(s,g){return CX+Math.sin(g.phase+s.t*g.rate)*91;}

const funnelRails=[[37,67,157,191],[363,67,243,191],[157,191,157,207],[243,191,243,207]];
function funnelPaddle(s) {
  const phase=s.phase+s.t*1.65, a=Math.sin(phase)*.74;
  return [CX-57*Math.cos(a),235-57*Math.sin(a),CX+57*Math.cos(a),235+57*Math.sin(a)];
}
function spawnFunnel(s) {
  s.balls.push(body(random(s,64,336),random(s,7,26),random(s,-18,18),random(s,12,36),
    clamp(5.7*s.c.size,3.6,10),s.balls.length%2===0?s.c.accent:s.c.primary));
}
const funnel = {
  start(s) {
    base(s,3);s.bin=Math.floor(random(s,0,3));s.fill=[0,0,0];s.phase=random(s,0,TAU);s.next=0;
    for(let i=0;i<Math.min(4,s.c.count);i++) spawnFunnel(s);
  },
  step(s) {
    const paddle=funnelPaddle(s);
    const angularSpeed=Math.cos(s.phase+s.t*1.65)*.74*1.65;
    const paddleMotion=(x,y)=>[-(y-235)*angularSpeed,(x-CX)*angularSpeed];
    if(s.t>=s.next && s.balls.length<18) {spawnFunnel(s);s.next=s.t+1.05/Math.sqrt(s.c.count);}
    for(const b of s.balls) {
      travel(b,218*s.c.gravity+48);sideWalls(b,31,369);
      for(const r of funnelRails) rail(b,...r,1,.48);
      rail(b,...paddle,1.8,.53,paddleMotion);
      for(const x of [144,256]) rail(b,x,300,x,340,.7,.5);
      if(b.y>327) {
        const bin=b.x<144?0:b.x<256?1:2;
        s.fill[bin]++;s.score=s.fill[s.bin];s.events++;
        burst(s,b.x,327,bin===s.bin?s.c.accent:s.c.primary,false,5);b.out=true;
        if(s.fill[bin]>=s.target) finish(s,bin===s.bin,bin===s.bin?'Золотой отсек заполнен':'Другой отсек заполнился');
      }
    }
    s.balls=s.balls.filter(b=>!b.out);
  },
  draw(g,s) {
    for(const points of funnelRails) line(g,...points,s.c.primary,1.8);
    line(g,...funnelPaddle(s),s.c.accent,3);
    for(let i=0;i<3;i++) {
      const x=32+112*i;
      g.fillStyle=i===s.bin?colored(s.c.accent,.17):colored(s.c.primary,.06);
      g.fillRect(x,307,112,28);
      line(g,x,300,x,335,colored(s.c.primary,.56),1);
      label(g,(i===s.bin?'◆  ':'')+s.fill[i],x+56,325,14,i===s.bin?s.c.accent:s.c.primary,'center');
    }
    line(g,32,335,368,335,s.c.accent,1);
  },
};

const brickColors=['#ff7065','#ff9b65','#ffd375','#83d99a','#78c5ea'];
const brickField={left:14,right:386,top:7,paddleY:251,height:273};
const breaker = {
  start(s) {
    s.bricks=[];
    const cols=9,rows=4+Math.floor(random(s,0,2));
    for(let y=0;y<rows;y++) for(let x=0;x<cols;x++) {
      if(random(s)<.07 && y!==rows-1) continue;
      s.bricks.push({x:17+x*41,y:19+y*18,w:37,h:14,color:y===0?s.c.accent:brickColors[y],live:true,lane:x});
    }
    base(s,s.bricks.length);s.paddle=random(s,137,263);s.serves=0;s.lastLane=-1;serve(s);
  },
  step(s) {
    const {left,right,top,paddleY:baseline,height}=brickField;
    const b=s.balls[0];
    if(!b) {if(s.t>=s.nextServe)serve(s);return;}
    const hitTarget=b.vy>0?mirrorX(b.x+b.vx*(baseline-b.y)/b.vy,left+b.r,right-b.r):CX+.38*(b.x-CX);
    s.paddle+=clamp(hitTarget-s.paddle,-565*DT,565*DT);
    s.paddle=clamp(s.paddle,left+40,right-40);
    const prevX=b.x,prevY=b.y;
    travel(b);sideWalls(b,left,right);
    if(b.y-b.r<=top){b.y=top+b.r;b.vy=Math.abs(b.vy);}
    for(const brick of s.bricks) {
      if(!brick.live || b.x+b.r<brick.x || b.x-b.r>brick.x+brick.w || b.y+b.r<brick.y || b.y-b.r>brick.y+brick.h) continue;
      const qx=clamp(b.x,brick.x,brick.x+brick.w),qy=clamp(b.y,brick.y,brick.y+brick.h);
      const dx=b.x-qx,dy=b.y-qy,d=Math.hypot(dx,dy);
      if(d>b.r) continue;
      if(d>.001) {reflect(b,dx/d,dy/d); b.x=qx+dx/d*(b.r+.02);b.y=qy+dy/d*(b.r+.02);}
      else if(prevY<=brick.y || prevY>=brick.y+brick.h) b.vy=-b.vy;
      else if(prevX<=brick.x || prevX>=brick.x+brick.w) b.vx=-b.vx;
      brick.live=false;s.score++;s.events++;
      burst(s,qx,qy,brick.color,true,7);
      if(s.score===s.target) finish(s,true,'Поле очищено');
      break;
    }
    if(b.vy>0 && prevY+b.r<=baseline && b.y+b.r>=baseline && Math.abs(b.x-s.paddle)<40+b.r) {
      const exposed=new Map();
      for(const brick of s.bricks) if(brick.live) exposed.set(brick.lane,brick);
      if(!exposed.size) return;
      const others=[...exposed.values()].filter(brick=>brick.lane!==s.lastLane);
      const available=others.length?others:[...exposed.values()];
      const chosen=available[Math.floor(random(s,0,available.length))];
      s.lastLane=chosen.lane;
      b.vx=chosen.x+chosen.w*random(s,.14,.86)-b.x;b.vy=chosen.y+chosen.h-b.y;
      velocity(b,clamp(558+s.score*6,558,785));b.y=baseline-b.r-.1;
    }
    if(b.y-b.r>height+8) {
      s.balls=[];s.serves++;s.nextServe=s.t+.65;
      if(s.serves===3) finish(s,false,'Три мяча потеряны');
    }
  },
  draw(g,s) {
    for(const p of s.bricks) if(p.live) {
      g.fillStyle=p.color;g.fillRect(p.x,p.y,p.w,p.h);
      g.fillStyle=colored('#ffffff',.29);g.fillRect(p.x,p.y,p.w,1.25);
    }
    const {left,right,top,paddleY:y}=brickField;
    line(g,left,top,left,y,colored(s.c.primary,.29),1);
    line(g,right,top,right,y,colored(s.c.primary,.29),1);
    line(g,left,top,right,top,colored(s.c.primary,.29),1);
    line(g,s.paddle-40,y+2,s.paddle+40,y+2,s.c.primary,5);
    for(let i=0;i<3;i++) disc(g,CX+13*(i-1),268,3.4,colored(s.c.primary,i+s.serves<3?.91:.24));
  },
};
const mirrorX=(x,l,r)=>{const w=r-l,phase=((x-l)%(w*2)+w*2)%(w*2);return l+(phase<w?phase:2*w-phase);};
function serve(s) {
  const b=body(s.paddle,brickField.paddleY-13,random(s,-178,178),-456,clamp(5.5*s.c.size,3,9),s.c.primary);
  s.balls=[b];
}

const pulseDuration=1.62;
function laserAt(s) {
  const cycle=Math.floor(s.t/pulseDuration),phase=s.t/pulseDuration-cycle;
  const angle=s.phase+s.hand*(s.t/pulseDuration*.99*s.c.spin);
  const distance=Math.sin(s.phase+s.t/pulseDuration*1.32)*45;
  const dx=Math.cos(angle),dy=Math.sin(angle),reach=Math.sqrt(RADIUS**2-distance**2);
  const px=CX-dy*distance,py=CY+dx*distance;
  return {phase,cycle,ray:[px-dx*reach,py-dy*reach,px+dx*reach,py+dy*reach],px,py,dx,dy};
}
const lasers = {
  start(s) {
    base(s,8);s.phase=random(s,0,TAU);s.hand=coin(s);s.pulse=0;
    for(let i=0;i<3;i++) {
      const b=newBody(s,CX+random(s,-70,70),CY+random(s,-70,70),random(s,87,121),
        clamp(6*s.c.size,3.2,11),i===0?s.c.primary:i===1?s.c.accent:'#ffcd72');
      b.shield=2;b.lastHit=-1;s.balls.push(b);
    }
  },
  step(s) {
    const pulse=laserAt(s);
    for(const b of s.balls) {
      travel(b);circleWall(b,RADIUS);
      if(pulse.phase<.48 || pulse.phase>.79 || b.lastHit===pulse.cycle) continue;
      const distance=Math.abs((b.x-pulse.px)*pulse.dy-(b.y-pulse.py)*pulse.dx);
      if(distance<=b.r+2.1) {
        b.shield--;b.lastHit=pulse.cycle;s.events++;burst(s,b.x,b.y,b.color);
      }
    }
    s.balls=s.balls.filter(b=>b.shield>0);
    if(s.balls.length===0) {finish(s,false,'Лазер поймал всех');return;}
    if(pulse.cycle>s.pulse) {
      s.score=pulse.cycle;s.events++;s.pulse=pulse.cycle;
      if(s.score>=s.target) finish(s,true,'Лазеры пройдены');
    }
  },
  draw(g,s) {
    const pulse=laserAt(s);
    arc(g,CX,CY,RADIUS,0,TAU,colored(s.c.primary,.66),1.5);
    g.save();
    if(pulse.phase<.48) {
      g.setLineDash([4,5]);line(g,...pulse.ray,colored(s.c.accent,.58),1.2);
    } else if(pulse.phase<=.79) {
      line(g,...pulse.ray,colored(s.c.accent,.22),7);line(g,...pulse.ray,s.c.accent,2.2);
    } else line(g,...pulse.ray,colored(s.c.accent,.15),1);
    g.restore();
    for(const [x,y] of [[pulse.ray[0],pulse.ray[1]],[pulse.ray[2],pulse.ray[3]]]) disc(g,x,y,4,s.c.accent);
    for(const b of s.balls) if(b.shield===2) arc(g,b.x,b.y,b.r+2.8,0,TAU,colored(b.color,.58),.9);
  },
};

const binStart=46,binWidth=44,binCount=7;
function addChip(s) {
  s.balls.push(body(random(s,72,328),8,random(s,-30,30),random(s,10,33),
    clamp(4.9*s.c.size,3,7.5),s.c.accent));
}
const bounce = {
  start(s) {
    base(s,20);s.pegs=[];s.next=.9;s.flashes=Array(binCount).fill(-10);
    s.multipliers=[1,2,3,5,3,2,1].map(x=>Math.max(1,Math.round(x*s.c.multiplier/2)));
    // Mirror or rotate the payout table on each board, keeping its physical labels aligned with each pocket.
    const shift=Math.floor(random(s,0,binCount));
    s.multipliers.push(...s.multipliers.splice(0,shift));
    for(let row=0;row<6;row++) for(let i=0;i<(row%2?6:7);i++) {
      s.pegs.push({x:binStart+22+i*binWidth+(row%2?22:0)+random(s,-1.4,1.4),
        y:54+row*35+random(s,-1.5,1.5)});
    }
    addChip(s);
  },
  step(s) {
    if(s.t>s.next && s.balls.length<15){addChip(s);s.next=s.t+1.1/Math.sqrt(s.c.count);}
    for(const b of s.balls) {
      if(b.rebound!=null) {
        if(b.landed!==undefined) {
          if(s.t-b.landed>.34) b.out=true;
          continue;
        }
        travel(b,420);b.rebound+=DT;
        if(b.vy>0&&b.y+b.r>=313) {
          b.y=313-b.r;b.vx=0;b.vy=0;b.landed=s.t;
        }
        continue;
      }
      travel(b,230*s.c.gravity+55);sideWalls(b,binStart,binStart+binWidth*binCount);
      for(const p of s.pegs) {
        const dx=b.x-p.x,dy=b.y-p.y,d=Math.hypot(dx,dy),r=b.r+3.3;
        if(d>=r || !d) continue;
        b.x=p.x+dx/d*r;b.y=p.y+dy/d*r;
        if(reflect(b,dx/d,dy/d,.57)) {
          if(Math.abs(b.vx)<14) b.vx+=Math.sign(dx||1)*random(s,11,20);
          s.events++;
        }
      }
      for(let i=1;i<binCount;i++) {
        const x=binStart+i*binWidth;rail(b,x,267,x,325,.9,.5);
      }
      if(b.y+b.r>=296) {
        const slot=clamp(Math.floor((b.x-binStart)/binWidth),0,binCount-1);
        s.score+=s.multipliers[slot]; s.events++;s.flashes[slot]=s.t;
        burst(s,b.x,296,s.c.accent,false,6);b.rebound=0;b.y=296-b.r;b.vy=-102-s.multipliers[slot]*17;b.vx*=.08;
        if(s.score>=s.target) finish(s,true,'Есть 20 очков');
      }
    }
    s.balls=s.balls.filter(b=>!b.out);
  },
  draw(g,s) {
    for(const p of s.pegs) disc(g,p.x,p.y,3.3,s.c.primary);
    for(let i=0;i<binCount;i++) {
      const x=binStart+i*binWidth, power=1-clamp((s.t-s.flashes[i])/.76,0,1);
      const top=296+Math.sin(power*Math.PI)*6;
      g.fillStyle=colored(s.c.accent,.04+.36*power);g.fillRect(x,268,binWidth,66);
      line(g,x,268,x,334,colored(s.c.primary,.36),1);
      polyline(g,[[x+13,top],[x+30,top+4],[x+13,top+8],[x+30,top+12],[x+13,top+16]],
        colored(s.c.accent,.48+.5*power),1.2);
      line(g,x+9,top-1,x+binWidth-9,top-1,s.c.accent,2);
      label(g,'×'+s.multipliers[i],x+binWidth/2,327,13,power>0?s.c.accent:s.c.primary,'center');
    }
    line(g,binStart,334,binStart+binCount*binWidth,334,s.c.accent,1.4);
  },
};

const sceneApi={TAU,DT,WIDTH,HEIGHT,CX,CY,RADIUS,ICE,clamp,mix,wrapped,colored,blend,random,coin,body,newBody,
  travel,velocity,reflect,rail,circleWall,sideWalls,burst,finish,base,line,polyline,arc,disc,label};
const newScenes={};
for(const [script,build] of [
  ['reference-scenes-studio.js',buildStudioScenes],['reference-scenes-a.js',buildScenesA],
  ['reference-scenes-b.js',buildScenesB],['reference-scenes-c.js',buildScenesC],
]) {
  for(const [id,scene] of Object.entries(build(sceneApi))) newScenes[id]={...scene,script};
}
const legacyGames={rings,spiral,arena,trail,territory,trap,shaft,funnel,breaker,lasers,bounce};
const available=REFERENCE_COLLECTION.filter(entry=>entry.preset);
export const DEFAULT_SCENE=available[0].preset;
export const GAME_INFO=Object.fromEntries(available.map(({preset,group,code,url,seconds})=>{
  const scene=newScenes[preset];
  if(!scene) throw new Error('Scene has no implementation: '+preset);
  const {name,goal,round,options,previewTime}=scene;
  return [preset,{...info(name,goal,seconds||round,options),group,code,url,previewTime,background:scene.background,script:scene.script}];
}));
export const resolveScene=preset=>Object.hasOwn(GAME_INFO,preset)||Object.hasOwn(legacyInfo,preset)?preset:DEFAULT_SCENE;
export function sceneInfo(preset) {
  const id=resolveScene(preset);
  return GAME_INFO[id]||legacyInfo[id];
}
export function scenePalette(preset) {
  const id=resolveScene(preset);
  return newScenes[id]?.palette||legacyPalettes[id];
}

export function physicsPresetDefaults(preset) {
  const palette = {
    rings:['#ffffff','#f04d47'], spiral:['#4ad6fe','#ffffff'], arena:['#f8f1df','#62e9c0'],
    trail:['#b3f74a','#8255f6'], territory:['#ffffff','#73c985'], trap:['#ffffff','#ff3c37'],
    shaft:['#ffffff','#36d77d'], funnel:['#eeeeee','#f5c857'], breaker:['#ffffff','#f47857'],
    lasers:['#59b9ff','#ff5555'], bounce:['#e8fff8','#54db98'],
  };
  const [primary,secondary]=palette[preset] || scenePalette(preset);
  return {
    animation_background:sceneInfo(preset).background||'#000000',
    animation_color:primary, animation_secondary_color:secondary, animation_count:{arena:7,funnel:5,territory:4}[preset]||1,
    animation_speed:preset==='pressure_race'?1.5:1, animation_gravity:1, animation_spin:preset==='rings'?.65:1,
    animation_ball_size:100, animation_ball_shape:'circle', animation_ring_radius:100,
    animation_ring_count:preset==='gate_carousel'?12:18, animation_inner_radius:36, animation_ring_gap:38, animation_ring_offset:0,
    animation_ring_width:4, animation_spike_count:9, animation_multiplier:2,
  };
}

const games={...legacyGames,...Object.fromEntries(Object.entries(newScenes).map(([id,scene])=>[id,scene.game]))};
const simulationCache=new Map();
const thumbnailCache=new Map();
const seekCheckpoints=new Map();
const checkpointFrames=8*90;
const checkpointLimit=16;

function checkpoint(key,frame,state) {
  const name=key+'@'+frame;
  if(seekCheckpoints.has(name)) return;
  if(seekCheckpoints.size>=checkpointLimit) seekCheckpoints.delete(seekCheckpoints.keys().next().value);
  seekCheckpoints.set(name,{key,frame,state:structuredClone(state)});
}

function cursorFor(cache,key,c,chapter,frame,thumbnail,useCheckpoints) {
  let item=cache.get(key);
  if(!item || item.frame>frame) {
    if(!item && cache.size>=(thumbnail?2:24)) cache.delete(cache.keys().next().value);
    item={frame:0,state:roundState(c,chapter,0)};
    cache.set(key,item);
  }
  // Jump ahead from the nearest previously visited physics state. Copies include the
  // PRNG, contact latches, particles and past obstacles, so a backwards seek replays exactly.
  if(useCheckpoints && !thumbnail && frame-item.frame>=checkpointFrames) {
    let best;
    for(const saved of seekCheckpoints.values()) {
      if(saved.key===key && saved.frame<=frame && saved.frame>item.frame && (!best||saved.frame>best.frame)) best=saved;
    }
    if(best) {item.frame=best.frame;item.state=structuredClone(best.state);}
  }
  return item;
}

// Catalog scenes keep their contact history across the entire insert. Only an explicit
// repeat starts another seeded heat. Archived legacy games retain their original clock.
export function gameStateAt(settings,time,duration,thumbnail=false) {
  const cache=thumbnail?thumbnailCache:simulationCache;
  const c=configuration(settings);
  const inputTime=Math.max(0,Number.isFinite(time)?time:0)*c.speed;
  const nativeClock=Object.hasOwn(newScenes,c.id);
  const standard=sceneInfo(c.id).round+(nativeClock?0:1);
  const total=Number.isFinite(duration) && duration>0?duration*c.speed:0;
  const heat=!nativeClock&&total?total/Math.max(1,Math.round(total/standard)):standard;
  const seconds=nativeClock?heat:Math.max(DT,heat-Math.min(1,heat*.19));
  const gameTime=total?Math.min(inputTime,Math.max(0,total-1e-7)):inputTime;
  const repeat=!nativeClock || settings.animation_repeat===true;
  const chapter=repeat?Math.floor(gameTime/heat):0;
  const ticks=Math.floor((gameTime-chapter*heat)/DT+1e-6);
  const frame=Math.max(0,repeat?Math.min(Math.ceil(heat/DT)-1,ticks):ticks);
  const key=JSON.stringify([c,chapter,heat,repeat]);
  const item=cursorFor(cache,key,c,chapter,frame,thumbnail,nativeClock);
  for(;item.frame<frame;item.frame++) {
    const state=item.state;
    const elapsed=item.frame*DT;
    if(!nativeClock && elapsed>=seconds && !state.result) finish(state,false,'Время вышло');
    if(!nativeClock && state.result && state.t-state.result.at>=1.55*c.speed && seconds-elapsed>2.35*c.speed) {
      item.state=roundState(c,chapter,state.wave+1);
    }
    tick(item.state);
    if(nativeClock && !thumbnail && (item.frame+1)%checkpointFrames===0) checkpoint(key,item.frame+1,item.state);
  }
  const countdown=nativeClock && !repeat && total?total:seconds;
  item.state.remaining=Math.max(0,countdown-frame*DT);
  return item.state;
}

const catalogIds=Object.keys(GAME_INFO);
const playlists=new Map();

function newPlaylist(settings,first) {
  const cards=new Map();
  for(const [i,id] of catalogIds.entries()) {
    const saved=settings.scene_variants?.[id];
    const c=id===first.id?first:configuration({
      ...physicsPresetDefaults(id),...saved,animation_preset:id,
      animation_seed:hash((saved?.animation_seed??0)^first.seed,i),
      animation_timer:first.timer,animation_goal:first.goal,
    });
    cards.set(id,{c,key:'play:'+JSON.stringify(c)});
  }
  const intro=cards.has(first.id)?null:{c:first,key:'play:'+JSON.stringify(first)};
  const anchor=intro?catalogIds[hash(first.seed,0)%catalogIds.length]:first.id;
  return {cards,intro,anchor,seed:first.seed,bags:new Map(),period:0};
}

// Each pass contains the whole catalog once. A fixed first card also makes the
// seam between separately shuffled passes safe to seek without reading its predecessor.
function shuffledPass(list,pass) {
  let bag=list.bags.get(pass);
  if(bag)return bag;
  const order=catalogIds.filter(id=>id!==list.anchor);
  const seed=hash(list.seed,pass);
  for(let i=order.length-1;i>0;i--) {
    const j=hash(seed,i)%(i+1);
    [order[i],order[j]]=[order[j],order[i]];
  }
  bag=[list.anchor,...order].map(id=>list.cards.get(id));
  if(list.bags.size>=3)list.bags.delete(list.bags.keys().next().value);
  list.bags.set(pass,bag);
  return bag;
}

function playbackFinished(s) {
  const nominal=sceneInfo(s.c.id).round;
  if(s.result) {
    const age=s.t-s.result.at;
    if(s.c.id.endsWith('_press')) {
      // The target is reached when the last bead is born. The opened jaws then
      // discharge the load. A few beads can remain seated in the steel forever.
      const opened=age>=1.35;
      const falling=s.balls.some(b=>b.y-b.r<HEIGHT && b.y+b.r>0 &&
        b.x+b.r>0 && b.x-b.r<WIDTH && Math.hypot(b.vx,b.vy)>3);
      return opened && (!falling || age>=1.35+3*Math.sqrt(2*HEIGHT/(195*s.c.gravity)));
    }
    if(s.c.id==='pressure_race')return age>=2.4; // final rank and finish confetti
    if(s.c.id==='spike_molt' && s.balls.length && age<2)return false;
    if(s.dust?.some(p=>p.y-s.view>=0 && p.y-s.view<=HEIGHT))return false;
    if(s.particles.length && age<1.25)return false;
    const lastArc=s.exits?.at(-1);
    if(lastArc && s.t-lastArc.time<(s.kind==='wave'?.67:.3))return false;
    return age>=Math.max(.1,s.c.speed/15);
  }
  // The cascade keeps recirculating its marbles after reaching capacity.
  if(s.c.id==='cascade' && s.score===s.target)return true;
  // ×1 presses and a few closed seeded trajectories can never win. Only end
  // such a round after a full reference interval with no advance toward its goal.
  if(s.progressBest===undefined || s.score>s.progressBest) {
    s.progressBest=s.score;s.progressTick=s.tick;
  }
  return s.tick-s.progressTick>=Math.ceil(nominal/DT);
}

function playCard(card,elapsed,chapter,remaining) {
  if(card.length!==undefined && elapsed+1e-9>=card.length)return null;
  const {c,key}=card;
  const frame=Math.max(0,Math.floor(elapsed*c.speed/DT+1e-7));
  const item=cursorFor(simulationCache,key,c,0,frame,false,true);
  // Other playlists may share this exact physical configuration. Its terminal
  // tick remains terminal even when another card first discovers its length.
  while(item.frame<frame && !item.state.playbackEnded) {
    tick(item.state);
    item.frame++;
    if(playbackFinished(item.state)) {
      item.state.playbackEnded=true;
      break;
    }
    if(item.frame%checkpointFrames===0)checkpoint(key,item.frame,item.state);
  }
  if(item.state.playbackEnded) {
    card.length=item.frame*DT/c.speed;
    return null;
  }
  item.state.chapter=chapter;
  item.state.remaining=Math.max(0,remaining??(sceneInfo(c.id).round/c.speed-elapsed))*c.speed;
  return item.state;
}

// A source-time lookup shared by the editor and the renderer. A card's seed and
// physical running time belong to the project. After one complete pass, a seek
// several hours into an imported insert can skip whole shuffled passes at once.
export function playbackStateAt(settings,time,duration) {
  const first=configuration(settings);
  const key=JSON.stringify([first,settings.scene_variants]);
  let list=playlists.get(key);
  if(!list) {
    if(playlists.size>=6)playlists.delete(playlists.keys().next().value);
    list=newPlaylist(settings,first);playlists.set(key,list);
  }
  const total=Number.isFinite(duration)&&duration>0?duration:null;
  const input=Number.isFinite(time)?Math.max(0,time):0;
  const at=total===null?input:Math.min(input,Math.max(0,total-1e-7));
  const remaining=total===null?null:total-at;
  let elapsed=at;
  if(list.intro) {
    const state=playCard(list.intro,elapsed,0,remaining);
    if(state)return state;
    elapsed-=list.intro.length;
  }
  let pass=list.period?Math.floor(elapsed/list.period):0;
  let offset=elapsed-pass*list.period;
  for(;;) {
    const bag=shuffledPass(list,pass);
    for(const [index,card] of bag.entries()) {
      const state=playCard(card,offset,(list.intro?1:0)+pass*bag.length+index,remaining);
      if(state)return state;
      offset-=card.length;
    }
    if(!list.period) {
      list.period=bag.reduce((sum,card)=>sum+card.length,0);
      pass=Math.max(1,Math.floor(elapsed/list.period));
      offset=elapsed-pass*list.period;
    } else pass++;
  }
}

function line(g,x1,y1,x2,y2,color,width) {
  g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke();
}
function polyline(g,points,color,width) {
  if(!points.length) return;
  g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.moveTo(points[0][0],points[0][1]);
  for(let i=1;i<points.length;i++) g.lineTo(points[i][0],points[i][1]);
  g.stroke();
}
function arc(g,x,y,r,from,to,color,width) {
  g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.arc(x,y,r,from,to);g.stroke();
}
function disc(g,x,y,r,color) {
  g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,TAU);g.fill();
}
function label(g,text,x,y,size,color,align='left') {
  g.fillStyle=color;g.textAlign=align;g.textBaseline='middle';
  g.font='650 '+size+'px system-ui, sans-serif';g.fillText(text,x,y);
}
function blend(a,b,t) {
  const channels=[1,3,5].map(k=>Math.round(mix(parseInt(a.slice(k,k+2),16),parseInt(b.slice(k,k+2),16),clamp(t,0,1))));
  return '#'+channels.map(c=>c.toString(16).padStart(2,'0')).join('');
}
function drawBodies(g,s) {
  for(const b of s.balls) {
    g.save();
    for(let i=2;i<b.trail.length;i+=2) {
      g.globalAlpha=.04+.13*i/b.trail.length;
      disc(g,b.trail[i][0],b.trail[i][1],b.r*(.32+.45*i/b.trail.length),b.color);
    }
    g.restore();
    if(s.c.id==='territory') {
      g.fillStyle=b.color;g.fillRect(b.x-b.r,b.y-b.r,2*b.r,2*b.r);
    } else {
      disc(g,b.x,b.y,b.r,b.color);
      if(b.r>=6) disc(g,b.x-b.r*.22,b.y-b.r*.24,Math.max(.9,b.r*.23),'rgba(255,255,255,.35)');
    }
  }
}
function drawParticles(g,s) {
  for(const p of s.particles) {
    g.save();g.globalAlpha=clamp((p.life-p.age)/.24,0,1);g.fillStyle=p.color;
    if(p.shards) {
      g.translate(p.x,p.y);g.rotate(p.rotation);
      g.beginPath();g.moveTo(-p.size,-p.size*.57);g.lineTo(p.size*1.45,-p.size*.25);g.lineTo(-p.size*.25,p.size);g.closePath();g.fill();
    } else disc(g,p.x,p.y,p.size,p.color);
    g.restore();
  }
}

function timerText(remaining) {
  const seconds=Math.ceil(remaining);
  return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
function drawHud(g,s,width,pad,h) {
  const center=h*.47;
  const size=clamp(h*.433,10,120);
  const count=s.c.goal?Math.min(s.target,s.score)+'/'+s.target:'';
  const timer=s.c.timer?timerText(s.remaining/s.c.speed):'';
  const text=[count,timer].filter(Boolean).join('  ·  ');
  g.font='650 '+(size*.85)+'px system-ui, sans-serif';
  const space=width-pad*2-g.measureText(text).width-size*.57;
  if(s.c.goal) {
    const goal=s.result?s.result.message:sceneInfo(s.c.id).goal;
    g.font='650 '+size+'px system-ui, sans-serif';
    const widthAtSize=g.measureText(goal).width;
    const fitSize=size*Math.min(1,Math.max(.56,space/widthAtSize));
    label(g,goal,pad,center,fitSize,s.result?s.c.accent:'#f5f7f7');
    const top=h*.84,w=width-pad*2;
    g.fillStyle='#222727';g.fillRect(pad,top,w,Math.max(1,h*.045));
    g.fillStyle=s.c.accent;g.fillRect(pad,top,w*clamp(s.score/s.target,0,1),Math.max(1,h*.045));
  }
  // HUD coordinates are in output pixels, so preview and encoded frames use the same layout.
  if(text) label(g,text,width-pad,center,size*.85,s.c.accent,'right');
}

export function drawGame(ctx,settings,time,x,y,width,height,{thumbnail=false,duration}={}) {
  if(!(width>0 && height>0)) return;
  const s=thumbnail?gameStateAt(settings,time,duration,true):playbackStateAt(settings,time,duration);
  ctx.save();
  ctx.beginPath();ctx.rect(x,y,width,height);ctx.clip();
  ctx.translate(x,y);
  ctx.fillStyle=s.c.background;ctx.fillRect(0,0,width,height);
  const hud=!thumbnail && (s.c.goal || s.c.timer);
  const hudHeight=hud?Math.min(width*.105,height*.17):0;
  const padding=thumbnail?0:Math.min(width*.045,height*.055);
  if(hud) drawHud(ctx,s,width,padding,hudHeight);
  const space=height-hudHeight;
  ctx.beginPath();ctx.rect(0,hudHeight,width,space);ctx.clip();
  const boardHeight=s.c.id==='breaker'?brickField.height:HEIGHT;
  const scale=Math.min(width/WIDTH,space/boardHeight);
  ctx.translate((width-WIDTH*scale)/2,hudHeight+(space-boardHeight*scale)/2);ctx.scale(scale,scale);
  ctx.lineJoin='round';ctx.lineCap='round';
  games[s.c.id].draw(ctx,s);
  if(s.c.id==='shaft') ctx.translate(0,-s.cam);
  drawParticles(ctx,s);
  if(newScenes[s.c.id]?.drawBodies!==false) drawBodies(ctx,s);
  ctx.restore();
  return s;
}
