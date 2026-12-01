export function buildScenesB(api) {
  const {TAU,DT,WIDTH,HEIGHT,CX,CY,clamp,mix,wrapped,colored,blend,random,coin,body,newBody,
    travel,velocity,reflect,circleWall,burst,finish,base,line,polyline,arc,disc,label}=api;

  const vortexRadius=164, eye=27;
  const vortex={
    start(s) {
      base(s,19);
      s.phase=random(s,-.26,.26);
      s.balls=[newBody(s,CX-4,CY+1,121,3.8*s.c.size,s.c.primary)];
      s.pulses=[];s.unwound=0;
    },
    step(s) {
      for(const pulse of s.pulses) pulse.age+=DT;
      s.pulses=s.pulses.filter(p=>p.age<.56);
      if(s.released!==undefined) {
        for(const b of s.balls) travel(b);
        if(s.t-s.released>1.85) finish(s,true,'Спираль раскрылась');
        return;
      }
      s.unwound+=(s.score/s.target-s.unwound)*Math.min(1,DT*6);
      const b=s.balls[0];
      travel(b,45*s.c.gravity);
      if(!circleWall(b,eye)) return;
      s.events++;s.score++;
      velocity(b,91+Math.sin(s.score)*7);
      const a=Math.atan2(b.y-CY,b.x-CX);
      s.pulses.push({x:b.x,y:b.y,angle:a,age:0});
      if(s.score<s.target) return;
      s.released=s.t;
      s.sparks=Array.from({length:145},()=>({
        angle:random(s,0,TAU),speed:random(s,18,157),size:random(s,.55,1.8),life:random(s,.7,2.4),
      }));
      s.balls=Array.from({length:3},(_,i)=>newBody(s,CX,CY,random(s,66,103),2+i,s.c.primary));
    },
    draw(g,s) {
      if(s.released===undefined) {
        const p=s.unwound;
        const paint=g.createRadialGradient(CX,CY,eye*.66,CX,CY,vortexRadius);
        paint.addColorStop(0,'#ffbd26');paint.addColorStop(.32,s.c.accent);
        paint.addColorStop(.68,'#945436');paint.addColorStop(.92,'#291562');paint.addColorStop(1,'#0e0736');
        disc(g,CX,CY,vortexRadius,paint);
        const pts=[], turns=2.65*(1-p)**.83;
        for(let i=0;i<=170;i++) {
          const u=i/170,a=s.phase+.34*s.t+.3+turns*u*TAU,r=mix(eye,vortexRadius,u);
          pts.push([CX+Math.cos(a)*r,CY+Math.sin(a)*r]);
        }
        g.save();g.beginPath();g.arc(CX,CY,vortexRadius,0,TAU);g.clip();
        polyline(g,pts,'#1e1b21',3.4+38*p**3);g.restore();
        disc(g,CX,CY,eye,'#353333');
        for(const pulse of s.pulses) {
          const p=pulse.age/.56;
          arc(g,pulse.x,pulse.y,2+p*22,0,TAU,colored('#ffe388',(1-p)*.72),1.5);
          if(s.score%5===2) arc(g,CX,CY,eye+p*61,0,TAU,colored('#ffefb4',(1-p)*.82),3+p);
        }
        const b=s.balls[0];
        for(let i=0;i<b.trail.length;i++) disc(g,...b.trail[i],b.r*i/10,colored(b.color,.05+.04*i));
        disc(g,b.x,b.y,b.r,b.color);
      } else {
        const t=(s.result?.at??s.t)-s.released;
        for(const p of s.sparks) {
          if(t>p.life)continue;
          const r=eye+t*p.speed;
          disc(g,CX+r*Math.cos(p.angle),CY+r*Math.sin(p.angle)+12*t*t,p.size,colored(s.c.accent,1-t/p.life));
        }
        if(t<.56) {
          arc(g,CX,CY,eye+t*191,0,TAU,colored('#fff4ce',1-t/.56),17*(1-t/.56)+1);
        }
        for(const [i,b] of s.balls.entries()) {
          arc(g,b.x,b.y,20+i*8+t*12,0,TAU,colored(i===0?s.c.accent:s.c.primary,.83),1.65);
          disc(g,b.x,b.y,2.5,b.color);
        }
      }
    },
  };

  const tray=[31,61,91,122,152];
  const marbleColors=['#ed4479','#4bbfec','#a052cd','#efba4d','#51c367','#e66140','#5a55d0'];
  const marbleLimit=360;
  // The arch shares its left lip with the outer return and its right lip
  // with the penultimate cup. The remaining right-hand slot is the inlet.
  const leftLip=CX-tray.at(-1),rightLip=CX+tray.at(-2);
  const arcTop={x:(leftLip+rightLip)/2,y:CY,r:(rightLip-leftLip)/2};
  const triangleAngle=4.37,markerRadius=11.6,railHalf=.9;
  const targetCenters=tray.slice(0,4).map(r=>({x:CX,y:CY+r-14}));
  // Local x follows the rail tangent. The triangle is fixed to the upper arch
  // at the position occupied by the white deflector in the source.
  const deflector=[[-9,0],[8,0],[3,5]].map(([t,inward])=>{
    const nx=Math.cos(triangleAngle),ny=Math.sin(triangleAngle);
    return [arcTop.x+(arcTop.r-inward)*nx-t*ny,arcTop.y+(arcTop.r-inward)*ny+t*nx];
  });
  function trayFactor(s,lane) { return clamp(4-lane+s.c.multiplier-2,1,6); }
  function bead(s,delay=0,launch=random(s,345,370)) {
    const color=marbleColors[Math.floor(random(s,0,marbleColors.length))];
    const radius=clamp(6.2*s.c.size,3.5,8);
    const b=body(CX+tray.at(-1)-radius-railHalf,CY,0,0,radius,color);
    b.mode='rim';b.angle=0;b.delay=delay;b.launch=launch;b.speed=launch;b.lane=-1;
    return b;
  }
  function roller(b,center,r,a,speed) {
    b.x=center+r*Math.cos(a);b.y=CY+r*Math.sin(a);
    b.vx=-Math.sin(a)*speed;b.vy=Math.cos(a)*speed;
  }
  function triangleContact(s,b) {
    let best=null;
    for(let i=0;i<3;i++) {
      const [x,y]=deflector[i],[x2,y2]=deflector[(i+1)%3];
      const dx=x2-x,dy=y2-y;
      const q=clamp(((b.x-x)*dx+(b.y-y)*dy)/(dx*dx+dy*dy),0,1);
      const hx=x+q*dx,hy=y+q*dy,ox=b.x-hx,oy=b.y-hy,d=Math.hypot(ox,oy);
      if(d>b.r || d<1e-9 || (best && d>=best.d))continue;
      best={x:hx,y:hy,d,nx:ox/d,ny:oy/d};
    }
    if(!best || b.vx*best.nx+b.vy*best.ny>=0)return false;
    b.x=best.x+best.nx*(b.r+.02);b.y=best.y+best.ny*(b.r+.02);
    reflect(b,best.nx,best.ny,.90);
    b.mode='fall';b.lane=-1;
    s.shots++;s.events++;
    s.deflection={x:best.x,y:best.y,at:s.t};
    return true;
  }
  function touchedMarker(b,x0,y0) {
    const dx=b.x-x0,dy=b.y-y0,length=dx*dx+dy*dy;
    for(const [i,target] of targetCenters.entries()) {
      const p=length>0?clamp(((target.x-x0)*dx+(target.y-y0)*dy)/length,0,1):0;
      const x=x0+p*dx,y=y0+p*dy;
      if(Math.hypot(x-target.x,y-target.y)<=b.r+markerRadius)return {lane:i,x,y};
    }
    return null;
  }
  function upperWall(b) {
    const dx=b.x-arcTop.x,dy=b.y-arcTop.y,d=Math.hypot(dx,dy);
    const r=arcTop.r-b.r-railHalf;
    if(d<=r || d===0)return;
    const nx=dx/d,ny=dy/d;
    b.x=arcTop.x+nx*r;b.y=arcTop.y+ny*r;
    reflect(b,-nx,-ny,.88);
  }
  function cupLips(b) {
    if(Math.abs(b.y-CY)>b.r+railHalf)return;
    for(const r of tray)for(const sign of [-1,1]) {
      const x=CX+sign*r,dx=b.x-x,dy=b.y-CY,d=Math.hypot(dx,dy),contact=b.r+railHalf;
      if(d>=contact || d<.001)continue;
      const nx=dx/d,ny=dy/d;
      b.x=x+nx*contact;b.y=CY+ny*contact;
      reflect(b,nx,ny,.88);
    }
  }
  function bowlMarble(s,b) {
    if(b.delay>0) {b.delay-=DT;return;}
    if(b.mode==='rim') {
      b.speed+=clamp(b.launch-b.speed,-185*DT,185*DT);
      const bottom=b.angle<Math.PI;
      const r=(bottom?tray.at(-1):arcTop.r)-b.r-railHalf;
      const travelSpeed=b.speed+25*Math.sin(b.angle)*s.c.gravity;
      b.angle+=travelSpeed*DT/r;
      const nextBottom=b.angle<Math.PI;
      roller(b,nextBottom?CX:arcTop.x,(nextBottom?tray.at(-1):arcTop.r)-b.r-railHalf,b.angle,travelSpeed);
      if(!nextBottom)triangleContact(s,b);
      return;
    }
    if(b.mode==='fall') {
      travel(b,439*s.c.gravity);
      cupLips(b);
      if(b.y<CY) {upperWall(b);triangleContact(s,b);return;}
      if(b.lane<0) {
        b.lane=tray.findIndex(r=>Math.abs(b.x-CX)+b.r<=r);
        if(b.lane<0)b.lane=4;
      }
      const dx=b.x-CX,dy=b.y-CY,d=Math.hypot(dx,dy);
      // A ball entering on the outer side of an inner cup cannot cross that
      // rail on the way to a different number.
      if(b.lane>0 && d<tray[b.lane-1]+b.r+railHalf && d>0) {
        const nx=dx/d,ny=dy/d,limit=tray[b.lane-1]+b.r+railHalf;
        b.x=CX+nx*limit;b.y=CY+ny*limit;reflect(b,nx,ny,.80);
      }
      if(d<=tray[b.lane]-b.r-railHalf)return;
      b.angle=Math.atan2(dy,dx);
      b.speed=(-Math.sin(b.angle)*b.vx+Math.cos(b.angle)*b.vy)*.46;
      b.mode='bowl';s.events++;
    }
    const r=tray[b.lane]-b.r-railHalf;
    b.speed=(b.speed+Math.cos(b.angle)*504*s.c.gravity*DT)*.991;
    b.angle+=b.speed*DT/r;
    if(b.angle<0||b.angle>Math.PI) {
      b.angle=clamp(b.angle,0,Math.PI);
      roller(b,CX,r,b.angle,b.speed);b.mode='fall';b.lane=-1;return;
    }
    roller(b,CX,r,b.angle,b.speed);
    if(b.lane===4 && Math.abs(Math.cos(b.angle))<.2) {
      b.speed+=Math.min(210*DT,Math.max(0,b.launch-b.speed));
      if(b.speed>45)b.mode='rim';
    }
  }
  function driftMarble(s,b) {
    const oldR=Math.hypot(b.x-CX,b.y-CY);
    travel(b,198*s.c.gravity);
    cupLips(b);
    if(b.y<CY) {
      upperWall(b);
    } else {
      const dx=b.x-CX,dy=b.y-CY,d=Math.hypot(dx,dy);
      if(d<.001)return;
      for(const radius of tray) {
        if(Math.abs(d-radius)>=b.r+railHalf && (oldR-radius)*(d-radius)>=0)continue;
        const sign=oldR<radius?-1:1,nx=dx/d*sign,ny=dy/d*sign;
        b.x=CX+dx/d*radius+nx*(b.r+railHalf);b.y=CY+dy/d*radius+ny*(b.r+railHalf);
        reflect(b,nx,ny,.67);break;
      }
      circleWall(b,152-railHalf);
    }
  }
  function crowdContacts(s) {
    const cells=new Map();
    for(const b of s.balls) {
      if(b.delay>0)continue;
      const x=Math.floor(b.x/16),y=Math.floor(b.y/16);
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++) {
        const near=cells.get((x+i)*64+y+j);
        if(!near)continue;
        for(const a of near) {
          const dx=b.x-a.x,dy=b.y-a.y,d2=dx*dx+dy*dy,r=b.r+a.r;
          if(d2>=r*r || d2<1e-8)continue;
          if(b.mode!=='loose' && b.y<CY-8 && b.mode==='rim' && a.mode==='rim') {
            // Beads leave the upper guide when the row ahead packs together.
            b.mode='loose';b.vx*=.61;b.vy*=.61;
          }
          if(b.mode!=='loose' && a.mode!=='loose')continue;
          const d=Math.sqrt(d2),nx=dx/d,ny=dy/d;
          const both=b.mode==='loose' && a.mode==='loose';
          const shift=(r-d)*(both ? .44 : .85);
          if(b.mode==='loose'){b.x+=nx*shift;b.y+=ny*shift;}
          if(a.mode==='loose'){a.x-=nx*shift;a.y-=ny*shift;}
          const v=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
          if(v>=0)continue;
          const kick=-v*(both ? .67 : 1.05);
          if(b.mode==='loose'){b.vx+=nx*kick;b.vy+=ny*kick;}
          if(a.mode==='loose'){a.vx-=nx*kick;a.vy-=ny*kick;}
        }
      }
      const key=x*64+y;
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push(b);
    }
  }
  function rimColor(s) {
    const c=s.c.primary;
    const r=parseInt(c.slice(1,3),16),g=parseInt(c.slice(3,5),16),b=parseInt(c.slice(5),16);
    const phase=Math.atan2(Math.sqrt(3)*(g-b),2*r-g-b)*180/Math.PI;
    return 'hsl('+((phase+s.t*67+360)%360)+' 61% 68%)';
  }
  const cascade={
    start(s) {
      base(s,marbleLimit);
      s.balls=[bead(s)];s.score=1;s.shots=0;
    },
    step(s) {
      const next=[];
      let population=s.balls.length;
      for(const b of s.balls) {
        const x0=b.x,y0=b.y;
        if(b.mode==='loose') {
          driftMarble(s,b);
          if(b.y<CY)triangleContact(s,b);
        } else bowlMarble(s,b);
        const marker=touchedMarker(b,x0,y0);
        if(!marker || b.delay>0) {next.push(b);continue;}
        b.lane=marker.lane;
        s.lastMarker={...marker,at:s.t};
        const n=Math.min(trayFactor(s,b.lane),marbleLimit-population+1);
        population+=n-1;
        s.events++;
        for(let i=0;i<n;i++) {
          // A recirculated shot sheds energy. Its exit speed and the actual
          // deflector normal determine which open cup receives the next ball.
          const launch=clamp(b.launch*.85+random(s,-12,12),181,375);
          next.push(bead(s,random(s,0,.07)+i*.085,launch));
        }
      }
      s.balls=next;s.score=population;
      if(population>88 && s.tick%2===0)crowdContacts(s);
    },
    draw(g,s) {
      const tone=rimColor(s);
      arc(g,arcTop.x,arcTop.y,arcTop.r,Math.PI,TAU,tone,1.8);
      g.fillStyle='#f4f1ef';g.beginPath();g.moveTo(...deflector[0]);
      g.lineTo(...deflector[1]);g.lineTo(...deflector[2]);g.closePath();g.fill();
      if(s.deflection && s.t-s.deflection.at<.21) {
        const fade=1-(s.t-s.deflection.at)/.21;
        arc(g,s.deflection.x,s.deflection.y,2+(1-fade)*7,0,TAU,colored('#ffffff',fade*.75),1.1);
      }
      for(const r of tray) arc(g,CX,CY,r,0,Math.PI,tone,1.8);
      for(const [i,p] of targetCenters.entries()) {
        const color=[blend(s.c.accent,'#fff4bc',.4),'#87df98','#bd70d8','#82c7dc'][i];
        disc(g,p.x,p.y,markerRadius,color);
        if(s.lastMarker?.lane===i && s.t-s.lastMarker.at<.23)arc(g,p.x,p.y,markerRadius+2,0,TAU,'#fffdf0',1.4);
        label(g,'×'+trayFactor(s,i),p.x,p.y,8.3,'#211724','center');
      }
      for(const b of s.balls) {
        disc(g,b.x,b.y,b.r,b.color);arc(g,b.x,b.y,b.r,0,TAU,'#e1d4db',.55);
      }
    },
  };

  const racers=['#ec3931','#4461df','#eccb39','#3dc866'];
  function makeCourse(s) {
    const shaft=Math.round(random(s,119,143));
    const endOfShelf=Math.round(random(s,253,279));
    const upperSlot=Math.round(random(s,98,118));
    const blockEnd=Math.round(random(s,270,287));
    const n=Math.floor(random(s,4,8));
    const bars=Array.from({length:n},(_,i)=>[163+i*9,154,4.5,86]);
    const walls=[[75,5,249,7],[75,5,7,335],[317,5,7,335],[75,334,249,6],
      [82,95,upperSlot-12-82,8],[upperSlot+12,95,317-upperSlot-12,8],
      [82,145,endOfShelf-82,9],[shaft,240,317-shaft,9],
      [181,12,blockEnd-181,57],[184,249,14,7],[178,328,16,6]];
    return {shaft,endOfShelf,upperSlot,blockEnd,bars,walls,opensAt:random(s,11.4,14.8),finish:[blockEnd+4,25,313-blockEnd,8]};
  }
  function squareWall(b,rect) {
    const [x,y,w,h]=rect;
    const dx=b.x-(x+w/2),dy=b.y-(y+h/2);
    const ox=w/2+b.r-Math.abs(dx),oy=h/2+b.r-Math.abs(dy);
    if(ox<=0||oy<=0)return false;
    const nx=ox<oy?(dx<0?-1:1):0,ny=nx?0:(dy<0?-1:1);
    b.x+=nx*(ox+.005);b.y+=ny*(oy+.005);
    return reflect(b,nx,ny,.91);
  }
  function squareContact(a,b) {
    const dx=b.x-a.x,dy=b.y-a.y;
    const ox=a.r+b.r-Math.abs(dx),oy=a.r+b.r-Math.abs(dy);
    if(ox<=0||oy<=0)return false;
    const nx=ox<oy?(dx<0?-1:1):0,ny=nx?0:(dy<0?-1:1);
    const shift=(Math.min(ox,oy)+.006)*.5;
    a.x-=nx*shift;a.y-=ny*shift;b.x+=nx*shift;b.y+=ny*shift;
    const approach=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
    if(approach>=0)return false;
    const impulse=-approach*.94;
    a.vx-=nx*impulse;a.vy-=ny*impulse;
    b.vx+=nx*impulse;b.vy+=ny*impulse;
    return true;
  }
  function floodRects(s) {
    const q=s.pressure,{shaft,endOfShelf,upperSlot}=s.course;
    const reach=(start,span)=>clamp((q-start)/span,0,1);
    const westWidth=shaft-82,eastWidth=317-endOfShelf;
    return [[317-reach(0,180)*235,249,reach(0,180)*235,85],
      [82,249-reach(180,85)*95,westWidth,reach(180,85)*95],
      [82,154,reach(265,185)*235,86],
      [endOfShelf,154-reach(450,85)*51,eastWidth,reach(450,85)*51],
      [317-reach(535,190)*235,103,reach(535,190)*235,42],
      [82,103-reach(725,150)*91,upperSlot+12-82,reach(725,150)*91]];
  }
  function squareFace(g,b) {
    const r=b.r,a=Math.atan2(b.vy,b.vx);
    g.fillStyle=b.color;g.beginPath();g.moveTo(b.x-Math.cos(a)*r*3.4,b.y-Math.sin(a)*r*3.4);
    g.lineTo(b.x-Math.sin(a)*r,b.y+Math.cos(a)*r);g.lineTo(b.x+Math.sin(a)*r,b.y-Math.cos(a)*r);g.fill();
    g.fillStyle='#152632';g.fillRect(b.x-r,b.y-r,r*2,r*2);
    g.fillStyle=b.color;g.fillRect(b.x-r+.7,b.y-r+.7,r*2-1.4,r*2-1.4);
    for(const side of [-1,1]) {
      g.fillStyle='#fff';g.fillRect(b.x+r*side*.45-r*.24,b.y-r*.45,r*.46,r*.63);
      g.fillStyle='#27343c';g.fillRect(b.x+r*side*.45,b.y-r*.24,r*.19,r*.34);
    }
  }
  function roomFlow(b,c) {
    // Each room develops a current toward its exit. Within a room the racers
    // are free bodies with their own velocity, slip and wall/body impulses.
    if(b.room===0) {
      const exit=(82+c.shaft)*.5;
      if(b.x<c.shaft-b.r-3)return [clamp((exit-b.x)*.081,-.7,.7),-1];
      return [-1,0];
    }
    if(b.room===1) {
      if(b.x>c.endOfShelf+b.r+2)return [clamp(((317+c.endOfShelf)*.5-b.x)*.075,-.7,.7),-1];
      return [1,clamp((197-b.y)*.045,-.6,.6)];
    }
    if(b.room===2) {
      if(Math.abs(b.x-c.upperSlot)<12-b.r*.4)return [clamp((c.upperSlot-b.x)*.18,-1,1),-1];
      return [Math.sign(c.upperSlot-b.x),clamp((124-b.y)*.065,-.8,.8)];
    }
    if(b.x>c.blockEnd+b.r+2)return [clamp(((317+c.blockEnd)*.5-b.x)*.095,-1,1),-1];
    return [1,clamp((82-b.y)*.18,-1,1)];
  }
  const mazeSprint={
    start(s) {
      base(s,100);
      s.course=makeCourse(s);s.pressure=0;s.bars=s.course.bars;s.pairHits=0;s.wallHits=0;s.winner=null;
      const r=clamp(6.4*s.c.size,3.4,8.8),stride=2*r+5;
      const azimuth=random(s,-.55,.55),x=random(s,193,221),y=random(s,276,303);
      s.balls=racers.map((color,i)=>{
        const a=azimuth+i*TAU/4+random(s,-.21,.21),speed=random(s,57,88);
        const b=body(x+(i%2-.5)*stride,y+(Math.floor(i/2)-.5)*stride,Math.cos(a)*speed,Math.sin(a)*speed,r,color);
        b.room=0;b.drive=random(s,21,34);b.phase=random(s,0,TAU);return b;
      });
    },
    step(s) {
      s.pressure=Math.max(0,(s.t-2.1)*15.4);
      const flood=floodRects(s),c=s.course;
      const exposed=clamp(1-(s.t-c.opensAt)/1.4,0,1);
      s.bars=exposed?c.bars.map(([x,y,w,h])=>[x,y,w,h*exposed]):[];
      const blocks=s.bars.length?[...c.walls,...s.bars]:c.walls;
      const live=s.balls.filter(b=>!b.out&&!b.arrived);
      for(const b of live) {
        const [nx,ny]=roomFlow(b,c);
        const force=b.drive*clamp((s.t-.85)/1.9,0,1);
        const swim=Math.sin(s.t*1.72+b.phase)*17+Math.sin(s.t*.67+2*b.phase)*8;
        b.vx+=(force*nx-swim*ny-.50*b.vx)*DT;
        b.vy+=(force*ny+swim*nx-.50*b.vy)*DT;
        travel(b);
      }
      // Resolve a small pile against the same bounds used to draw the course.
      for(let pass=0;pass<3;pass++) {
        for(let i=0;i<live.length;i++)for(let j=i+1;j<live.length;j++) {
          if(squareContact(live[i],live[j])){s.pairHits++;s.events++;}
        }
        for(const b of live)for(const rect of blocks)if(squareWall(b,rect))s.wallHits++;
      }
      for(const b of live) {
        if(b.room===0 && b.y+b.r<240)b.room=1;
        if(b.room===1 && b.y+b.r<145)b.room=2;
        if(b.room===2 && b.y+b.r<95)b.room=3;
        // A square can cross back through an open passage after a collision.
        if(b.room===3 && b.y-b.r>103)b.room=2;
        if(b.room===2 && b.y-b.r>154)b.room=1;
        if(b.room===1 && b.y-b.r>249)b.room=0;
        const [fx,fy,fw,fh]=c.finish;
        if(b.x+b.r>=fx && b.x-b.r<=fx+fw && b.y+b.r>=fy && b.y-b.r<=fy+fh) {
          b.arrived=true;s.score=100;
          if(s.winner===null) {
            s.winner=b.color;burst(s,b.x,b.y,b.color,false,24);finish(s,true,'Квадрат на финише');
          }
          continue;
        }
        if(flood.some(([x,y,w,h])=>w>0&&h>0&&b.x>x&&b.x<x+w&&b.y>y&&b.y<y+h)) {
          b.out=true;s.events++;burst(s,b.x,b.y,b.color,false,9);
        } else {
          const fraction=b.room===0?(317-b.x)/235:b.room===1?(b.x-82)/235:b.room===2?(317-b.x)/235:(b.x-82)/235;
          s.score=Math.max(s.score,Math.min(99,Math.floor(25*(b.room+clamp(fraction,0,1)))));
        }
      }
      if(s.balls.every(b=>b.out))finish(s,false,'Волна заполнила трассу');
    },
    settle(s) { mazeSprint.step(s); },
    draw(g,s) {
      g.fillStyle='#65d43b';g.fillRect(0,0,WIDTH,HEIGHT);
      g.fillStyle='#77d745';for(let y=0;y<HEIGHT;y+=8)for(let x=(y%16?4:0);x<WIDTH;x+=8)g.fillRect(x,y,4,4);
      const grad=g.createLinearGradient(0,5,0,340);
      grad.addColorStop(0,'#86f6ef');grad.addColorStop(.65,'#b3fcfa');grad.addColorStop(1,'#e3dfda');
      g.fillStyle=grad;g.fillRect(78,8,243,330);
      g.fillStyle=s.c.accent;for(const rect of floodRects(s))g.fillRect(...rect);
      for(const [x,y,w,h] of s.course.walls) {
        g.fillStyle='#3a923c';g.fillRect(x-.5,y-.5,w+1,h+1);g.fillStyle=s.c.primary;g.fillRect(x,y,w,h);
      }
      g.fillStyle='#d52722';for(const rect of s.bars)g.fillRect(...rect);
      const [fx,fy,fw,fh]=s.course.finish;
      for(let i=0;i<4;i++)for(let j=0;j<2;j++) {
        g.fillStyle=(i+j)%2?'#faf9ee':'#263529';g.fillRect(fx+i*fw/4,fy+j*fh/2,fw/4,fh/2);
      }
      for(const b of s.balls)if(!b.out)squareFace(g,b);
    },
  };

  const ringTone=(s,i)=>blend(s.c.accent,Math.sin(i*.32+s.t*.47)>0?'#67ec29':'#12c5af',Math.abs(Math.sin(i*.32+s.t*.47)));
  const rimStroke=2;
  function activeGate(s,i) {
    const gate=s.gates[i];
    gate.activated=s.t;
    gate.speed=s.hand*(i%2?-1:1)*random(s,2.9,4.15)*s.c.spin;
    gate.drift=random(s,6.5,9.2);
  }
  function gateTip(b,g,a) {
    const nx=Math.cos(a),ny=Math.sin(a);
    const x=CX+nx*g.r,y=CY+ny*g.r;
    const dx=b.x-x,dy=b.y-y,d=Math.hypot(dx,dy),contact=b.r+rimStroke*.5;
    if(d>=contact || d<1e-9)return false;
    const ux=dx/d,uy=dy/d;
    b.x=x+ux*contact;b.y=y+uy*contact;
    const vx=-ny*g.r*g.speed-nx*g.drift,vy=nx*g.r*g.speed-ny*g.drift;
    b.vx-=vx;b.vy-=vy;const hit=reflect(b,ux,uy,.92);b.vx+=vx;b.vy+=vy;
    return hit;
  }
  function passGate(s,b,g,crushed) {
    g.closed=crushed;g.clearedAt=s.t;
    s.score++;s.events++;
    burst(s,b.x,b.y,s.c.accent,false,crushed?12:24);
    if(s.score>=s.target)finish(s,true,'Последнее кольцо пройдено');
    else activeGate(s,s.score);
  }
  const gateCarousel={
    start(s) {
      const count=clamp(s.c.rings,3,18);
      base(s,count);s.hand=coin(s);s.contacts=0;
      s.gates=Array.from({length:count},(_,i)=>({r:58+i*99/(count-1),a:-Math.PI/2,halfGap:.39}));
      activeGate(s,0);s.gates[0].a=Math.PI/2;
      s.balls=[newBody(s,CX,CY+random(s,-10,5),138,5.8*s.c.size,s.c.primary)];
    },
    step(s) {
      const b=s.balls[0],g=s.gates[s.score];if(!g)return;
      const substeps=4,dt=DT/substeps,minimum=b.r+rimStroke*.5+.25;
      for(let i=0;i<substeps;i++) {
        g.a+=g.speed*dt;
        g.r=Math.max(minimum,g.r-g.drift*dt);
        const room=g.r-b.r-rimStroke*.5;
        // Confinement dissipates motion during the final few pixels of closure.
        // There is no impulse when a crushed ring is retired.
        const limit=Math.min(255,Math.max(2,room*12));
        b.vy+=151*s.c.gravity*dt;
        if(Math.hypot(b.vx,b.vy)>limit)velocity(b,limit);
        b.x+=b.vx*dt;b.y+=b.vy*dt;
        const dx=b.x-CX,dy=b.y-CY,d=Math.hypot(dx,dy);
        const a=Math.atan2(dy,dx),gap=Math.abs(wrapped(a-g.a))<g.halfGap;
        if(gap) {
          const left=gateTip(b,g,g.a-g.halfGap),right=gateTip(b,g,g.a+g.halfGap);
          if(left||right){
            s.contacts++;s.events++;
            if(Math.hypot(b.vx,b.vy)>limit)velocity(b,limit);
          }
          const actualAngle=Math.atan2(b.y-CY,b.x-CX);
          if(Math.hypot(b.x-CX,b.y-CY)>=g.r && Math.abs(wrapped(actualAngle-g.a))<g.halfGap &&
             Math.hypot(b.x-CX-g.r*Math.cos(g.a-g.halfGap),b.y-CY-g.r*Math.sin(g.a-g.halfGap))>=b.r+rimStroke*.5-.01 &&
             Math.hypot(b.x-CX-g.r*Math.cos(g.a+g.halfGap),b.y-CY-g.r*Math.sin(g.a+g.halfGap))>=b.r+rimStroke*.5-.01) {
            passGate(s,b,g,false);return;
          }
        } else if(d>room && d>0) {
          const nx=dx/d,ny=dy/d;
          b.x=CX+nx*room;b.y=CY+ny*room;
          b.vx+=nx*g.drift;b.vy+=ny*g.drift;
          const hit=reflect(b,-nx,-ny,.97);
          b.vx-=nx*g.drift;b.vy-=ny*g.drift;
          if(hit){s.contacts++;s.events++;}
        }
        if(Math.hypot(b.vx,b.vy)>limit)velocity(b,limit);
        if(g.r<=minimum) {passGate(s,b,g,true);return;}
      }
    },
    settle(s) {
      const b=s.balls[0];
      // Leave the winning crossing visible when the insert continues past the finish.
      if(s.t-s.result.at>=.22 || b.x<b.r+5 || b.x>WIDTH-b.r-5 || b.y<b.r+5 || b.y>HEIGHT-b.r-5)return;
      travel(b,151*s.c.gravity);
    },
    draw(g,s) {
      for(let i=0;i<s.gates.length;i++) {
        const gate=s.gates[i],age=s.t-(gate.clearedAt??s.t);
        const finalGate=i===s.target-1 && s.result;
        if(!finalGate && gate.clearedAt!==undefined && age>.32)continue;
        g.save();g.globalAlpha*=1-clamp(age/.32,0,finalGate ? .56 : 1);
        arc(g,CX,CY,gate.r,gate.a+gate.halfGap,gate.a+TAU-gate.halfGap,ringTone(s,i),rimStroke);
        for(const a of [gate.a-gate.halfGap,gate.a+gate.halfGap]) {
          const nx=Math.cos(a),ny=Math.sin(a);
          line(g,CX+nx*(gate.r-1.5),CY+ny*(gate.r-1.5),CX+nx*(gate.r+1.5),CY+ny*(gate.r+1.5),'#e8ffdf',1.15);
        }
        g.restore();
      }
      const b=s.balls[0];
      for(let i=0;i<b.trail.length;i++)disc(g,...b.trail[i],b.r*(i+1)/11,colored(b.color,(i+1)*.04));
      disc(g,b.x,b.y,b.r,b.color);
    },
  };

  return {
    vortex:{name:'Вихрь света',goal:'Раскрой спираль',round:12,previewTime:4.2,options:['gravity'],palette:['#fff7ed','#fb942c'],game:vortex,drawBodies:false},
    cascade:{name:'Каскад множителей',goal:'Умножай шары в чашах',round:29,previewTime:17,options:['gravity','multiplier'],palette:['#daa577','#d98352'],game:cascade,drawBodies:false},
    maze_sprint:{name:'Трасса под давлением',goal:'Обгони волну',round:49,previewTime:19,options:[],palette:['#55ed48','#8032e8'],background:'#66ce40',game:mazeSprint,drawBodies:false},
    gate_carousel:{name:'Эстафета затворов',goal:'Пройди все кольца',round:60,previewTime:2.4,options:['spin','ring_count','gravity'],palette:['#fffafa','#76da84'],game:gateCarousel,drawBodies:false},
  };
}
