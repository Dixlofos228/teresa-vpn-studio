// These scenes use the same fixed simulation clock as the timeline and export.
export function buildStudioScenes(api) {
  const {TAU, DT, CX, CY, RADIUS, clamp, mix, wrapped, colored, blend, random,
    body, travel, reflect, velocity, circleWall, burst, finish, base, arc, disc, label} = api;
  const HALF = Math.PI;
  const polar = (radius, angle) => [CX + radius * Math.cos(angle), CY + radius * Math.sin(angle)];
  const radiusOf = ball => Math.hypot(ball.x - CX, ball.y - CY);
  const fullyColored = (hue, lightness = 60) => 'hsl(' + (hue % 360) + ' 94% ' + lightness + '%)';
  function hueOf(hex) {
    const [r,g,b]=[1,3,5].map(start=>parseInt(hex.slice(start,start+2),16)/255);
    const high=Math.max(r,g,b), span=high-Math.min(r,g,b);
    if(!span)return 0;
    if(high===r)return 60*((g-b)/span);
    if(high===g)return 60*(2+(b-r)/span);
    return 60*(4+(r-g)/span);
  }
  const solidMarbles = (g, balls) => {
    for (const b of balls) disc(g, b.x, b.y, b.r, b.color);
  };
  function polygon(g, points) {
    g.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) g.lineTo(...points[i]);
    g.closePath();
  }

  const glassRadius = 131, bands = 18, sectors = 34;
  const inletX = CX + 143, inletY = CY - 5;
  const glassGravity = 426;
  const hoodRadius = 143.5, hoodX = CX - 12.5;
  const feedLanes = 12;
  const channels = [28,53,78,104,131,156];
  const maxMarbles = 360;
  function closestSegment(x,y,a,b) {
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const along=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
    return [a[0]+along*dx,a[1]+along*dy];
  }
  function pointContact(b,x,y,radius,restitution) {
    const dx=b.x-x,dy=b.y-y,dist=Math.hypot(dx,dy);
    if(dist>=radius || dist<1e-9)return false;
    const nx=dx/dist,ny=dy/dist;
    b.x=x+nx*(radius+.002);b.y=y+ny*(radius+.002);
    return reflect(b,nx,ny,restitution);
  }
  function feedMarble(s,carrier) {
    const b=body(inletX,inletY,random(s,-.02,.02),random(s,346,348),6*s.c.size,s.c.accent);
    b.carrier=carrier;
    // Seen end-on, the feed lanes overlap. Beads in the same lane exchange impulses.
    b.lane=s.issued%feedLanes;s.issued++;
    return b;
  }
  function startGlass(s) {
    const corners = [];
    for (let row=0;row<=bands;row++) {
      const ring=[];
      for(let col=0;col<=sectors;col++){
        const offset=col===0||col===sectors?0:random(s,-.32,.32);
        const a=-HALF/2+(col+offset)*HALF/sectors;
        const r=(row+(row===bands||!row?0:random(s,-.34,.34)))*glassRadius/bands;
        ring.push(polar(r,a));
      }
      corners.push(ring);
    }
    s.cells=[];
    for(let row=0;row<bands;row++)for(let col=0;col<sectors;col++){
      const points=[corners[row][col],corners[row+1][col],corners[row+1][col+1],corners[row][col+1]];
      const x=points.reduce((a,p)=>a+p[0],0)/4,y=points.reduce((a,p)=>a+p[1],0)/4;
      const i=row*sectors+col;
      s.cells.push({x,y,points,live:true,strength:y<CY?1:row>=15?4:2,neighbors:[
        col?i-1:-1,row<bands-1?i+sectors:-1,col<sectors-1?i+1:-1,row?i-sectors:-1]});
    }
    s.buttons=[[2,0,118,'#88c6e5'],[3,0,66,'#bd91dd'],[4,67,13,'#78d9a9'],[5,39,5,'#d4bc97']]
      .map(([n,x,y,tone])=>({n,x:CX+x,y:CY+y,tone,r:n<=3?10.5:8.9,last:-9,hits:0}));
    // These same vertices are stroked and collided. The outer guide returns the carrier through the upper part of the arena.
    s.hood=Array.from({length:65},(_,i)=>{
      const a=HALF+i*HALF/64;
      return [hoodX+hoodRadius*Math.cos(a),CY+hoodRadius*Math.sin(a)];
    });
    s.inletQueue=[];s.issued=0;
    s.balls=Array.from({length:s.c.count},(_,i)=>{
      const b=feedMarble(s,true);
      b.y-=i*(b.r*2+.7);
      return b;
    });
    base(s,s.cells.length);
  }
  function glassContact(s,b) {
    const r=radiusOf(b),angle=Math.atan2(b.y-CY,b.x-CX);
    if(b.x+b.r<CX || r>glassRadius+b.r+3)return;
    const row=Math.floor(r/glassRadius*bands),col=Math.floor((angle/HALF+.5)*sectors);
    const rowRange=1+Math.ceil((b.r+2)*bands/glassRadius);
    const colRange=r<=b.r+3?sectors:2+Math.ceil(Math.asin(clamp((b.r+3)/r,0,1))*sectors/HALF);
    let hit,point,dist=b.r;
    for(let i=Math.max(0,row-rowRange);i<=Math.min(bands-1,row+rowRange);i++){
      for(let j=Math.max(0,col-colRange);j<=Math.min(sectors-1,col+colRange);j++){
        const cell=s.cells[i*sectors+j];
        if(!cell.live)continue;
        for(let k=0;k<4;k++){
          if(s.cells[cell.neighbors[k]]?.live || (!i&&k===3))continue;
          const at=closestSegment(b.x,b.y,cell.points[k],cell.points[(k+1)%4]);
          const d=Math.hypot(b.x-at[0],b.y-at[1]);
          if(d<dist){hit=cell;point=at;dist=d;}
        }
      }
    }
    if(!hit)return;
    const impact=pointContact(b,...point,b.r,.90);
    if(!impact)return;
    s.events++;hit.strength--;
    if(!b.carrier){b.spent=true;burst(s,...point,s.c.accent,false,3);}
    if(hit.strength>0)return;
    hit.live=false;s.score++;
    // A crack grows through adjoining material near its impact. A remote island cannot lose a facet.
    const distanceLimit=clamp(Math.hypot(b.vx,b.vy)*.15,8,53);
    const broken=[hit];
    for(let i=0;i<broken.length;i++)for(const index of broken[i].neighbors){
      const next=s.cells[index];
      if(!next?.live || Math.hypot(next.x-point[0],next.y-point[1])>distanceLimit)continue;
      next.live=false;s.score++;broken.push(next);
    }
    burst(s,...point,'#99e1ec',true,s.balls.length>65?2:5);
    // Glass consumes a copy on impact. The carrier can return for another run.

  }
  function guideContact(s,b) {
    const dx=b.x-CX,dy=b.y-CY,r=Math.hypot(dx,dy);
    if(r<1e-6)return;
    const rx=156-b.r-1,ry=rx;
    const depth=Math.hypot(dx/rx,dy/ry);
    if(dy>=0 && depth>1){
      const nx=dx/(rx*rx),ny=dy/(ry*ry),n=Math.hypot(nx,ny);
      b.x=CX+dx/depth;b.y=CY+dy/depth;
      if(reflect(b,-nx/n,-ny/n,.87))s.events++;
    }
    for(const radius of channels){
      if(Math.abs(r-radius)>b.r+1.3)continue;
      const px=dy>=0?CX+dx/r*radius:CX+(dx<0?-radius:radius);
      const py=dy>=0?CY+dy/r*radius:CY;
      if(pointContact(b,px,py,b.r+1.125,.87))s.events++;
    }
    if(dy>b.r+1 || Math.abs(Math.hypot(b.x-hoodX,dy)-hoodRadius)>b.r+3)return;
    // Only the nearest few segments can touch this marble.
    const t=Math.atan2(Math.min(0,dy),b.x-hoodX);
    const i=clamp(Math.floor((t+HALF)*64/HALF),0,63);
    for(let j=Math.max(0,i-2);j<=Math.min(63,i+2);j++){
      const p=closestSegment(b.x,b.y,s.hood[j],s.hood[j+1]);
      if(pointContact(b,...p,b.r+1,.97))s.events++;
    }
  }
  function multiplierContacts(s,b,x0,y0,batch) {
    if(s.full)return false;
    for(const pad of s.buttons){
      const at=closestSegment(pad.x,pad.y,[x0,y0],[b.x,b.y]);
      if(Math.hypot(at[0]-pad.x,at[1]-pad.y)>pad.r+b.r)continue;
      // The marker collects this marble once. The first of the earned batch appears
      // at the inlet in the same tick; its siblings follow in the measured train.
      pad.last=s.t;pad.hits++;s.events++;
      b.collected=true;
      batch.emitted.push(feedMarble(s,b.carrier));
      for(let i=1;i<pad.n;i++)s.inletQueue.push({due:s.t+i*.14});
      batch.live+=pad.n-1;
      if(batch.live>=maxMarbles)s.full=true;
      return true;
    }
    return false;
  }
  function glassStep(s) {
    const batch={emitted:[],live:s.balls.length+s.inletQueue.length};
    for(const next of s.inletQueue)if(next.due<=s.t)batch.emitted.push(feedMarble(s,false));
    s.inletQueue=s.inletQueue.filter(next=>next.due>s.t);
    for(const b of s.balls){
      // Limit successive contact positions to half a marble radius. A button also
      // tests the swept segment, so even a high-speed passage earns the batch.
      const gravity=glassGravity*s.c.gravity;
      const parts=Math.max(1,Math.ceil((Math.hypot(b.vx,b.vy)+gravity*DT)*DT/Math.max(1.2,b.r*.48)));
      const dt=DT/parts;
      for(let i=0;i<parts && !b.spent;i++){
        const x0=b.x,y0=b.y;
        b.vy+=gravity*dt;b.x+=b.vx*dt;b.y+=b.vy*dt;
        const radius=radiusOf(b);
        if(b.y>CY && channels.some(r=>Math.abs(radius-r)<=b.r+3)){
          const friction=Math.exp(-.22*dt);
          b.vx*=friction;b.vy*=friction;
        }
        guideContact(s,b);
        if(s.score<s.target)glassContact(s,b);
        if(!b.spent && multiplierContacts(s,b,x0,y0,batch))break;
        // Slow marbles seat in a gutter's bottom outlet. The outer trough feeds
        // the inlet again; the inner outlets collect unmultiplied copies.
        if(!b.spent && b.y>CY+15 && Math.abs(b.x-CX)<16 && Math.hypot(b.vx,b.vy)<70 &&
            channels.some(r=>Math.abs(radiusOf(b)-(r-b.r-1.125))<2)){
          b.collected=true;
          if(b.carrier || b.y>CY+135)batch.emitted.push(feedMarble(s,b.carrier));
          else batch.live--;
          break;
        }
      }
      if(b.spent)batch.live--;
    }
    s.balls=s.balls.filter(b=>!b.collected && !b.spent && b.x+b.r>=0 && b.x-b.r<=400 && b.y-b.r<=346);
    s.balls.push(...batch.emitted);
    if(s.balls.length>1)bumpMarbles(s);
    if(s.inletQueue.length)return;
    if(s.full)finish(s,true,'Поле заполнено');
    else if(!s.balls.length)finish(s,false,'Шары вышли');
    else if(s.score===s.target)finish(s,true,'Стекло разбито');
  }
  function bumpMarbles(s) {
    const buckets=new Map(),cell=Math.max(12,12*s.c.size);
    for(const b of s.balls) {
      const u=Math.floor(b.x/cell),v=Math.floor(b.y/cell);
      for(let i=u-1;i<=u+1;i++)for(let j=v-1;j<=v+1;j++){
        for(const other of buckets.get(i*4096+j)||[]){
          if(b.lane!==other.lane)continue;
          const dx=b.x-other.x,dy=b.y-other.y,min=b.r+other.r,d=Math.hypot(dx,dy);
          if(d>=min||d<.001)continue;
          const nx=dx/d,ny=dy/d,overlap=(min-d)*.48;
          b.x+=nx*overlap;b.y+=ny*overlap;other.x-=nx*overlap;other.y-=ny*overlap;
          const approach=(b.vx-other.vx)*nx+(b.vy-other.vy)*ny;
          if(approach>=0)continue;
          const impulse=-approach*.97;
          b.vx+=nx*impulse;b.vy+=ny*impulse;other.vx-=nx*impulse;other.vy-=ny*impulse;
        }
      }
      const key=u*4096+v;
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(b);
    }
  }
  function glassDraw(g,s) {
    const fill=g.createLinearGradient(CX-7,CY+95,CX+102,CY-75);
    fill.addColorStop(0,blend(s.c.primary,'#111b28',.89));
    fill.addColorStop(.52,blend(s.c.primary,'#1d415c',.76));
    fill.addColorStop(1,blend(s.c.primary,'#0f2d4e',.82));
    g.beginPath();
    for(const cell of s.cells)if(cell.live)polygon(g,cell.points);
    g.fillStyle=fill; g.fill();
    g.beginPath();
    for(const cell of s.cells)if(cell.live)for(let side=0;side<4;side++){
      const neighbor=s.cells[cell.neighbors[side]];
      if(neighbor?.live)continue;
      g.moveTo(...cell.points[side]); g.lineTo(...cell.points[(side+1)%4]);
    }
    g.lineWidth=1.2; g.strokeStyle='#bde5ee';g.stroke();
    g.beginPath();g.moveTo(...s.hood[0]);
    for(const p of s.hood.slice(1))g.lineTo(...p);
    g.lineWidth=2;g.strokeStyle=s.c.primary;g.stroke();
    for(const wall of channels)arc(g,CX,CY,wall,0,HALF,s.c.primary,2.25);
    for(const radius of [28,53,104,156]){
      // The visible intake lip coincides with the low-speed capture zone on its guide.
      const half=Math.asin(14/radius);
      arc(g,CX,CY,radius,HALF/2-half,HALF/2+half,blend(s.c.primary,'#10191e',.44),2);
    }
    for(const p of s.buttons) {
      const padRadius=p.r;
      const tone=s.full?'#71777a':p.tone;
      disc(g,p.x,p.y,padRadius,tone);
      const elapsed=s.t-p.last;
      arc(g,p.x,p.y,padRadius+1.4,0,TAU,colored(tone,elapsed<.38?1:.52),1.2);
      if(elapsed<.28)arc(g,p.x,p.y,padRadius+2.5+elapsed*18,0,TAU,colored(tone,1-elapsed/.28),2);
      label(g,'×'+p.n,p.x,p.y+.3,8,'#1b2931','center');
    }
    solidMarbles(g,s.balls);
    if(s.full && s.result){
      g.fillStyle='#171a1e';g.fillRect(CX-62,CY-12,124,24);
      label(g,'Поле заполнено',CX,CY,12,'#eeeeee','center');
    }
  }

  // Each bank has separate angular velocities, physical radii, and openings. A passed
  // layer disappears only when the marble's center has crossed through its open arc.
  const ringSpecs={
    wave:{name:'Волна прорезей',count:64,round:60,inner:31,outer:148,gap:.69,speed:220,gravity:88,
      palette:['#594de9','#ed79f3']},
    counter:{name:'Ободья на время',count:22,round:45,inner:31,outer:143,gap:.45,speed:179,gravity:56,
      palette:['#fa606e','#e6f5fa']},
    comet:{name:'Шлейф кометы',count:15,round:29,inner:42,outer:147,gap:.55,speed:218,gravity:92,
      palette:['#e585d5','#a2f2f5']},
    dense:{name:'Плотные дуги',count:514,round:32,inner:28,outer:0,gap:.72,speed:430,gravity:47,
      palette:['#f8a6c2','#a2e7d3']},
  };
  const pastels=['#f6a2bc','#ffe0a0','#a2ebce','#a9b8ed','#eab3e7'];
  function ringRadius(s,index) {
    const kind=s.kind,p=s.spec;
    if(kind==='dense')return p.inner+index*s.spacing-s.contraction;
    if(kind==='wave')return (index>=59?118+(index-59)*6:mix(p.inner,118,index/59))-s.contraction*(1-index/(p.count-1));
    return mix(p.inner,p.outer,index/(p.count-1));
  }
  function ringGap(s,index){
    return clamp(s.spec.gap*(s.c.gap/.6632)+(s.kind==='wave'?0:.08*Math.sin(index*3.7)),.06,1.48);
  }
  function ringWidth(s,index){
    const width=s.kind==='wave'?(index>=59?7.35:2.5):s.kind==='dense'?s.spacing*.87:s.kind==='counter'?2.65:1.40;
    return clamp(width*s.c.thickness/4,.7,s.kind==='dense'||s.kind==='wave'?8:5.5);
  }
  function ringStart(s,kind) {
    s.kind=kind;s.spec=ringSpecs[kind]; const p=s.spec;
    base(s,p.count);s.path=[];s.exits=[];
    const init=random(s,-.14,.14);
    s.gates=Array.from({length:p.count},(_,i)=>{
      const normal=i/(p.count-1);
      let a,omega,tone;
      if(kind==='wave') {
        a=-2.1+init+normal*.15;
        omega=.45+2.48*Math.pow(1-normal,.85)+.10*Math.sin(normal*4.1);
        if(i>=54){a+=(i-54)*.12;omega=(i%3===0?-1:1)*(.84+(i-54)*.07);}
        tone=blend(s.c.primary,s.c.accent,Math.pow(normal,.63));
      }else if(kind==='dense'){
        a=1.4+init+.17*55*(1-Math.exp(-i/55))+i*.009;
        omega=.72+.035*Math.sin(i*.013)*Math.exp(-i/100);
        tone=blend(pastels[i%pastels.length],i%2?s.c.primary:s.c.accent,.09);
      }else if(kind==='counter'){
        a=i*.81+init;omega=(i%2?-1:1)*(.72+normal*1.04);
        tone=fullyColored(11+i*315/(p.count-1)+hueOf(s.c.primary)-hueOf(p.palette[0]),60);
      }else{
        a=-2.2+i*.77+init;omega=(i%3===0?-1:1)*(.42+normal*.85);
        tone=blend(s.c.primary,s.c.accent,normal);
      }
      return {a,omega,tone};
    });
    const a=random(s,.68,1.98), speed=p.speed;
    s.balls=[body(CX+1,CY,Math.cos(a)*speed,Math.sin(a)*speed,clamp((kind==='counter'?3.8:2.8)*s.c.size,1.8,7.5),kind==='comet'?'#fff391':kind==='wave'||kind==='counter'?s.c.accent:'#fff9ed')];
    s.spacing=5.1;s.contraction=0;s.lastPass=0;s.viewScale=1;
  }
  // Angle and radius evolve before contact resolution. The drive does not read the
  // marble's position. The current solid face or either round lip can impart an impulse.
  function ringStep(s){
    const b=s.balls[0],p=s.spec,kind=s.kind;
    const first=ringRadius(s,s.score),dense=kind==='dense',wave=kind==='wave';
    const minimum=dense?28+74*s.score/s.target:p.inner*.65;
    const shrink=dense?Math.min(81+220*s.score/s.target,Math.max(0,first-minimum)*.9):
      wave?Math.min(1.3,Math.max(0,first-p.inner*.76)*.17):0;
    const parts=Math.max(1,Math.ceil((Math.hypot(b.vx,b.vy)+shrink+first*3.2*Math.abs(s.c.spin))*DT/Math.max(1,b.r*.66)));
    const dt=DT/parts;
    for(let j=0;j<parts && s.score<s.target;j++){
      const before=radiusOf(b);
      s.contraction+=shrink*dt;
      for(let i=s.score;i<s.target;i++)s.gates[i].a+=s.gates[i].omega*s.c.spin*dt;
      b.vy+=p.gravity*s.c.gravity*dt;b.x+=b.vx*dt;b.y+=b.vy*dt;
      while(s.score<s.target){
        const i=s.score,gate=s.gates[i],r=ringRadius(s,i),gap=ringGap(s,i);
        const half=ringWidth(s,i)/2,d=radiusOf(b),a=Math.atan2(b.y-CY,b.x-CX);
        if(d+b.r+half<r)break;
        const rel=wrapped(a-gate.a);
        if(Math.abs(rel)<gap){
          const end=gate.a+(rel<0?-gap:gap),[x,y]=polar(r,end);
          const nx=Math.cos(end),ny=Math.sin(end),rot=gate.omega*s.c.spin;
          const vx=-ny*r*rot-nx*shrink,vy=nx*r*rot-ny*shrink;
          b.vx-=vx;b.vy-=vy;
          const hit=pointContact(b,x,y,b.r+half,.98);
          b.vx+=vx;b.vy+=vy;
          if(hit)s.events++;
          if(hit || radiusOf(b)<r || d+shrink*dt<=before)break;
          s.score++;s.events++;s.lastPass=s.t;
          s.exits.push({radius:r,angle:gate.a,omega:rot,color:gate.tone,gap,width:ringWidth(s,i),time:s.t});
          if(kind==='comet'||kind==='counter')burst(s,b.x,b.y,kind==='counter'?'#77d4fc':'#aaeded',false,5);
          if(s.score===s.target){finish(s,true,'Все кольца пройдены');break;}
          continue;
        }
        // Confine the marble to the inner face. A dense neighboring band can extend
        // back into the marble when the preceding arc falls; resolve that shallow overlap.
        const nx=(b.x-CX)/(d||1),ny=(b.y-CY)/(d||1),limit=Math.max(1,r-half-b.r);
        b.x=CX+nx*limit;b.y=CY+ny*limit;
        const vx=-nx*shrink,vy=-ny*shrink;
        b.vx-=vx;b.vy-=vy;
        if(reflect(b,-nx,-ny,.995))s.events++;
        b.vx+=vx;b.vy+=vy;
        break;
      }
    }
    if(dense){
      // The source tracks a marble inside a field much larger than the viewport. This
      // camera is continuous at its inner radius, including the exact instant a ring leaves.
      const distance=radiusOf(b);
      s.viewScale=distance<=118?1:(118+32*(1-Math.exp(-(distance-118)/32)))/distance;
    }
    // The maximum tangential impulse of an arbitrarily fast animated lip stays bounded.
    const maxSpeed=dense?545:360;
    if(Math.hypot(b.vx,b.vy)>maxSpeed)velocity(b,maxSpeed);
    if(kind==='comet'||kind==='counter'){
      s.path.push({x:b.x,y:b.y,age:s.t});
      while(s.path[0]?.age<s.t-(kind==='comet'?1.03:.52))s.path.shift();
    }
    s.exits=s.exits.filter(e=>s.t-e.time<(wave?.67:.3));
  }
  function trailDraw(g,s) {
    const n=s.path.length;
    for(let i=1;i<n;i++){
      const t=i/n,prev=s.path[i-1],next=s.path[i];
      g.strokeStyle=s.kind==='comet'?colored('#ffeb81',t*.83):fullyColored(s.t*53-t*130,68);
      if(s.kind==='counter')g.globalAlpha=t;
      g.lineWidth=(s.kind==='comet'?5.1:7)*t+.28;
      g.beginPath();g.moveTo(prev.x,prev.y);g.lineTo(next.x,next.y);g.stroke();
    }
    g.globalAlpha=1;
  }
  function ringDraw(g,s){
    const kind=s.kind;
    g.save();g.translate(CX,CY);g.scale(s.viewScale,s.viewScale);g.translate(-CX,-CY);
    if(kind==='counter'){
      const back=g.createRadialGradient(CX,CY,0,CX,CY,230);
      back.addColorStop(0,'#111520');back.addColorStop(1,'#050609');
      g.fillStyle=back;g.fillRect(0,0,400,346);
    }
    g.lineCap='butt';
    for(let i=s.score;i<s.target;i++){
      const gate=s.gates[i], radius=ringRadius(s,i);
      if(kind==='dense' && radius*s.viewScale>270)break;
      const gap=ringGap(s,i);
      arc(g,CX,CY,radius,gate.a+gap,gate.a+TAU-gap,gate.tone,ringWidth(s,i));
    }
    if(kind==='wave'||kind==='dense')for(const e of s.exits){
      const age=s.t-e.time,lifetime=kind==='wave'?.67:.3;
      g.globalAlpha=Math.max(0,1-age/lifetime);
      arc(g,CX,CY+age*age*165,e.radius,e.angle+e.gap+age*e.omega,e.angle+TAU-e.gap+age*e.omega,e.color,e.width);
    }
    g.globalAlpha=1;
    g.lineCap='round';
    if(s.path.length && (!s.result || s.t-s.result.at<.10))trailDraw(g,s);
    if(kind==='dense')label(g,String(s.target-s.score),CX,CY,17/s.viewScale,pastels[Math.floor(s.t*2)%5],'center');
    if(kind==='counter'){
      g.fillStyle='#0d1d1b';g.fillRect(CX-32,1,64,25);g.strokeStyle='#5ad588';g.lineWidth=1.15;g.strokeRect(CX-32,1,64,25);
      label(g,'КОЛЕЦ ОСТАЛОСЬ',CX,6.7,5,'#d2f1e1','center');label(g,String(s.target-s.score),CX,17,14,'#f3f8f6','center');
    }
    if(kind==='comet')label(g,String(s.target-s.score),CX,CY+161,14,'#ffffff','center');
    if(kind==='counter')label(g,'00:'+Math.max(0,45-s.t).toFixed(1).padStart(4,'0'),CX,334,14,'#eeeeef','center');
    if(kind==='counter'&&s.score===s.target)label(g,'СВОБОДА!',CX,CY,22,'#71e8aa','center');
    if(s.score<s.target||kind==='dense'||kind==='wave')solidMarbles(g,s.balls);
    g.restore();
  }
  const ringScene=kind=>({
    name:ringSpecs[kind].name,goal:'Пройди сквозь кольца',round:ringSpecs[kind].round,
    options:['spin','ring_gap','ring_width'],palette:ringSpecs[kind].palette,drawBodies:false,previewTime:kind==='dense'?4:2.5,
    game:{start:s=>ringStart(s,kind),step:ringStep,draw:ringDraw},
  });

  const spikeGap=2.28, spikeHalfWidth=.32;
  function launchSpike(s){
    const {x,y,vx,vy}=s.launch;
    const b=body(x,y,vx,vy,8.25*s.c.size,s.markers.length?fullyColored(s.markers.length*51,50):s.c.accent);
    s.balls=[b];s.wait=0;
  }
  const spikeMolt={
    name:'Колючий обод',goal:'Выведи шар через разрыв',round:48,options:['spin','spike_count','gravity'],
    palette:['#9baaed','#ed1024'],drawBodies:false,previewTime:11,
    game:{
      start(s){
        s.markers=[];s.wait=0;
        // A fixed, nearly vertical feed. Subpixel variation at release changes later rebounds.
        s.launch={x:CX-32.065+random(s,-.0001,.0001),y:CY-69.6,vx:.25+random(s,-.00002,.00002),vy:18};
        s.hue=random(s,-12,12)+hueOf(s.c.primary)-hueOf('#9baaed');
        const count=clamp(Math.round(s.c.spikes*4),14,85),step=TAU/count;
        s.teeth=[];
        for(let i=0;i<count;i++){
          const a=i*step;
          if(Math.abs(wrapped(a-spikeGap))<spikeHalfWidth)continue;
          s.teeth.push({i,a,width:step,points:[polar(RADIUS,a-step*.49),polar(RADIUS,a+step*.49),polar(RADIUS-17,a)]});
        }
        base(s,count);launchSpike(s);
      },
      step(s){
        s.hue+=62*s.c.spin*DT;
        if(s.wait){if(s.t>=s.wait)launchSpike(s);return;}
        const b=s.balls[0],n=Math.max(1,Math.ceil((Math.hypot(b.vx,b.vy)+500*s.c.gravity*DT)*DT/Math.max(1,b.r*.5)));
        for(let part=0;part<n;part++){
          b.vy+=500*s.c.gravity*DT/n;b.x+=b.vx*DT/n;b.y+=b.vy*DT/n;
          for(const m of s.markers)if(pointContact(b,m.x,m.y,b.r+m.r,.89))s.events++;
          const r=radiusOf(b);
          if(r+b.r<RADIUS-17)continue;
          for(const tooth of s.teeth){
            const angle=Math.atan2(b.y-CY,b.x-CX);
            if(Math.abs(wrapped(angle-tooth.a))>tooth.width+b.r/(r||1))continue;
            const [a,c,tip]=tooth.points;
            const sides=[[a,tip],[tip,c],[c,a]];
            let touched=false;
            for(const [p,q] of sides){
              const near=closestSegment(b.x,b.y,p,q);
              if(pointContact(b,...near,b.r,.1)){touched=true;break;}
            }
            if(!touched)continue;
            s.markers.push({x:b.x,y:b.y,r:b.r});s.score=s.markers.length;s.events++;
            burst(s,b.x,b.y,'#f0af51',false,14);
            s.balls=[];s.wait=s.t+.18;return;
          }
          if(r>RADIUS+b.r+3){
            s.events++;s.exit={x:b.x,y:b.y};
            for(let j=0;j<18;j++)burst(s,...polar(RADIUS,j*TAU/18),s.c.primary,false,3);
            finish(s,true,'Шар вышел');return;
          }
        }
      },
      settle(s){
        const b=s.balls[0];
        if(!b)return;
        travel(b,500*s.c.gravity);
        if(b.y-b.r>346||b.x+b.r<0||b.x-b.r>400)s.balls=[];
      },
      draw(g,s){
        if(!s.result?.won)for(const tooth of s.teeth){
          const tone=fullyColored(s.hue+tooth.i/s.target*360,69);
          g.fillStyle=tone;g.beginPath();polygon(g,tooth.points);g.fill();
          arc(g,CX,CY,RADIUS,tooth.a-tooth.width*.49,tooth.a+tooth.width*.49,tone,3.3);
        }
        if(s.result?.won){
          arc(g,CX,CY,RADIUS,spikeGap+spikeHalfWidth,spikeGap+TAU-spikeHalfWidth,'#353535',1.35);
          label(g,'Шар вышел',CX,CY,14,'#c2c2c2','center');
        }
        for(const m of s.markers)disc(g,m.x,m.y,m.r,'#898989');
        solidMarbles(g,s.balls);
      }
    }
  };

  const chromaticEcho={
    name:'Цветной отзвук',goal:'Заполни арену следом',round:65,options:['gravity'],palette:['#a4d725','#6989e5'],
    drawBodies:false,previewTime:16,
    game:{
      start(s){
        s.hue=random(s,66,84)+hueOf(s.c.primary)-hueOf('#a4d725');
        const b=body(CX-18+random(s,-3,3),CY-94,random(s,-2,2),10,4.2*s.c.size,s.c.primary);
        s.balls=[b];s.path=[];s.lastGrowth=-1;base(s,87);
      },
      step(s){
        const b=s.balls[0];travel(b,337*s.c.gravity);
        const dist=radiusOf(b)||1, nx=(b.x-CX)/dist,ny=(b.y-CY)/dist;
        const approach=b.vx*nx+b.vy*ny;
        if(circleWall(b,RADIUS)&&approach>12&&s.t-s.lastGrowth>.22){
          s.events++;s.score++;s.lastGrowth=s.t;
          if(s.score===1) {b.vx+=95;velocity(b,311);}
          b.r=Math.min(4.2+s.t*1.32,RADIUS-.25,b.r+1.22*s.c.size);
          b.x=CX+nx*(RADIUS-b.r-.05);b.y=CY+ny*(RADIUS-b.r-.05);
          if(approach<64){b.vx-=(64-approach)*nx;b.vy-=(64-approach)*ny;}
          s.hue+=random(s,67,119)+(hueOf(s.c.accent)-hueOf('#6989e5'))*.14;
          b.color=fullyColored(s.hue,48);
          if(b.r>=RADIUS-.5)finish(s,true,'Арена заполнена');
        }
        if(s.tick%2===0) {
          s.path.push({x:b.x,y:b.y,r:b.r,hue:s.hue});
          if(s.path.length>760)s.path.shift();
        }
      },
      draw(g,s){
        g.save();
        g.beginPath();g.arc(CX,CY,RADIUS,0,TAU);g.clip();
        // Each imprint masks the previous rim. The visible side of the moving circles
        // becomes a continuous ribbed tube, retaining the actual ballistic arcs.
        for(let i=0;i<s.path.length;i++){
          const p=s.path[i],tone=fullyColored(p.hue,33);
          g.beginPath();g.arc(p.x,p.y,p.r,0,TAU);
          g.fillStyle='#09090b';g.fill();
          g.strokeStyle=tone;g.lineWidth=.52;g.stroke();
        }
        solidMarbles(g,s.balls);g.restore();
        arc(g,CX,CY,RADIUS,0,TAU,s.balls[0].color,2.2);
      }
    }
  };
  return {
    glass_delta:{
      name:'Стеклянный сектор',goal:'Разбей стекло',round:86,options:['gravity','count'],
      palette:['#56eee0','#eb1422'],drawBodies:false,previewTime:5,
      game:{start:startGlass,step:glassStep,settle:glassStep,draw:glassDraw},
    },
    aperture_wave:ringScene('wave'),spike_molt:spikeMolt,comet_gates:ringScene('comet'),
    chronorings:ringScene('counter'),layered_arcs:ringScene('dense'),chromatic_echo:chromaticEcho,
  };
}
