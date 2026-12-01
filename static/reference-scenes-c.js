// Fixed-tick simulations. Kinematic collider points are also the drawing geometry.
export function buildScenesC(api) {
  const {TAU,DT,WIDTH,HEIGHT,CX,CY,clamp,mix,colored,random,coin,body,newBody,
    travel,velocity,circleWall,base,finish,line,polyline,arc,disc,label}=api;
  const radius=152;
  const point=(x,y,r,a)=>[x+r*Math.cos(a),y+r*Math.sin(a)];
  const pigments=['#e12635','#18b74d','#244eba','#c62c92','#e9bc26','#662ac5','#17adc6','#e57825'];
  const metal='#9b9da2';

  function pressureRace() {
    const left=98,right=302,top=12,bottom=329,wallLeft=168,wallRight=232,roof=96,bar=253;
    const tiles=['#e33c33','#eead15','#279548','#226bd0','#853bb1','#f66c1c'];
    function pairContacts(s){
      for(let i=0;i<s.balls.length;i++)for(let j=i+1;j<s.balls.length;j++){
        const a=s.balls[i],b=s.balls[j];
        if(a.win||b.win||a.lane!==b.lane||a.inManifold||b.inManifold)continue;
        const dx=b.x-a.x,dy=b.y-a.y,span=a.r+b.r;
        const ox=span-Math.abs(dx),oy=span-Math.abs(dy);
        if(ox<=0||oy<=0)continue;
        const nx=ox<oy?(Math.sign(dx)||1):0,ny=nx?0:(Math.sign(dy)||1);
        const ia=1/(a.r*a.r),ib=1/(b.r*b.r),depth=Math.min(ox,oy)+.005;
        a.x-=nx*depth*ia/(ia+ib);a.y-=ny*depth*ia/(ia+ib);
        b.x+=nx*depth*ib/(ia+ib);b.y+=ny*depth*ib/(ia+ib);
        const approach=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
        if(approach>=0)continue;
        const imp=-1.82*approach/(ia+ib);
        a.vx-=nx*imp*ia;a.vy-=ny*imp*ia;b.vx+=nx*imp*ib;b.vy+=ny*imp*ib;
        s.pairImpacts++;s.events++;
      }
    }
    function hit(s,index,b) {
      if(s.blocks[index]===0) return;
      const original=index===0?67:99;
      const strain=1-s.blocks[index]/original;
      const impact=Math.min(1.9,Math.abs(b.vy)/100);
      s.wear[index]+=(index===0?.24:.34)*(1+1.7*strain)*impact*impact;
      const damage=Math.min(s.blocks[index],Math.floor(s.wear[index]));
      s.wear[index]-=damage;s.blocks[index]-=damage;s.events++;s.score+=damage;
    }
    function square(g,b) {
      const r=b.r;
      g.fillStyle=b.color;g.fillRect(b.x-r,b.y-r,r*2,r*2);
      g.strokeStyle='#302737';g.lineWidth=.95;g.strokeRect(b.x-r,b.y-r,r*2,r*2);
      g.fillStyle='#fff';g.fillRect(b.x-r*.65,b.y-r*.3,r*.52,r*.49);g.fillRect(b.x+r*.15,b.y-r*.3,r*.52,r*.49);
      g.fillStyle='#222';g.fillRect(b.x-r*.46,b.y-r*.15,r*.29,r*.34);g.fillRect(b.x+r*.35,b.y-r*.15,r*.29,r*.34);
    }
    function block(g,x,y,w,h,n){
      if(n<=0)return;
      g.fillStyle='#92959a';g.fillRect(x,y,w,h);
      g.fillStyle='#d3d4d5';g.fillRect(x+3,y+3,w-6,h-7);
      g.fillStyle='#f4f4f2';g.beginPath();g.moveTo(x,y);g.lineTo(x+w,y);g.lineTo(x+w-5,y+6);g.lineTo(x+5,y+6);g.fill();
      label(g,String(n),x+w/2,y+h*.55,Math.min(20,h*.63),'#37373b','center');
    }
    return {
      start(s){
        base(s,67+99+99);
        s.blocks=[67,99,99];s.wear=[0,0,0];s.diverter=coin(s);s.winners=[];s.opened=[null,null,null];s.pairImpacts=0;
        const r=clamp(5*s.c.size,3,7);
        const positions=tiles.map((color,i)=>({
          x:CX+(i%3-1)*(2*r+1.4)+random(s,-.5,.5),
          y:118+Math.floor(i/3)*(2*r+9)+random(s,-3,3),
        }));
        s.balls=tiles.map(color=>{
          const at=positions.splice(Math.floor(random(s,0,positions.length)),1)[0];
          const b=body(at.x,at.y,random(s,24,64)*coin(s),random(s,-28,84),r*random(s,.92,1.04),color);
          b.lane=0;b.win=false;return b;
        });
      },
      step(s){
        pairContacts(s);
        for(const b of s.balls) {
          if(b.win) continue;
          if(b.inManifold){
            b.x+=b.vx*DT;
            const end=CX+(b.lane===1?-1:1)*69;
            if((b.lane===1 && b.x<=end)||(b.lane===2 && b.x>=end)){b.x=end;b.inManifold=false;b.vy=-random(s,133,154);}
            continue;
          }
          const lane=b.lane,centre=lane===0;
          const lo=centre?wallLeft+8:lane===1?left:wallRight;
          const hi=centre?wallRight-8:lane===1?wallLeft:right;
          const lift=lane>0&&s.blocks[lane]===0;
          travel(b,(lift?-190:180)*s.c.gravity);
          b.vy=clamp(b.vy,-205,238);
          if(b.x-b.r<lo || b.x+b.r>hi){b.x=clamp(b.x,lo+b.r,hi-b.r);b.vx=b.x<=lo+b.r?Math.abs(b.vx):-Math.abs(b.vx);}
          if(centre){
            const ceiling=roof+8+(1-s.blocks[0]/67)*107;
            if(b.y-b.r<ceiling){b.y=ceiling+b.r;b.vy=Math.max(40,Math.abs(b.vy));}
            if(s.blocks[0] && b.y+b.r>=bottom-32 && b.vy>0){
              b.y=bottom-32-b.r;b.vy=-Math.max(95,Math.abs(b.vy)*.77);hit(s,0,b);
            }
            if(!s.blocks[0] && b.y>=bottom-b.r){
              b.lane=s.diverter===-1?1:2;s.diverter=-s.diverter;
              // Travel through the bottom manifold before rebounding into the side chambers.
              b.inManifold=true;b.vx=(b.lane===1?-1:1)*118;b.vy=0;b.y=bottom-b.r;
            }
          } else if(!lift) {
            if(b.y-b.r<=bar+32){
              b.y=bar+32+b.r;if(b.vy<0){b.vy=Math.max(62,-b.vy*.72);hit(s,lane,b);}
            }
            if(b.y+b.r>=bottom){b.y=bottom-b.r;b.vy=-random(s,157,188);}
          } else if(b.y>bottom-b.r){b.y=bottom-b.r;b.vy=-Math.abs(b.vy)*.55;}
          else if(b.y<=top+b.r){
            b.win=true;b.winTime=s.t;b.y=top+b.r;s.winners.push(b);s.events++;
          }
          for(let i=0;i<3;i++)if(!s.blocks[i]&&s.opened[i]===null)s.opened[i]=s.t;
        }
        if(s.winners.length===s.balls.length)finish(s,true,'Гонка окончена');
      },
      draw(g,s){
        const bg=g.createLinearGradient(0,top,0,bottom);bg.addColorStop(0,'#ffffff');bg.addColorStop(1,'#b8f7e9');
        g.fillStyle='#154e40';g.fillRect(left-8,top-7,right-left+16,bottom-top+14);
        g.fillStyle=bg;g.fillRect(left,top,right-left,bottom-top);
        g.strokeStyle='#8cae32';g.lineWidth=5;g.strokeRect(left,top,right-left,bottom-top);
        const fill=s.c.accent;
        g.fillStyle=fill;g.fillRect(wallLeft+7,roof+7,wallRight-wallLeft-14,(1-s.blocks[0]/67)*111);
        if(!s.blocks[0]){
          g.fillRect(wallLeft+7,roof+7,wallRight-wallLeft-14,bottom-roof-7);
          for(let lane=1;lane<=2;lane++){
            const frac=1-s.blocks[lane]/99, rise=s.opened[lane]===null?0:clamp((s.t-s.opened[lane])*21,0,180);
            const y=bottom-Math.min(bottom-top-9,frac*40+rise);
            g.fillRect(lane===1?left+2:wallRight,y,wallLeft-left-1,bottom-y);
          }
        }
        const railColor=s.c.primary;
        polyline(g,[[wallLeft,bottom-36],[wallLeft,roof],[wallRight,roof],[wallRight,bottom-36]],'#728529',11);
        polyline(g,[[wallLeft,bottom-36],[wallLeft,roof],[wallRight,roof],[wallRight,bottom-36]],railColor,8);
        line(g,CX-4,top+3,CX-4,roof-6,'#6d9aab',2.5);line(g,CX+4,top+3,CX+4,roof-6,'#6d9aab',2.5);
        if(!s.blocks[0])line(g,CX+s.diverter*15,bottom-21,CX,bottom-7,'#789436',4);
        block(g,wallLeft+3,bottom-32,wallRight-wallLeft-6,32,s.blocks[0]);
        block(g,left+2,bar,wallLeft-left-6,32,s.blocks[1]);block(g,wallRight+4,bar,right-wallRight-6,32,s.blocks[2]);
        for(const b of s.balls)square(g,b);
        for(const [rank,b] of s.winners.entries()){
          const age=s.t-b.winTime;
          if(age<2.4)for(let j=0;j<18;j++){
            const angle=j*2.4+rank,spread=(19+(j%4)*7)*age;
            const x=b.x+Math.cos(angle)*spread,y=top+9+Math.sin(angle)*spread+13*age*age;
            disc(g,x,y,Math.max(.3,1.45-age*.45),b.color);
          }
          if(age>.75){
            const x=left+11+(rank%3)*60,y=top+23+Math.floor(rank/3)*15;
            g.fillStyle='#40504b';g.fillRect(x,y,50,12);label(g,String(rank+1),x+8,y+6,9,'#ffffff','center');
            g.fillStyle=b.color;g.fillRect(x+22,y+3,7,7);
          }
        }
      },
    };
  }

  function chords() {
    const ring=158,fanGrowth=[[0,4.1],[5,5],[9,8],[13,13],[18,24],[22,40],[25,78],[26.5,131],[27,ring-1]];
    function update(s) {
      const b=s.balls[0];
      if(s.result)return;
      travel(b,158*s.c.gravity);
      if(!circleWall(b,ring))return;
      const dx=b.x-CX,dy=b.y-CY,distance=Math.hypot(dx,dy)||1;
      const nx=dx/distance,ny=dy/distance;
      const last=s.knots.at(-1);
      const x=CX+ring*nx,y=CY+ring*ny;
      if(Math.hypot(x-last[0],y-last[1])<1)return;
      s.knots.push([x,y]);
      s.score=Math.min(s.target-1,s.score+1);s.events++;
      // Contacts close together as the ball grows and the available path shortens.
      const envelope=sampleCurve(fanGrowth,s.t)*s.initialSize;
      b.r=Math.min(ring-1,envelope,b.r*1.17+.4);
      const clearance=ring-b.r-.09;
      b.x=CX+nx*clearance;b.y=CY+ny*clearance;
      velocity(b,Math.min(695,268+s.score*8));
      if(b.r>ring*.90){s.score=s.target;finish(s,true,'Круг заполнен');}
    }
    return {
      start(s){
        base(s,100);s.knots=[[CX,CY]];s.initialSize=clamp(s.c.size,.9,1.12);
        s.balls=[body(CX+random(s,-13,13),CY-ring*.75,random(s,6,37)*coin(s),random(s,5,27),clamp(4.1*s.c.size,2,8),s.c.accent)];
      },
      step:update,
      draw(g,s){
        const b=s.balls[0];
        arc(g,CX,CY,ring,0,TAU,s.c.primary,1.05);
        g.lineWidth=.74;g.strokeStyle=s.c.primary;g.beginPath();
        for(const [x,y] of s.knots){g.moveTo(x,y);g.lineTo(b.x,b.y);}
        g.stroke();disc(g,CX,CY,1.8,s.c.primary);disc(g,b.x,b.y,b.r,s.c.accent);
      },
    };
  }

  function sampleCurve(keys,t){
    for(let i=1;i<keys.length;i++){
      if(t<=keys[i][0]){
        const [a,v]=keys[i-1],[b,w]=keys[i];
        return v*(w/v)**clamp((t-a)/(b-a),0,1);
      }
    }
    return keys.at(-1)[1];
  }
  const cones={kind:'cones',lead:[.36,.96],density:535,initial:'#ce4e98'};
  const petals={kind:'petals',lead:[.41,.98],density:515,initial:'#dc3166'};
  const gate={kind:'gate',lead:[.49,1.08],density:580,initial:'#d8502b'};
  const jaws={kind:'jaws',lead:[.33,.95],density:535,initial:'#da4e30'};
  const claws={kind:'claws',lead:[.56,1.17],density:545,initial:'#ee7f2d'};
  const directed=config=>config===petals||config===gate||config===jaws;
  const gateX=142,gateY=157,cap=47;
  const beadRadius=5.85,rotorHalfCycle=.95;
  function transform(cx,cy,x,y,theta){
    const c=Math.cos(theta),s=Math.sin(theta);return [cx+c*x-s*y,cy+s*x+c*y];
  }
  function bezier(p0,p1,p2,p3,n=10){
    return Array.from({length:n+1},(_,i)=>{
      const t=i/n,u=1-t;
      return [0,1].map(k=>u*u*u*p0[k]+3*u*u*t*p1[k]+3*u*t*t*p2[k]+t*t*t*p3[k]);
    });
  }
  const rectCentre=vertices=>vertices.reduce((acc,p)=>[acc[0]+p[0]/vertices.length,acc[1]+p[1]/vertices.length],[0,0]);
  // Project a pocket onto its travel axis for the short part of a stroke in
  // which the trapped beads deform with its faces.
  function chamber(poly,gap,sealed,dx,dy) {
    const nx=-dy,ny=dx;
    let lo=Infinity,hi=-Infinity,low=Infinity,high=-Infinity;
    for(const [x,y] of poly){
      const u=x*dx+y*dy,v=x*nx+y*ny;
      lo=Math.min(lo,u);hi=Math.max(hi,u);low=Math.min(low,v);high=Math.max(high,v);
    }
    return {poly,gap,sealed,dx,dy,lo,hi,low,high};
  }
  // Reflections of a rigid semicircular hook intersect a symmetry axis at
  // the hub and, after the tips pass, once more at the moving end of a lens.
  function petalPocket(hook,vertical,sign,width) {
    const dx=vertical?0:sign,dy=vertical?sign:0;
    const side=[],project=([x,y])=>vertical?[y,x]:[x,y];
    let previous=[0,0],sealed=false,thickness=0;
    for(const p of hook){
      const [u,v]=project(p);
      if(v<0 && previous[1]>0){
        const f=previous[1]/(previous[1]-v);
        side.push([previous[0]+(u-previous[0])*f,0]);sealed=true;break;
      }
      side.push([u,v]);thickness=Math.max(thickness,v);previous=[u,v];
    }
    const world=(u,v)=>[CX+dx*u-dy*v,CY+dy*u+dx*v];
    const poly=side.map(([u,v])=>world(u,v)).concat(side.slice(1).reverse().map(([u,v])=>world(u,-v)));
    return chamber(poly,2*thickness-width,sealed,dx,dy);
  }
  const hook=Array.from({length:22},(_,i)=>{
    const a=Math.PI*.995*i/21;
    return [42*(1-Math.cos(a)),42*Math.sin(a)];
  });
  const cam=bezier([0,0],[0,46],[52,87],[108,87],9).concat([[108,1]]);
  function parts(config,t,offset,releasedAt=null) {
    const phase=t+offset,shapes=[],pockets=[];
    const release=releasedAt===null?0:clamp((t-releasedAt)/1.35,0,1);
    const open=release*release*(3-2*release);
    if(config===cones) {
      // Counter-rotating cams meet along their faces at the rim, then
      // reverse with an impulse. The loaded mechanism never dwells at a stop.
      const halfWidth=.082,period=rotorHalfCycle;
      const stroke=Math.acos(clamp(Math.cos(phase*Math.PI/period),-1,1))/Math.PI;
      const minimum=halfWidth+1.1/(2*radius)-.000001;
      const half=mix(minimum+(Math.PI-2*minimum)*stroke,.74,open);
      const mid=mix(Math.PI*.5-.16+.19*Math.sin(phase*.69),Math.PI/2,open);
      for(const angle of [mid-half,mid+half]){
        const tip=point(CX,CY,54,angle),front=point(CX,CY,radius-.8,angle-halfWidth),back=point(CX,CY,radius-.8,angle+halfWidth);
        shapes.push({style:'rod',w:1.6,pts:[[CX,CY],tip]},{style:'cone',w:1.1,pts:[tip,front,back,tip]});
      }
      for(let i=0;i<2;i++){
        const from=i===0?mid-half:mid+half,to=i===0?mid+half:mid+TAU-half;
        const bisector=(from+to)/2;
        const rim=Array.from({length:19},(_,j)=>point(CX,CY,radius,from+halfWidth+(to-from-2*halfWidth)*j/18));
        const dx=Math.cos(bisector),dy=Math.sin(bisector);
        pockets.push(chamber([[CX,CY],...rim],radius*(to-from-2*halfWidth)-1.1,true,dx,dy));
      }
    } else if(config===petals){
      // The four hooks are rigid. The two diametrically opposed pairs run
      // continuously in opposite directions on coaxial shafts.
      const angle=phase*1.34;
      const profile=hook.map(([x,y])=>transform(0,0,x,y,-angle));
      for(const sx of [-1,1])for(const sy of [-1,1]){
        const pts=profile.map(([x,y])=>[CX+sx*x,CY+sy*y+sy*open*radius*.95]);
        shapes.push({style:'steel',w:8,pts});
      }
      const sx=Math.sin(angle)<0?-1:1,sy=Math.cos(angle)<0?-1:1;
      const quadrant=profile.map(([x,y])=>[x*sx,y*sy]);
      for(const vertical of [false,true])for(const sign of [-1,1])
        pockets.push(petalPocket(quadrant,vertical,sign,8));
    } else if(config===gate){
      for(const side of [-1,1]){
        const hinge=CX+side*(gateX+24),turns=phase/5.90+(side>0?.5:0),clock=turns-Math.floor(turns);
        const ease=(start,end)=>{const u=clamp((clock-start)/(end-start),0,1);return u*u*(3-2*u);};
        const swing=(1-ease(.04,.105)+ease(.30,.365))*1.49;
        const slide=ease(.139,.181)*(1-ease(.30,.365));
        const blades=[-1,1].map(sign=>({style:'steel',w:7,pts:cam.map(([x,y])=>{
          const [u,v]=transform(0,0,x*1.54,sign*y*1.46,sign*mix(swing,1.49,open));
          return [hinge-side*(u-slide*(108*1.54-23.75)),CY+v];
        })}));
        shapes.push(...blades);
        const tip=blades[0].pts.at(-1),wall=CX+side*gateX;
        const front=tip[0]+side*3.5,span=87*1.46;
        const poly=[[front,CY-span],[wall,CY-span],[wall,CY+span],[front,CY+span]];
        const seated=swing<.025;
        pockets.push(chamber(poly,seated?(wall-front)*side:145,seated,0,1));
      }
    } else if(config===jaws){
      for(const side of [-1,1]){
        const hinge=CX+side*radius,angle=phase*Math.PI/2.03+(side<0?0:Math.PI);
        const theta=mix(Math.acos(clamp(Math.cos(angle),-1,1)),Math.PI-.12,open);
        const ux=95.04*Math.cos(theta),uy=95.04*Math.sin(theta);
        const tx=ux+89.28*Math.sin(theta),ty=uy-89.28*Math.cos(theta);
        const blades=[-1,1].map(sign=>({style:'steel',w:8,pts:[[hinge,CY],[hinge-side*ux,CY+sign*uy],[hinge-side*tx,CY+sign*ty]]}));
        shapes.push(...blades);
        const nose=ty<0?ux+(tx-ux)*uy/(uy-ty):tx;
        const poly=[[hinge,CY],[hinge-side*ux,CY-uy],[hinge-side*nose,CY-Math.max(0,ty)],[hinge-side*nose,CY+Math.max(0,ty)],[hinge-side*ux,CY+uy]];
        pockets.push(chamber(poly,2*uy-8,ty<=0,-side,0));
      }
    } else {
      const axis=-Math.PI/4,spacing=mix(-1.5+132*(.5+.5*Math.cos(phase*1.61)),radius+32,open);
      const map=(x,y)=>transform(CX,CY,x,y,axis);
      shapes.push({style:'rail',w:2,pts:[map(-radius*1.29,0),map(radius*1.29,0)]});
      for(const side of [-1,1]){
        const pts=[[side*(spacing-24),-68],[side*spacing,-53],[side*spacing,53],[side*(spacing-24),68]].map(([x,y])=>map(x,y));
        shapes.push({style:'claw',w:7.5,pts});
      }
      const gap=Math.max(spacing,0),lip=clamp((spacing-24)/24,0,1)*15;
      const poly=[[-gap,-53-lip],[gap,-53-lip],[gap,53+lip],[-gap,53+lip]].map(([x,y])=>map(x,y));
      pockets.push(chamber(poly,2*spacing-7.5,spacing<27.75,-Math.sin(axis),Math.cos(axis)));
    }
    return {shapes,pockets};
  }

  function insidePocket(x,y,poly){
    let inside=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const a=poly[i],b=poly[j];
      if((a[1]>y)!==(b[1]>y) && x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    }
    return inside;
  }
  // Cache the finite differences of the actual segment endpoints. The normal
  // impulse includes wall speed at the contact, even on the sliding gate.
  function colliders(shapes,previous,h=DT/2) {
    const edges=[];
    for(let i=0;i<shapes.length;i++){
      const {pts,w}=shapes[i],old=previous[i].pts;
      for(let k=1;k<pts.length;k++){
        const [x,y]=pts[k-1],[ex,ey]=pts[k],dx=ex-x,dy=ey-y;
        const pad=w*.5+13;
        const [ox,oy]=old[k-1],odx=old[k][0]-ox,ody=old[k][1]-oy;
        edges.push({x,y,dx,dy,ox,oy,odx,ody,rail:shapes[i].style==='rail',len:dx*dx+dy*dy||1,r:w*.5,
          ax:(x-old[k-1][0])/h,ay:(y-old[k-1][1])/h,bx:(ex-old[k][0])/h,by:(ey-old[k][1])/h,
          left:Math.min(x,ex)-pad,right:Math.max(x,ex)+pad,top:Math.min(y,ey)-pad,bottom:Math.max(y,ey)+pad});
      }
    }
    return edges;
  }
  function pushEdge(b,e,oldX,oldY){
    if(b.x<e.left||b.x>e.right||b.y<e.top||b.y>e.bottom)return false;
    const f=clamp(((b.x-e.x)*e.dx+(b.y-e.y)*e.dy)/e.len,0,1);
    const qx=e.x+f*e.dx,qy=e.y+f*e.dy,dx=b.x-qx,dy=b.y-qy;
    const rr=b.r+e.r,sq=dx*dx+dy*dy;
    let nx,ny;
    const side=e.dx*dy-e.dy*dx;
    const oldSide=oldX===undefined?0:e.odx*(oldY-e.oy)-e.ody*(oldX-e.ox);
    if(oldSide*side<0 && f>0 && f<1){
      // A thin blade can sweep over a newly divided bead within one half tick.
      // Use the side it actually approached, including motion of both endpoints.
      const oldU=(oldX-e.ox)*e.odx+(oldY-e.oy)*e.ody;
      if(oldU>=0 && oldU<=e.odx*e.odx+e.ody*e.ody){
        const sign=Math.sign(oldSide)/Math.sqrt(e.len);nx=-e.dy*sign;ny=e.dx*sign;
      }
    }
    if(nx===undefined){
      if(sq>=rr*rr || sq<1e-9)return false;
      const d=Math.sqrt(sq);nx=dx/d;ny=dy/d;
    }
    b.x=qx+nx*(rr+.01);b.y=qy+ny*(rr+.01);
    const vx=mix(e.ax,e.bx,f),vy=mix(e.ay,e.by,f);
    const inward=(b.vx-vx)*nx+(b.vy-vy)*ny;
    if(inward>=0)return false;
    const impact=Math.min(510,-inward*1.88);
    b.vx+=impact*nx;b.vy+=impact*ny;return true;
  }
  function capWall(b) {
    const dx=b.x-CX,dy=b.y-CY;
    if(Math.abs(dy)<gateY-cap){
      if(Math.abs(dx)+b.r<=gateX)return false;
      b.x=CX+Math.sign(dx)*(gateX-b.r);b.vx=-Math.sign(dx)*Math.abs(b.vx);return true;
    }
    const centerY=CY+Math.sign(dy)*(gateY-cap);
    const rx=gateX-b.r,ry=Math.max(1,cap-b.r),ey=b.y-centerY;
    const u=dx/rx,v=ey/ry,dist=u*u+v*v;
    if(dist<=1)return false;
    const len=Math.sqrt(dist);b.x=CX+dx/len;b.y=centerY+ey/len;
    const gx=u/rx,gy=v/ry,n=Math.hypot(gx,gy),nx=gx/n,ny=gy/n;
    const impact=b.vx*nx+b.vy*ny;
    if(impact>0){b.vx-=2*impact*nx;b.vy-=2*impact*ny;}
    return true;
  }
  function outline(g,config,color){
    if(config!==gate){arc(g,CX,CY,radius,0,TAU,color,config===claws?.83:1.3);return;}
    g.beginPath();g.ellipse(CX,CY-gateY+cap,gateX,cap,0,Math.PI,TAU);
    g.lineTo(CX+gateX,CY+gateY-cap);g.ellipse(CX,CY+gateY-cap,gateX,cap,0,0,Math.PI);g.closePath();
    g.strokeStyle=color;g.lineWidth=1.3;g.stroke();
  }
  function seal(config,b){return config===gate?capWall(b):circleWall(b,radius);}
  function separate(s){
    // Adjacent grid cells contain every possible colliding pair (cell > diameter).
    const grid=s.grid,links=s.links,balls=s.balls,cell=s.cell;
    grid.fill(-1);
    for(let i=0;i<balls.length;i++){
      const b=balls[i];if(b.seat||b.outlet!==undefined)continue;
      const gx=clamp(Math.floor((b.x+120)/cell),1,62),gy=clamp(Math.floor((b.y+120)/cell),1,62),index=gy*64+gx;
      for(let yy=-1;yy<=1;yy++)for(let xx=-1;xx<=1;xx++){
        let j=grid[index+yy*64+xx];
        while(j!==-1){
          const p=balls[j],dx=b.x-p.x,dy=b.y-p.y,sq=dx*dx+dy*dy,rr=b.r+p.r;
          if(sq<rr*rr && sq>.00001){
            const d=Math.sqrt(sq),nx=dx/d,ny=dy/d,delta=(rr-d)*.47;
            b.x+=nx*delta;b.y+=ny*delta;p.x-=nx*delta;p.y-=ny*delta;
            const impulse=(b.vx-p.vx)*nx+(b.vy-p.vy)*ny;
            if(impulse<0){b.vx-=impulse*nx*.975;b.vy-=impulse*ny*.975;p.vx+=impulse*nx*.975;p.vy+=impulse*ny*.975;}
          }
          j=links[j];
        }
      }
      links[i]=grid[index];grid[index]=i;
    }
  }
  function cog(g,x,y,r,a){
    g.fillStyle='#9a9da3';g.beginPath();
    for(let i=0;i<48;i++){
      const [px,py]=point(x,y,i%4===1||i%4===2?r:r*.78,a+i*TAU/48);
      if(i)g.lineTo(px,py);else g.moveTo(px,py);
    }
    g.closePath();g.fill();disc(g,x,y,r*.52,'#53565b');disc(g,x,y,r*.24,'#ced0d4');
  }
  function drawPart(g,shape,accent){
    const p=shape.pts;
    if(shape.style==='cone'){
      const a=p[1],b=p[2],shade=g.createLinearGradient(...a,...b);
      shade.addColorStop(0,'#4c4d51');shade.addColorStop(.43,'#ccd0d0');shade.addColorStop(.64,'#838589');shade.addColorStop(1,'#393b40');
      g.fillStyle=shade;g.beginPath();g.moveTo(...p[0]);g.lineTo(...a);g.lineTo(...b);g.closePath();g.fill();
    } else if(shape.style==='steel'){
      polyline(g,p,'#55575e',shape.w+.65);polyline(g,p,accent||metal,shape.w-1);
      polyline(g,p,'#b7b9bc',Math.max(.6,shape.w*.18));
    } else if(shape.style==='claw'){
      const gradient=g.createLinearGradient(...p[0],...p.at(-1));
      gradient.addColorStop(0,'#62636e');gradient.addColorStop(.32,'#e5e6ee');gradient.addColorStop(.66,'#f2f2f4');gradient.addColorStop(1,'#71747d');
      polyline(g,p,gradient,shape.w);
    }else polyline(g,p,shape.style==='rod'?'#75767c':'#cacbd1',shape.w);
  }

  // Material reservoirs at the feed side of each mechanism. Their centres drift
  // with the local beads, while the tooling keeps each inlet within its pocket.
  // Coordinates and widths are fractions of the chamber radius.
  const deposits={
    jaws:[[-.47,-.02,.94,.90,'#3653cf'],[.28,-.02,.65,1.28,'#53ba38'],[.78,-.57,.60,.68,'#c4cb34'],[.70,.77,.79,.72,'#8236b7']],
    gate:[[-.76,-.10,.53,1.11,'#38b3cd'],[.38,-.62,.93,.66,'#c62955'],[.47,.65,.92,.68,'#c62955'],[-.10,.06,.70,.22,'#ddab43'],[-.77,.77,.34,.55,'#5751bb']],
    petals:[[-.63,.06,.75,1.17,'#62b935'],[.58,.01,.82,1.09,'#ca3184'],[.01,-.68,.85,.74,'#3d56ba'],[.05,.78,.69,.68,'#d98829']],
    cones:[[-.60,.18,.86,1.17,'#e18dba'],[.48,-.23,1.02,.94,'#eea9ce'],[.12,.76,.86,.68,'#f5dda2']],
  };
  const coneBands=[
    [0,['#e8aa48','#d98e37','#f0d458']],
    [7,['#e9a294','#ed877f','#8fdfce']],
    [11,['#9cdb9c','#94dea4','#e390b5']],
    [16,['#e69dc5','#eeaed3','#f3deab']],
    [22,['#e9e57d','#f4e9a5','#a6a3e3']],
    [26,['#c47767','#b9d69f','#e3d5a0']],
  ];
  function applyPigment(s,config){
    if(!s.pools || s.balls.length<18 || s.tick%6!==0)return;
    const pools=s.pools;
    for(const pool of pools){
      let vx=0,vy=0,total=0;
      for(const b of s.balls){
        const dx=(b.x-pool.x)/radius,dy=(b.y-pool.y)/radius;
        const influence=.36-dx*dx-dy*dy;
        if(influence<=0)continue;
        vx+=b.vx*influence;vy+=b.vy*influence;total+=influence;
      }
      const dt=6*DT;
      pool.x+=dt*((total?vx/total:0)*.48+(pool.feedX-pool.x)*.95);
      pool.y+=dt*((total?vy/total:0)*.48+(pool.feedY-pool.y)*.95);
    }
    for(const b of s.balls){
      const ux=(b.x-CX)/radius,uy=(b.y-CY)/radius;
      // Soft boundaries bend as the stamp changes direction. Existing material
      // retains its dye at the interface instead of flickering between deposits.
      const shearX=.08*Math.sin(3.4*uy+.66*s.t)+.035*Math.sin(7.8*uy-.39*s.t);
      const shearY=.07*Math.sin(3.2*ux-.41*s.t);
      let best=Infinity,chosen=0;
      for(let k=0;k<pools.length;k++){
        const v=pools[k],dx=((b.x-v.x)/radius+shearX)/v.rx,dy=((b.y-v.y)/radius+shearY)/v.ry;
        const pressure=dx*dx+dy*dy-(b.dye===k?.12:0);
        if(pressure<best){best=pressure;chosen=k;}
      }
      b.dye=chosen;
      if(config!==cones){b.color=pools[chosen].color;continue;}
      // A fresh colour arrives at the cone tip and travels outward through
      // the load. A small fraction of the previous feed remains between beads.
      const tipDelay=.85*Math.hypot(ux,uy)+.36*uy;
      const when=s.t-tipDelay;
      let band=0;while(band+1<coneBands.length && coneBands[band+1][0]<=when)band++;
      const pocket=b.speck?2:chosen;
      b.color=coneBands[band][1][pocket];
    }
  }

  // Aim the seeded initial ballistic launch through the first open throat.
  function feedFirst(s,config,r) {
    let last=parts(config,0,s.phase).pockets,first=null;
    for(let j=1;j<=240 && !first;j++){
      const at=j/30,next=parts(config,at,s.phase).pockets;
      const i=next.findIndex((p,i)=>(config===jaws||config===claws) ? p.sealed&&!last[i].sealed : p.sealed && last[i].gap>2*r+.8 && p.gap<=2*r+.8);
      if(i>=0)first={at,pocket:next[i],index:i};
      last=next;
    }
    const lead=random(s,...config.lead);
    if(first)s.phase+=first.at-lead;
    const geometry=parts(config,0,s.phase);
    s.shapes=geometry.shapes;s.pockets=geometry.pockets;
    const poly=first?.pocket.poly||s.pockets[0].poly;
    if(config===gate && first){
      const side=first.index===0?-1:1;
      return {x:CX+side*(gateX-r*1.8),y:CY+random(s,-48,48),
        lead,pocket:first.index,direction:side>0?0:Math.PI};
    }
    const [fx,fy]=rectCentre(poly);
    const offset=config===claws?coin(s)*23:0;
    const i=Math.floor(poly.length/2);
    const mouth=config===claws?rectCentre([poly[0],poly.at(-1)]):rectCentre([poly[i],poly[i+1]]);
    return {x:fx+offset,y:fy+offset,lead,pocket:first?.index??0,direction:Math.atan2(fy+offset-mouth[1],fx+offset-mouth[0])};
  }

  function scoopInlet(s,launch,r){
    // A rotating mouth may sweep a solid hook across an otherwise plausible
    // inlet. Check the approach to the open scoop before choosing the launch.
    // Only its initial position/velocity are selected; the simulation owns all contacts.
    const frames=[];let previous=s.shapes;
    for(let j=1;j<=Math.floor(launch.lead*2/DT);j++){
      const t=j*DT/2,next=parts(petals,t,s.phase);
      frames.push({t,edges:colliders(next.shapes,previous),pocket:next.pockets[launch.pocket]});
      previous=next.shapes;
    }
    return candidate=>{
      const b={...candidate};
      for(const f of frames){
        const oldX=b.x,oldY=b.y;
        b.vy+=7*s.c.gravity*DT/2;b.x+=b.vx*DT/2;b.y+=b.vy*DT/2;
        for(const e of f.edges)pushEdge(b,e,oldX,oldY);
        seal(petals,b);
        if(f.t>launch.lead-.10 && f.pocket.gap>2*r+.8 && insidePocket(b.x,b.y,f.pocket.poly))return true;
      }
      return false;
    };
  }
  function press(config){
    function hasRoom(s,x,y,r,edges) {
      if(config===gate){
        const rx=gateX-r,ry=cap-r;
        const u=(x-CX)/rx,v=Math.max(0,Math.abs(y-CY)-gateY+cap)/ry;
        if(u*u+v*v>1)return false;
      }else if((x-CX)**2+(y-CY)**2>(radius-r)**2)return false;
      for(const e of edges){
        if(x<e.left||x>e.right||y<e.top||y>e.bottom)continue;
        const f=clamp(((x-e.x)*e.dx+(y-e.y)*e.dy)/e.len,0,1);
        if((x-e.x-f*e.dx)**2+(y-e.y-f*e.dy)**2<(e.r+r+.06)**2)return false;
      }
      for(const b of s.balls)if((b.x-x)**2+(b.y-y)**2<(r+b.r-.02)**2)return false;
      return true;
    }
    function split(s,event,previous){
      const {i:pocket,inside:parents,stroke}=event;
      if(!parents.length || s.balls.length>=s.target)return;
      const before=s.balls.length,p=s.pockets[pocket];
      const color=pigments[(stroke+s.colorOffset)%pigments.length];
      s.captures++;
      for(const parent of parents){
        parent.stamps||=[];parent.stamps[pocket]=stroke;
        delete parent.seat;delete parent.flat;delete parent.loaded;
        const count=Math.min(s.multiplier,s.target-s.balls.length+1);
        const sine=Math.sin(Math.PI/Math.max(count,2));
        const childRadius=count===1?parent.r:parent.r*sine/(1+sine)*.97;
        const {x,y}=parent;
        for(let i=0;i<count;i++){
          const branch=(i%2===0?1:-1);
          const sign=config===cones?-1:(config===gate||config===claws)?branch:1;
          const speed=(config===gate?224:config===jaws?217:config===petals?173:161)*sign;
          const tangent=i-(count-1)/2,kick=random(s,-5,5)+tangent*13;
          const bead=i===0?parent:body(0,0,0,0,childRadius,color);
          // Families leave through the physical outlet along the length of
          // the closed seam. Siblings have a finite separation on release.
          const shift=tangent*(2*childRadius+.005);
          bead.x=x+shift*p.dx;bead.y=y+shift*p.dy;
          bead.vx=speed*p.dx-kick*p.dy;bead.vy=speed*p.dy+kick*p.dx;
          bead.color=color;bead.r=childRadius;bead.capturedAt=s.tick;bead.stamps=i?parent.stamps.slice():parent.stamps;
          bead.flat=.13;bead.tilt=Math.atan2(p.dy,p.dx);
          {
            const inletU=bead.x*p.dx+bead.y*p.dy;
            let nozzleU=sign>0?p.hi+parent.r:p.lo-parent.r;
            if(config===cones)nozzleU=inletU-12;
            if(config===gate)nozzleU=CY+branch*(87*1.46+4);
            if(config===claws)nozzleU=CX*p.dx+CY*p.dy+branch*69;
            if(config===petals)nozzleU=CX*p.dx+CY*p.dy+74;
            // The springs discharge down the closed seam to its real outlet.
            // The brief high pressure pulse ends as each bead emerges.
            const length=Math.abs(nozzleU-inletU);
            if(length>1)bead.outlet={dx:p.dx,dy:p.dy,remaining:length,
              impulse:Math.max(Math.abs(speed),length/.055)*Math.sign(nozzleU-inletU)};
          }
          bead.dye=parent.dye;bead.speck=(s.balls.length+i)*47%97<17;
          if(i){bead.bornAt=s.tick;s.balls.push(bead);}
          seal(config,bead);
        }
      }
      s.score=s.balls.length;s.events++;
      if(config===cones)s.rimTint=color;
      s.lastCapture={tick:s.tick,pocket,stroke,closed:true,parents:parents.length,births:s.score-before,gap:p.gap,previousGap:previous.gap};
      if(s.score===s.target){s.released=s.t;finish(s,true,'Камера открыта');}
    }
    function seat(b,p,index,stroke){
      const u=b.x*p.dx+b.y*p.dy,v=-b.x*p.dy+b.y*p.dx;
      b.seat={index,stroke,u:clamp((u-p.lo)/Math.max(.001,p.hi-p.lo),0,1),
        v:clamp((v-p.low)/Math.max(.001,p.high-p.low),0,1)};
    }
    function compress(b,p,h){
      const u=mix(p.lo,p.hi,b.seat.u),v=mix(p.low,p.high,b.seat.v);
      const x=u*p.dx-v*p.dy,y=u*p.dy+v*p.dx;
      b.vx=(x-b.x)/h;b.vy=(y-b.y)/h;b.x=x;b.y=y;
      b.flat=clamp(p.gap/(2*b.r),.13,1);b.tilt=Math.atan2(p.dy,p.dx);
    }
    function nearestBoundary(b,path){
      let best=Infinity,qx=b.x,qy=b.y;
      for(let j=0,i=path.length-1;j<path.length;i=j++){
        const a=path[i],z=path[j],dx=z[0]-a[0],dy=z[1]-a[1];
        const u=clamp(((b.x-a[0])*dx+(b.y-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
        const x=a[0]+u*dx,y=a[1]+u*dy,d=(x-b.x)**2+(y-b.y)**2;
        if(d<best){best=d;qx=x;qy=y;}
      }
      return [qx,qy];
    }
    // A bead in a sealed pocket still flies freely. Only constrain its centre
    // if another bead or a swept edge has pushed it through the moving shell.
    function containLoad(b,p){
      const path=p.poly;
      if(insidePocket(b.x,b.y,path))return;
      const [qx,qy]=nearestBoundary(b,path);
      const [cx,cy]=rectCentre(path),dx=cx-qx,dy=cy-qy,n=Math.hypot(dx,dy)||1;
      b.x=qx+dx/n*.08;b.y=qy+dy/n*.08;
      const v=(b.vx*dx+b.vy*dy)/n;
      if(v<0){b.vx-=1.5*v*dx/n;b.vy-=1.5*v*dy/n;}
    }
    function substep(s,at,h){
      const old=s.pockets,geometry=parts(config,at,s.phase,s.released);
      const edges=colliders(geometry.shapes,s.shapes,h);
      s.shapes=geometry.shapes;s.pockets=geometry.pockets;
      const released=s.released!==null;
      const closing=[],strokeFor=[];
      if(!released)for(let i=0;i<s.pockets.length;i++){
        const p=s.pockets[i],prior=old[i].gap,cam=s.strokes[i];
        if(!p.sealed || p.gap>prior+.0001){cam.closing=false;continue;}
        if(!cam.closing){
          if(p.gap>=prior-.0001)continue;
          cam.closing=true;cam.id=++s.strokeSerial;
        }
        if((config===cones && p.gap>140) || prior<0)continue;
        const event={i,stroke:cam.id,closed:prior>0 && p.gap<=0,inside:[]};
        closing.push(event);strokeFor[i]=event;
        if(config===cones && event.closed)s.impact={time:at,angle:Math.atan2(p.dy,p.dx)};
      }
      const gravity=(released?195:config===cones?112:config===claws?8:7)*s.c.gravity;
      for(const b of s.balls){
        if(!released && b.r<s.ballRadius)b.r=Math.min(s.ballRadius,b.r+s.ballRadius*h*1.8);
        if(b.outlet!==undefined){
          const jet=b.outlet;
          if(released || jet.remaining<=.001){
            delete b.outlet;delete b.flat;
          }else{
            const travel=Math.min(Math.abs(jet.impulse)*h,jet.remaining);
            const shift=Math.sign(jet.impulse)*travel;
            b.x+=jet.dx*shift;b.y+=jet.dy*shift;jet.remaining-=travel;
            b.flat=.15;seal(config,b);continue;
          }
        }else if(!b.seat && b.flat!==undefined)delete b.flat;
        if(b.loaded && b.loaded.stroke!==strokeFor[b.loaded.index]?.stroke)delete b.loaded;
        if(b.seat && b.seat.stroke!==strokeFor[b.seat.index]?.stroke){delete b.seat;delete b.flat;}
        if(!b.seat && !released)for(const ev of closing){
          const p=s.pockets[ev.i],prev=old[ev.i];
          if(b.stamps?.[ev.i]===ev.stroke || prev.gap<=0)continue;
          if(!b.loaded && insidePocket(b.x,b.y,prev.poly))b.loaded={index:ev.i,stroke:ev.stroke};
          if(b.loaded?.index===ev.i && p.gap<=Math.max(2.4*b.r,12)){
            seat(b,prev,ev.i,ev.stroke);break;
          }
        }
        if(b.seat){
          const i=b.seat.index,ev=strokeFor[i];compress(b,s.pockets[i],h);
          if(ev.closed)ev.inside.push(b);
          continue;
        }
        const oldX=b.x,oldY=b.y;
        b.vy+=gravity*h;b.x+=b.vx*h;b.y+=b.vy*h;
        // A bead may enter on this half tick just as the faces seal.
        if(!released)for(const ev of closing){
          const p=s.pockets[ev.i];
          if(b.stamps?.[ev.i]===ev.stroke || p.gap<=0)continue;
          if(!b.loaded && insidePocket(b.x,b.y,p.poly))b.loaded={index:ev.i,stroke:ev.stroke};
          if(b.loaded?.index===ev.i && p.gap<=Math.max(2.4*b.r,12)){seat(b,p,ev.i,ev.stroke);break;}
        }
        if(b.seat)continue;
        let struck=false;
        for(const e of edges)if(pushEdge(b,e,oldX,oldY)){
          if(e.rail)s.railImpacts++;else {s.toolImpacts++;struck=true;}
        }
        if(!released && seal(config,b)){
          s.wallImpacts++;s.events++;
          if(config===petals){
            const dx=b.x-CX,dy=b.y-CY,d=Math.hypot(dx,dy)||1,tx=-dy/d,ty=dx/d;
            const drag=.085*(b.vx*tx+b.vy*ty);b.vx-=tx*drag;b.vy-=ty*drag;
          }
        }
        if(struck && directed(config) && Math.hypot(b.vx,b.vy)>220)velocity(b,220);
        else if(b.vx*b.vx+b.vy*b.vy>144400)velocity(b,380);
      }
      if(s.balls.length>1)separate(s);
      for(const b of s.balls){
        if(b.seat || b.outlet!==undefined)continue;
        for(const e of edges)pushEdge(b,e);
        // Each rotor blade is solid between its three boundaries. A contact
        // solver processing the neighboring cone or another bead may have
        // moved this centre inside it since its own edge pass.
        if(config===cones)for(const part of s.shapes){
          if(part.style==='cone' && insidePocket(b.x,b.y,part.pts)){
            const [qx,qy]=nearestBoundary(b,part.pts);
            const dist=Math.hypot(qx-b.x,qy-b.y)||1,nx=(qx-b.x)/dist,ny=(qy-b.y)/dist;
            const clearance=b.r+part.w/2+.01;
            b.x=qx+nx*clearance;b.y=qy+ny*clearance;
            const inward=b.vx*nx+b.vy*ny;
            if(inward<0){b.vx-=1.8*inward*nx;b.vy-=1.8*inward*ny;}
          }
        }
        if(!released)seal(config,b);
        if(b.loaded)containLoad(b,s.pockets[b.loaded.index]);
      }
      for(const ev of closing)if(ev.closed && s.released===null)split(s,ev,old[ev.i]);
    }
    function advance(s){
      if(s.released!==null && !s.balls.length && s.t-s.released>1.4){
        if(config===petals)s.shapes=parts(config,s.t,s.phase,s.released).shapes;
        return;
      }
      for(const end of [s.t-DT/2,s.t]){
        const start=end-DT/2;
        if(config===cones && s.released===null){
          // The exact angular impact may fall between two simulation samples.
          const turn=(Math.floor((start+s.phase)/rotorHalfCycle+1e-10)+1)*rotorHalfCycle-s.phase;
          if(turn>start+1e-9 && turn<end-1e-9){
            substep(s,turn,turn-start);substep(s,end,end-turn);continue;
          }
        }
        substep(s,end,DT/2);
      }
      if(s.released===null){applyPigment(s,config);return;}
      s.balls=s.balls.filter(b=>b.x>-40&&b.x<WIDTH+40&&b.y>-80&&b.y<HEIGHT+80);
    }
    return {
      start(s){
        const r=beadRadius*clamp(s.c.size,.58,1.65);
        const capacity=Math.round(clamp(config.density*(beadRadius/r)**2,170,650));
        base(s,capacity);s.score=1;s.cell=2*r+.5;s.grid=new Int16Array(4096);s.links=new Int16Array(capacity);
        s.pools=deposits[config.kind]?.map(([x,y,rx,ry,color])=>({x:CX+x*radius,y:CY+y*radius,feedX:CX+x*radius,feedY:CY+y*radius,rx,ry,color}));
        s.ballRadius=r;s.multiplier=clamp(Math.round(s.c.multiplier||2),1,4);s.phase=random(s,0,1.16);s.colorOffset=Math.floor(random(s,0,pigments.length));
        s.released=null;s.captures=0;s.wallImpacts=0;s.railImpacts=0;s.toolImpacts=0;
        const launch=feedFirst(s,config,r);s.strokeSerial=0;s.strokes=s.pockets.map(()=>({id:0,closing:false}));
        const edges=colliders(s.shapes,s.shapes);
        const acceleration=(config===cones?112:config===claws?8:7)*s.c.gravity;
        const enters=config===petals?scoopInlet(s,launch,r):null;
        let fallback;
        for(let attempt=0;attempt<360;attempt++){
          const angle=config===cones?random(s,0,TAU):launch.direction+random(s,config===petals?-1.09:-.30,config===petals?1.09:.30);
          const speed=random(s,66,146);
          const vx=Math.cos(angle)*speed-(config===petals?(launch.y-CY)*.91:0);
          const vy=Math.sin(angle)*speed+(config===petals?(launch.x-CX)*.91:0);
          const x=launch.x+random(s,-6,6)-vx*launch.lead;
          const y=launch.y+random(s,-6,6)-vy*launch.lead-.5*acceleration*launch.lead**2;
          if(!hasRoom(s,x,y,r,edges))continue;
          const candidate=body(x,y,vx,vy,r,config.initial);fallback||=candidate;
          if(enters && attempt<32 && !enters(candidate))continue;
          s.balls.push(candidate);break;
        }
        if(!s.balls.length && fallback)s.balls.push(fallback);
        if(!s.balls.length){
          // A large user-selected radius may block every launch near a narrow
          // throat. Find a real free location in the chamber for that radius.
          for(let y=CY-radius+r;y<=CY+radius-r && !s.balls.length;y+=2*r){
            for(let x=CX-radius+r;x<=CX+radius-r;x+=2*r)if(hasRoom(s,x,y,r,edges)){
              s.balls.push(newBody(s,x,y,random(s,55,107),r,config.initial));break;
            }
          }
        }
      },
      step:advance,settle:advance,
      draw(g,s){
        for(const b of s.balls){
          if(b.flat<1){
            g.save();g.translate(b.x,b.y);g.rotate(b.tilt);g.scale(1+.15*(1-b.flat),b.flat);
            disc(g,0,0,b.r,b.color);g.restore();
          }else{
            disc(g,b.x,b.y,b.r,b.color);
            if(config!==claws)disc(g,b.x-b.r*.31,b.y-b.r*.37,b.r*.24,'rgba(255,255,255,.42)');
          }
        }
        if(s.released===null){
          outline(g,config,s.rimTint||s.c.primary);
          if(config===cones && s.impact && s.t-s.impact.time<.075){
            const angle=s.impact.angle,fade=1-(s.t-s.impact.time)/.075;
            arc(g,CX,CY,radius-1,angle-.074,angle+.074,colored('#fff6cc',clamp(fade,0,1)),2.4);
          }
        }
        for(const shape of s.shapes)drawPart(g,shape,s.c.accent);
        if(config===petals||config===cones)cog(g,CX,CY,config===petals?7.5:3.4,s.t);
        if(config===gate||config===jaws)for(const side of [-1,1])cog(g,CX+(config===gate?gateX+24:radius)*side,CY,config===gate?12:15,s.t*side*1.7);
      },
    };
  }

  const plain=['#e1e1e4','#9b9da2'];
  return {
    pressure_race:{name:'Напор',goal:'Доведи гонщиков до выхода',round:70,options:['gravity'],palette:['#c4e92c','#4318cf'],game:pressureRace(),drawBodies:false,previewTime:14},
    chord_growth:{name:'Хорды',goal:'Заполни круг хордами',round:27,options:['gravity'],palette:['#ad78ca','#dc92eb'],game:chords(),drawBodies:false,previewTime:12},
    cone_press:{name:'Ротор',goal:'Заполни камеру',round:29,options:['gravity','multiplier'],palette:plain,game:press(cones),drawBodies:false,previewTime:8.3},
    petal_press:{name:'Лепестки',goal:'Наполни ротор шариками',round:26,options:['gravity','multiplier'],background:'#080610',palette:plain,game:press(petals),drawBodies:false,previewTime:9.4},
    gate_press:{name:'Шлюз',goal:'Наполни камеру до выпуска',round:29,options:['gravity','multiplier'],palette:plain,game:press(gate),drawBodies:false,previewTime:8.5},
    jaw_press:{name:'Тиски',goal:'Заполни камеру',round:30,options:['gravity','multiplier'],palette:plain,game:press(jaws),drawBodies:false,previewTime:8.1},
    claw_press:{name:'Клешни',goal:'Запусти цепную реакцию',round:39,options:['gravity','multiplier'],palette:plain,game:press(claws),drawBodies:false,previewTime:12},
  };
}
