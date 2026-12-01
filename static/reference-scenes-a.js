// Logical coordinates stay in the same space for seeking, the editor and encoded output.
export function buildScenesA(api) {
  const {TAU, DT, WIDTH, HEIGHT, CX, CY, clamp, mix, wrapped, colored, blend, random, coin,
    body, travel, velocity, reflect, circleWall, sideWalls, base, finish, arc, disc, line, label} = api;

  const arenaRadius = 165;
  const depthPitch = 3.8;
  const depthCount = 12288;
  const floorY = s => 182 + s.score * depthPitch;
  function stackDust(s, surface, ball) {
    const count = Math.min(170, 9 + Math.ceil(Math.sqrt(s.power) * 2.2));
    for (let i = 0; i < count; i++) {
      s.dust.push({x: clamp(ball.x + random(s,-58,58),9,391), y: surface + random(s,-1,5),
        vx: random(s,-134,134), vy: random(s,-250,-28), age:0, color:s.layerColor});
    }
    if (s.dust.length>360) s.dust.splice(0,s.dust.length-360);
  }
  function settleDust(s) {
    for(const p of s.dust) {
      p.x+=p.vx*DT;p.vy+=310*DT;p.y+=p.vy*DT;p.age+=DT;
    }
    s.dust=s.dust.filter(p=>p.age<3);
  }
  const depth = {
    start(s) {
      base(s,depthCount);
      s.power=1;s.remainingLayers=0;s.layerFraction=0;s.cutRate=0;
      s.view=128-CY;
      s.dust=[];
      s.layerColor=s.c.accent;
      s.balls=[body(CX,128,random(s,48,66)*coin(s),2,Math.max(1.7,3*s.c.size),s.c.primary)];
    },
    step(s) {
      const b=s.balls[0];
      const old=b.y;
      if(s.remainingLayers) {
        // Keep the projectile at the cutting face. Every consumed layer lowers
        // the surface by one pitch, so late impacts show a continuous cascade.
        s.layerFraction+=s.cutRate*DT;
        const layers=Math.min(s.remainingLayers,Math.floor(s.layerFraction));
        s.layerFraction-=layers;
        s.score+=layers;
        s.remainingLayers-=layers;
        b.x+=b.vx*DT;b.y=floorY(s)-b.r+Math.min(1,s.layerFraction)*depthPitch;
        if(s.tick%3===0) stackDust(s,floorY(s),b);
        if(!s.remainingLayers) {
          s.power=Math.min(8192,s.power*2);
          s.layerFraction=0;b.y=floorY(s)-b.r;
          // Power buys penetration. A larger score no longer launches the ball
          // several screens above the shaft. Scale with g to bound apex height.
          const hop=Math.min(82,32+Math.log2(s.power)*5);
          b.vy=-Math.sqrt(2*170*s.c.gravity*hop);
          s.layerColor=blend(s.c.accent,'#6451d2',Math.min(1,Math.log2(s.power)/12));
          if(s.score===s.target) finish(s,true,'Стопка пройдена');
        }
      } else {
        travel(b,170*s.c.gravity);
        const floor=floorY(s);
        if(b.y+b.r>=floor && old<=floor && b.vy>0) {
          s.remainingLayers=Math.min(s.target-s.score,s.power);
          s.layerFraction=0;
          s.cutRate=s.power/(.12+.35*Math.log2(s.power+1));
          s.events++;stackDust(s,floor,b);b.y=floor-b.r;
        }
      }
      sideWalls(b,7,393);
      s.view=Math.max(s.view,b.y-CY);
      settleDust(s);
    },
    settle(s) {
      const b=s.balls[0];
      b.vx=0;b.vy=0;b.y=floorY(s)-b.r;
      settleDust(s);
    },
    draw(g,s) {
      const top=145-s.view, floor=floorY(s)-s.view;
      line(g,7,top,393,top,'#938ca5',1);
      line(g,7,Math.max(-2,top),7,HEIGHT,'#938ca5',1);
      line(g,393,Math.max(-2,top),393,HEIGHT,'#938ca5',1);
      if(floor<HEIGHT && s.score<s.target) {
        g.fillStyle=blend('#15091e',s.layerColor,.47);g.fillRect(8,floor,384,HEIGHT-floor);
        for(let y=floor+Math.max(0,Math.floor(-floor/depthPitch))*depthPitch;y<HEIGHT;y+=depthPitch) {
          g.fillStyle=s.layerColor; g.fillRect(8,y,384,1.8);
        }
      }
      if(s.result)line(g,8,floor,392,floor,s.layerColor,2.2);
      for(const p of s.dust) {
        const y=p.y-s.view;
        if(y < -4 || y > HEIGHT+4) continue;
        disc(g,p.x,y,1.5,colored(p.color,clamp((3-p.age)*.7,0,1)));
      }
      const b=s.balls[0];
      for(let i=0;i<b.trail.length;i++) {
        const [x,y]=b.trail[i];
        disc(g,x,y-s.view,b.r*(i+1)/10,colored(s.c.primary,(i+1)*.035));
      }
      disc(g,b.x,b.y-s.view,b.r,b.color);
      const text=String(s.result?0:(s.remainingLayers || s.power)),pad=text.length*3.4+3;
      label(g,text,clamp(b.x,pad,WIDTH-pad),b.y-s.view-11,11,s.c.primary,'center');
    },
  };

  function edgeGradient(g,s) {
    const gradient=g.createConicGradient(s.t*.19,CX,CY);
    for(const [i,color] of ['#a16ae3','#e29172','#bde07d','#64d0bd','#718ce7','#cc69c7','#a16ae3'].entries()) {
      gradient.addColorStop(i/6,color);
    }
    return gradient;
  }
  function multiplier(s) {
    const a=s.phase+s.t*s.turn;
    return {a,x:CX+arenaRadius*Math.cos(a),y:CY+arenaRadius*Math.sin(a)};
  }
  function newBloom(s,x,y,angle,r) {
    return body(x,y,Math.cos(angle)*158,Math.sin(angle)*158,r,s.c.primary);
  }
  const bloom={
    start(s) {
      base(s,32);s.score=1;s.phase=random(s,-.28,.28);s.turn=coin(s)*.55*s.c.spin;
      s.balls=[newBloom(s,CX+random(s,-48,48),CY-108,random(s,.65,2.05),3.7*s.c.size)];
    },
    step(s) {
      const port=multiplier(s),added=[];
      for(const b of s.balls) {
        travel(b,35*s.c.gravity);
        const dx=b.x-port.x,dy=b.y-port.y,d=Math.hypot(dx,dy);
        if(d>b.r+15.5)b.onPort=false;
        if(!b.onPort && d<=b.r+15 && d>0 && s.balls.length+added.length<32) {
          const nx=dx/d,ny=dy/d;
          const ux=-Math.sin(port.a)*arenaRadius*s.turn,uy=Math.cos(port.a)*arenaRadius*s.turn;
          b.vx-=ux;b.vy-=uy;reflect(b,nx,ny,.98);b.vx+=ux;b.vy+=uy;
          const dir=Math.atan2(b.vy,b.vx),r=3.8*s.c.size,spacing=r+.04;
          const cx=b.x,cy=b.y,tx=-Math.sin(dir),ty=Math.cos(dir);
          const next=newBloom(s,cx+tx*spacing,cy+ty*spacing,dir+.20,r);
          b.x=cx-tx*spacing;b.y=cy-ty*spacing;b.r=r;
          b.vx=158*Math.cos(dir-.20);b.vy=158*Math.sin(dir-.20);
          b.onPort=true;next.onPort=true;
          b.trail=[];next.trail=[];added.push(next);s.events++;
          circleWall(b,arenaRadius);circleWall(next,arenaRadius);
        } else if(circleWall(b,arenaRadius)) {
          s.events++;
          b.r=Math.min(101,b.r+(1.85+.039*b.r)*s.c.size);
          circleWall(b,arenaRadius);
        }
      }
      s.balls.push(...added);
      for(let i=0;i<s.balls.length;i++) for(let j=i+1;j<s.balls.length;j++) {
        const a=s.balls[i],b=s.balls[j],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy),range=a.r+b.r;
        if(d>=range || d<.001)continue;
        const nx=dx/d,ny=dy/d,invA=1/(a.r*a.r),invB=1/(b.r*b.r),inv=invA+invB;
        const overlap=(range-d+.01)/inv;
        a.x-=nx*overlap*invA;a.y-=ny*overlap*invA;b.x+=nx*overlap*invB;b.y+=ny*overlap*invB;
        const rel=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
        if(rel<0){
          const impulse=-1.94*rel/inv;
          a.vx-=nx*impulse*invA;a.vy-=ny*impulse*invA;b.vx+=nx*impulse*invB;b.vy+=ny*impulse*invB;
        }
        circleWall(a,arenaRadius);circleWall(b,arenaRadius);
      }
      // Moving paddles and collisions between bodies of very different masses
      // can otherwise produce a child that tunnels across several diameters.
      for(const b of s.balls)if(Math.hypot(b.vx,b.vy)>345)velocity(b,345);
      s.score=s.balls.length;
      if(s.score>=s.target)finish(s,true,'Арена заполнена');
    },
    draw(g,s) {
      g.strokeStyle=edgeGradient(g,s);g.lineWidth=1.8;g.beginPath();g.arc(CX,CY,arenaRadius,0,TAU);g.stroke();
      const p=multiplier(s);
      g.save();g.beginPath();g.arc(CX,CY,arenaRadius-.8,0,TAU);g.clip();
      disc(g,p.x,p.y,15,s.c.accent);
      g.translate(p.x,p.y);g.rotate(p.a+Math.PI/2);
      label(g,'×2',0,6,11,'#ffffff','center');g.restore();
      for(const b of s.balls) {
        const grad=g.createRadialGradient(b.x-b.r*.08,b.y-b.r*.08,0,b.x,b.y,b.r);
        grad.addColorStop(0,'#c5ffff');grad.addColorStop(.32,s.c.primary);grad.addColorStop(.8,'#075c83');grad.addColorStop(1,'#001017');
        g.fillStyle=grad;g.beginPath();g.arc(b.x,b.y,b.r,0,TAU);g.fill();
        arc(g,b.x,b.y,b.r,0,TAU,'#648f9b',.65);
      }
    },
  };

  const core=81, pitch=3.15;
  function notch(s,index) {
    // Adjacent rings are nearly aligned. Different wave lengths produce the uneven edge.
    return s.phase+s.hand*(index*.0067+s.t*.03)+.032*Math.sin(index*.81+s.phase)+.048*Math.sin(index*.171);
  }
  const radial={
    start(s) {
      base(s,1000);
      s.hand=coin(s);s.phase=Math.PI/2+random(s,-.14,.14);
      s.flash=0;s.contact=0;
      const a=s.phase+Math.PI+random(s,-.095,.095);
      s.balls=[body(CX,CY+32,Math.cos(a)*157,Math.sin(a)*157,4.2*s.c.size,s.c.primary)];
    },
    step(s) {
      const b=s.balls[0];
      let radius=core;
      travel(b,32*s.c.gravity);
      let distance=Math.hypot(b.x-CX,b.y-CY);
      const angle=Math.atan2(b.y-CY,b.x-CX);
      const nx=Math.cos(angle),ny=Math.sin(angle);
      s.flash=Math.max(0,s.flash-DT*2.8);
      while(s.score<s.target && distance+b.r>=radius) {
        const gap=notch(s,s.score);
        const isGap=Math.abs(wrapped(angle-gap))<.41-b.r/radius;
        if(!isGap) {
          if(b.vx*nx+b.vy*ny>0) {
            b.x=CX+nx*(radius-b.r);b.y=CY+ny*(radius-b.r);
            reflect(b,-nx,-ny);
            const speed=Math.hypot(b.vx,b.vy);
            const desired=clamp(speed,159,336);
            b.vx*=desired/speed;b.vy*=desired/speed;
            s.flash=1;s.events++;s.contact=angle;
            // The rim carries a tangential impulse so a glancing contact changes the next approach.
            if(s.score>0) { b.vx-=ny*s.hand*86;b.vy+=nx*s.hand*86; }
          }
          break;
        }
        if(distance<radius) break;
        // Follow the ball through the stack. Removing a ring shifts the camera
        // out by precisely one inter-ring distance, with no change to its velocity.
        distance-=pitch;
        b.x=CX+distance*nx;b.y=CY+distance*ny;
        const dot=b.vx*nx+b.vy*ny;
        if(dot>0) {
          const speed=clamp(dot+14,0,505);
          b.vx+=(speed-dot)*nx;b.vy+=(speed-dot)*ny;
        }
        s.score++;s.events++;
      }
      if(s.score===s.target) {
        s.clearedAt=s.t;
        finish(s,true,'Все кольца пройдены');
      }
    },
    settle(s) {
      const b=s.balls[0];
      if(s.t-s.clearedAt<.14 && b.x>5 && b.x<WIDTH-5 && b.y>5 && b.y<HEIGHT-5)
        travel(b,32*s.c.gravity);
    },
    draw(g,s) {
      const remaining=s.target-s.score;
      if(s.clearedAt!==undefined) {
        const age=s.t-s.clearedAt;
        arc(g,CX,CY,core+age*62,0,TAU,colored('#fbd774',Math.exp(-age*1.9)),2.2);
      }
      const halo=blend('#75dbde','#ffcf65',clamp((s.score-620)/360,0,1));
      const tint=s.c.accent;
      for(let i=0;i<remaining && core+i*pitch<290;i++) {
        const r=core+i*pitch, a=notch(s,s.score+i);
        const highlight=i<3?blend(halo,tint,i/4):tint;
        arc(g,CX,CY,r,a+.41,a+TAU-.41,highlight,i===0?1.65:.85);
      }
      if(remaining) {
        const grad=g.createRadialGradient(CX,CY,core*.58,CX,CY,core+13);
        grad.addColorStop(0,'#10101700');grad.addColorStop(.67,colored(halo,.055));
        grad.addColorStop(.83,colored(halo,.26));grad.addColorStop(1,colored(halo,0));
        disc(g,CX,CY,core+13,grad);
        const a=notch(s,s.score);arc(g,CX,CY,core,a+.41,a+TAU-.41,colored(halo,.85),1.2);
      }
      if(s.flash>0 && remaining) {
        const angle=s.contact,age=1-s.flash;
        const x=CX+core*Math.cos(angle),y=CY+core*Math.sin(angle);
        arc(g,CX,CY,core,angle-.12-age*.30,angle+.12+age*.30,colored('#fff4cb',s.flash),1.3+2*s.flash);
        arc(g,x,y,2+age*11,0,TAU,colored(halo,.8*s.flash),1.4);
      }
      const b=s.balls[0];
      for(let i=0;i<b.trail.length;i++) {
        const [x,y]=b.trail[i];
        disc(g,x,y,b.r*(.15+.8*i/10),colored(s.c.primary,.03+.05*i));
      }
      disc(g,b.x,b.y,b.r,s.c.primary);
      label(g,String(remaining),CX,CY,35,'#ffffff','center');
    },
  };

  const weave={
    start(s) {
      base(s,78);s.knots=[];s.lastTouch=-1;s.turn=0;
      s.balls=[body(CX+random(s,14,34),CY-99,random(s,-44,44),81,5.5*s.c.size,s.c.accent)];
    },
    step(s) {
      const b=s.balls[0];
      travel(b,234*s.c.gravity);
      if(!circleWall(b,arenaRadius) || s.t-s.lastTouch<.018) return;
      const a=Math.atan2(b.y-CY,b.x-CX);
      s.lastTouch=s.t;
      s.knots.push([CX+arenaRadius*Math.cos(a),CY+arenaRadius*Math.sin(a)]);
      s.score++;s.events++;
      b.r=Math.min(112,b.r+1.25*s.c.size);
      circleWall(b,arenaRadius);
      const v=Math.hypot(b.vx,b.vy), boost=clamp(v*1.009,152,430);
      b.vx*=boost/v;b.vy*=boost/v;
      s.turn+=b.vx*.0012;
      if(s.score>=s.target) finish(s,true,'Паутина готова');
    },
    draw(g,s) {
      const b=s.balls[0];
      arc(g,CX,CY,arenaRadius,0,TAU,s.c.primary,1.7);
      for(const [x,y] of s.knots) line(g,x,y,b.x,b.y,colored(s.c.primary,.61),.82);
      disc(g,CX,CY,2.8,s.c.primary);
      const grad=g.createRadialGradient(b.x-b.r*.28,b.y-b.r*.32,b.r*.05,b.x,b.y,b.r);
      grad.addColorStop(0,'#fff0a0');grad.addColorStop(.7,b.color);grad.addColorStop(1,blend(b.color,'#a16a00',.5));
      disc(g,b.x,b.y,b.r,grad);
      g.save();g.translate(b.x,b.y);g.rotate(.18*Math.sin(s.t*1.6)+s.turn);
      for(const x of [-.32,.32]) {
        disc(g,x*b.r,-.18*b.r,.22*b.r,'#fff9e7');
        disc(g,(x+.055)*b.r,-.20*b.r,.10*b.r,'#302617');
      }
      arc(g,0,b.r*.21,b.r*.22,.2,Math.PI-.2,'#50360d',Math.max(.65,b.r*.07));g.restore();
    },
  };

  return {
    stack_depth:{name:'Глубиномер',goal:'Пробей стопку',round:64,options:['gravity'],palette:['#fff9fd','#bb3b86'],background:'#0d0a20',game:depth,drawBodies:false},
    bloom_split:{name:'Дробление',goal:'Коснись множителя',round:74,options:['gravity','spin'],palette:['#38d9ff','#b5319f'],game:bloom,drawBodies:false},
    radial_sweep:{name:'Зачистка дуг',goal:'Пройди 1000 колец',round:21,options:['gravity'],palette:['#f7f2f3','#ae627e'],background:'#10070d',game:radial,drawBodies:false},
    chord_weave:{name:'Нити',goal:'Сплети паутину отскоков',round:40,options:['gravity'],palette:['#f3f3f1','#f5cc38'],game:weave,drawBodies:false},
  };
}
