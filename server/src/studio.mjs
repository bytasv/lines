// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

// Editable cut-paper stage. Everything is a function of the pose number.
// No browser state, network, fonts from the host, or user-supplied code.
export const sizes = { landscape: [1920,1080], vertical: [1080,1920], square: [1080,1080] };
const paper = '#f6eedc', ink = '#161715', white = '#fffefa', pine = '#25503e';
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const repeat = (n, draw) => Array.from({length:n}, (_,i) => draw(i)).join('');
const group = (x,y,k,r,art) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${k})">${art}</g>`;
const box = (x,y,w,h,r,c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
const dot = (x,y,r,c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const path = (d,c,stroke='none',w=1) => `<path d="${d}" fill="${c}" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
const line = (d,c,w) => path(d,'none',c,w);
function emWidth(text) {
  return [...text].reduce((sum,c)=>sum+(' il.,:!I’'.includes(c)?.31:'MWmw@'.includes(c)?.93:'ABCDEFGHKNOPQRSTUVXYZ'.includes(c)?.76:.61),0);
}
function label(text,x,y,size,color=ink,width=1600,anchor='middle') {
  const px = Math.min(size,width/emWidth(text));
  return `<text x="${x}" y="${y+px*.34}" text-anchor="${anchor}" fill="${color}" font-family="Nunito Sans" font-weight="900" font-size="${px}">${esc(text)}</text>`;
}
const rise = (p) => Math.pow(1-Math.max(0,Math.min(1,p)),3);
const pop = p => p<0 ? 0 : [.75,1.08,1.03,1][Math.min(3,Math.floor(p*12+.001))];
function ticket(text,x,y,w,h,c,angle=0,k=1) {
  const teeth = Math.round(h/13)*2;
  const edge = repeat(teeth,i=>`l${i%2?8:-8} ${h/teeth} `);
  const strip = `M0 0H${w} ${edge}H0 ${repeat(teeth,i=>`l${i%2?-8:8} ${-h/teeth} `)}Z`;
  return group(x,y,k,angle, group(-w/2,-h/2,1,0,group(2,10,1,0,path(strip,'#111111'))+path(strip,c)) +
    label(text,0,-1,h*.69,ink,w-56));
}
function tile(x,y,size,kubi,brand,angle=0) {
  const logo = brand.toLowerCase() !== (kubi?'kubi':'lines')
    ? label(brand.slice(0,1),0,-1,76,pine)
    : kubi ? line('M-25 -26V26',pine,22)+line('M23 -26L-8 0L23 26','#477557',21)
    : repeat(3,i=>line(`M${-33+8*i} -34 V${13-8*i}q0 20 20 20H34`,ink,3.8))+
      repeat(5,i=>box(-5,-21+i*7,10+[2,11,0,21,15][i],1.7,1,'#c7c7c5'));
  return group(x,y,size/100,angle,box(-50,-45,100,100,21,'#00000032')+box(-50,-50,100,100,21,white)+logo);
}
function sparkle(x,y,c,size,a) {
  return group(x,y,size/10,a,path('M0 -12L2 -3L10 -7L4 0L11 5L2 3L0 12L-2 3L-10 8L-4 0L-11 -5L-2 -3Z',c));
}
function robot(scene,t,x,y,k,pose='stand',number=0,tilt=0,level=0) {
  const artist = number===3, c = artist||number===1?paper:scene.accent;
  const partner = artist && scene.partner;
  const f = Math.floor(t*12)+number*3;
  const nod = Math.sin(f*.54)*4 - level*9, blink = f%39===23;
  const gaze = pose==='type'?10:artist?-6:4;
  const eye = side => group(side*48,0,1,0,
    (artist||number===2?line('M-38 0a38 38 0 1 1 76 0a38 38 0 1 1 -76 0',scene.accent,5):'')+
    (blink?box(-21,-3,42,6,3,paper):pose==='yay'?line('M-20 6Q0 -24 20 6',paper,8):
    dot(0,0,27,paper)+dot(artist?-7:4,gaze,14,ink)+dot(artist?-10:0,gaze-5,4,white)));
  const head = group(0,-95+nod,1,Math.sin(.36*f)*3+tilt,
    line('M47 -76L76 -136',paper,7)+dot(76,-136,16,scene.accent)+dot(71,-141,5,white)+
    box(-152,-31,304,67,16,c)+box(-134,-84,268,185,35,'#00000033')+box(-134,-89,268,183,35,c)+
    box(-112,-61,224,124,27,'#0e100f')+box(-110,-60,220,118,27,ink)+
    repeat(3,i=>box(i*16-20,72,8,6,3,ink))+eye(-1)+eye(1)+
    (pose==='talk'?repeat(7,i=>{
      const height=4+level*(i===3?26:9+12*Math.sin(f*1.6+i)**2);
      return box(-30+i*9,37-height/2,7,height,3,scene.accent);
    }):'')+
    (pose==='listen'?repeat(3,i=>group(157+12*i,-12,1,0,line('M0 0q12 11 0 22',paper,4))):'')+
    (artist||number===2?line('M-9 0H9',scene.accent,5):'')+
    (artist?group(-12,-86,1,-9,line('M-7 -29q12 -23 31 -21',pine,9)+path('M-113 0Q-111 -42 10 -41Q97 -38 110 0Q105 18 -100 16Z','#487957')+box(-90,4,178,19,9,pine)+line('M-64 -16l25 -7',scene.accent,5)):''));
  const arms = side=>{
    const raised = pose==='yay'||(side===-1&&pose==='wave')||(side===1&&pose==='listen');
    const reaching = pose==='hold'||pose==='talk';
    const hx = side*(raised?190+20*Math.sin(f*.92):pose==='type'?88:reaching?196:124);
    const hy = raised?-158+18*Math.cos(f*.78):pose==='type'?142+14*Math.sign(Math.cos(f*2+side)):reaching?20+nod-15*level:102+nod;
    const ex=side*(raised?169:166),ey=raised?-39:39;
    return line(`M0 43L${ex} ${ey}L${hx} ${hy}`,c,34)+dot(ex,ey,12,ink)+dot(ex,ey,5,c)+
      group(hx,hy,1,side*12,(artist&&side===1?box(-9,-85,18,159,3,pine)+path('M-9 -85L0 -107L9 -85Z',paper)+box(-9,57,18,13,1,scene.accent):'')+
      (raised?repeat(3,i=>box(-22+i*16,-53+i%2*6,13,45,7,paper)):'')+dot(0,3,26,'#00000038')+dot(0,0,26,paper)+dot(-side*20,-11,11,paper));
  };
  return group(x,y,k,0,repeat(2,i=>group(i?51:-51,175,1,0,box(-17,-44,34,53,4,'#888a7c')+box(-43,-14,86,33,14,c)+box(-40,10,80,6,3,pine)))+
    arms(-1)+arms(1)+box(-90,-41,180,193,35,c)+
    (artist?path('M-75 145L-53 40L-78 0H-52L-36 33H36L51 0H78L53 40L75 145Z',pine):'')+
    (number===1?line('M-25 43V95q0 12 12 12H30',ink,8):tile(0,81,91,!!partner,partner||scene.brand)) + head);
}
function pointer(x,y,k=1) {
  return group(x,y,k,-12,path('M0 0V70L18 53L30 81L44 74L31 48H57Z',ink,paper,4));
}
function emblem(scene,t,x,y,k) {
  let art = '';
  if (scene.motif==='weather') {
    art = group(37,-16,1,t*18,repeat(12,i=>group(0,0,1,i*30,line('M0 -62V-78',paper,7)))+dot(0,0,51,paper))+
      group(-10+Math.sin(t*3)*9,16,1,0,dot(-56,0,34,white)+dot(-11,-17,50,white)+dot(38,1,33,white)+box(-60,0,96,34,1,white)+
      dot(-32,-9,4,ink)+dot(-4,-9,4,ink)+line('M-26 4Q-18 12 -10 4',ink,3));
  } else if (scene.motif==='record') {
    art = group(0,0,1,t*100,dot(0,0,84,ink)+repeat(7,i=>line(`M${-41-6*i} 0a${41+6*i} ${41+6*i} 0 1 1 0 .1`,'#353733',2))+dot(0,0,38,paper)+dot(0,0,5,pine)+dot(0,-21,6,pine));
  } else if (scene.motif==='flower') {
    art = group(0,0,1,Math.sin(t*3)*13,repeat(9,i=>group(0,0,1,i*40,box(-19,-91,38,77,18,paper)))+dot(0,0,38,pine)+dot(-11,-6,5,paper)+dot(11,-6,5,paper)+line('M-11 7Q0 22 11 7',paper,3));
  } else art = group(0,0,1,Math.sin(t*2)*6,label(scene.symbol,0,0,120,pine,180));
  return group(x,y,k,0,art);
}
function panel(s,t,design,join) {
  const accent = s.accent;
  const px = Math.min(1,t/1.35);
  const paperHalf = box(-195,-158,390,316,22,paper);
  const editor = design ? line('M-112 -113H112V111H-112Z',pine,3)+
    repeat(4,i=>box(i%2?104:-120,i<2?-121:103,16,16,1,pine)+box(i%2?107:-117,i<2?-118:106,10,10,1,white))+
    pointer(112+90*rise(px),111+55*rise(px)) : '';
  return group(-195-join,0,1,join*.02,paperHalf+box(-178,-141,356,282,16,accent)+
    emblem(s,t,0,0,design?.72+.54*px:1.25)+editor)+
    group(195+join,0,1,-join*.02,paperHalf+
    (design ? label(s.designLabel,0,-102,39,ink,336)+repeat(3,i=>{
      const selected=i===0&&t>.35;
      return group(0,-39+i*69,1,0,box(-163,-31,326,62,12,selected?accent:'#e5dfcd')+
        [emblem(s,t,-113,1,.29),sparkle(-113,0,pine,20,0),dot(-113,0,16,pine)][i]+label(s.layers[i],34,0,28,ink,220));
    }) : label(s.appName,0,-89,41,pine,330)+label(s.result,0,-7,68,ink,328)+
      repeat(8,i=>box(-143+i*37,106-(25+13*Math.sin(i*.94+t*2)),25,25+13*Math.sin(i*.94+t*2),6,i===Math.floor(t*5)%8?pine:accent))))+
    (!design && join<4?repeat(5,i=>box(-17,-112+56*i,34,9,4,ink)):'');
}
export function frame(s,format,index,preview=false) {
  if (s.shots) return timelineFrame(s,format,index,preview);
  const [w,h]=sizes[format], tall=h>w, wide=w>h;
  const clock=index/12*18/s.seconds, t=index/12;
  const accent=s.accent, mid=w/2, center=h/2;
  const cuts=[0,2.25,4.75,7.75,10.75,13.25,15.5];
  const n=cuts.findLastIndex(time=>time<=clock), a=clock-cuts[n];
  const sway=Math.sin(index*.65);
  const titleY=tall?350:144;
  const title=(text,wanted=w*.87)=>ticket(text,mid,titleY,Math.min(wanted,90+text.length*(wide?53:43)),wide?138:121,n%2?paper:accent,-1+.3*sway,pop(a));
  let art='';
  if (n===0) {
    art=robot(s,t,wide?472:mid,wide?554:tall?684:360,wide?1.69:tall?1.88:1.22,'wave',0,-6)+
      ticket(s.intro,wide?1110:mid-80,wide?413:tall?1215:723,wide?684:576,wide?209:155,paper,-4,pop(a))+
      ticket(s.brand+',',wide?1283:mid+44,wide?663:tall?1411:873,wide?790:713,wide?277:181,accent,2,pop(a-.23));
  } else if (n===1) {
    const bx=wide?1180:mid,by=wide?403:tall?490:156;
    art=robot(s,t,wide?403:mid,wide?570:tall?1340:785,wide?1.49:tall?1.73:.98,'stand',0,4)+
      group(bx,by,pop(a)*(wide?1:.87),-2,box(-533,-102,1066,204,49,paper)+path('M-497 82l-18 76 90 -76Z',paper)+label(s.question,0,0,82,ink,961))+
      group(bx+30,by+(tall?286:268),pop(a-.93),2,box(-445,-98,890,195,43,accent)+path('M344 70l59 60 -10 -60Z',accent)+
        emblem(s,t,-326,0,.76)+label(s.answer,71,0,78,ink,634)+pointer(322,51+rise((a-.8)*3)*76,.86));
  } else if(n===2 || n===4) {
    const build=n===2;
    const boardX=wide?(build?646:960):mid;
    const boardY=wide?588:tall?810:420;
    const arrive=build?0:340*rise(a*1.52);
    art=title(build?s.design:s.reveal)+
      group(boardX,boardY,(wide?1.45:1.19)*pop(a),build?-1.5:0,panel(s,a,build,arrive));
    if (build) art+=robot(s,t,wide?1543:mid,wide?613:tall?1394:812,wide?1.35:tall?1.19:.76,'stand',3,-4);
    else art+=repeat(2,i=>robot(s,t,mid+(i?1:-1)*(wide?780:249),wide?655:tall?1361:800,wide?.87:tall?1.03:.78,'yay',i?3:0,i?6:-6));
  } else if(n===3) {
    art=title(s.parallel,w*.93)+repeat(3,i=>{
      const x=tall?318:mid+(i-1)*(wide?594:338);
      const y=tall?687+i*372:wide?557:553;
      const scale=wide?1.15:tall?.79:.69;
      const phase=t*12+i*4;
      return group(x,y,scale*pop(a-i*.09),0,robot(s,t,0,0,1,'type',i)+
        box(-184,122,368,84,14,'#5b6358')+box(-162,131,324,20,6,ink)+
        repeat(11,j=>box(-158+29*j,164+(j===Math.floor(phase*3)%11?8:0),24,21,4,(j+index+i)%7===0?accent:paper))+
        group(tall?561:0,tall?-39:284,tall?1.34:1,0,ticket(s.sessions[i],0,0,392,86,i===1?accent:paper,i-1)+
          group(-102,86,1,phase*26,line('M0 -14a14 14 0 1 1 -14 14',accent,4))+label(s.running,24,84,36,accent,200)));
    });
  } else if(n===5) {
    const pressed=a>=.92;
    art=title(s.decision)+group(mid,center+(tall?110:52),wide?1.26:.95,0,
      robot(s,t,-303,29,.97,pressed?'yay':'stand',0,-5)+robot(s,t,303,29,.97,pressed?'yay':'stand',3,5)+
      group(0,95+(pressed?9:0),1,0,box(-161,-61,322,135,53,pine)+box(-161,-70,322,132,53,pressed?accent:paper)+
      label(pressed?s.done:s.button,0,-5,57,ink,277))+pointer(68+278*rise(a/.9),20+241*rise(a/.9),pressed?.82:1));
    if(pressed) art+=repeat(32,i=>{
      const u=a-.92, x=mid+Math.sin(i*42)*u*910, y=center+90-u*(420+i%9*96)+505*u*u;
      return group(x,y,1,u*361+i*31,box(-7,-15,14,30,3,i%2?accent:paper));
    });
  } else {
    const y=wide?266:tall?625:264;
    art=s.partner ? repeat(2,i=>group(mid+(i?1:-1)*171,y,pop(a-i*.13),0,
      tile(0,0,203,i,i?s.partner:s.brand,i?3:-3)+label(i?s.partner:s.brand,0,166,53,paper,295)))+
      label('×',mid,y,99,accent)
      : group(mid,y,pop(a),0,tile(0,0,224,false,s.brand,-3)+label(s.brand,0,166,53,paper,w*.8));
    art+=ticket(s.outro,mid,center+73,465,120,accent,-2,pop(a-.26))+
      ticket(s.url,mid,center+(wide?273:244),wide?1100:948,wide?211:183,paper,1,pop(a-.43));
    if(wide||tall) art+=repeat(2,i=>robot(s,t,i?w-66:66,(tall?1609:540)+32*sway,tall?.88:1.06,'yay',i?3:0,i?-13:13));
  }
  const scale=preview?1/3:1;
  const decor=repeat(6,i=>sparkle(i%2?w-57:57,(.18+Math.floor(i/2)*.295)*h+9*sway,
    i%2?accent:paper,8+4*Math.sin(index*.31+i),index*5+i*30));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w*scale}" height="${h*scale}" viewBox="0 0 ${w} ${h}">${box(0,0,w,h,0,s.background)}${decor}${art}${label(s.footer,mid,h-39,29,paper,w-84)}</svg>`;
}

// Notes, wood taps, an answering high voice, keyboards and the approval snap.
export function score(s) {
  if (s.shots) return timelineScore(s);
  const rate=48000, out=new Float32Array(rate*s.seconds*2);
  let seed=812;
  const noise=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1);
  function note(at,midi,amp,len,pan=0,hit=0) {
    const start=Math.round(at*s.seconds/18*rate);
    const omega=2*Math.PI*440*2**((midi+s.transpose-69)/12);
    for(let i=0;i<rate*len&&i+start<out.length/2;i++) {
      const t=i/rate, a=omega*t, env=Math.exp(-5*t/len)*Math.min(t*900,1)*Math.min(1,(len-t)*90);
      const v=amp*env*(Math.sin(a+.55*Math.sin(a*2.002)*Math.exp(-32*t))+.24*Math.sin(a*3.01)+hit*noise()*Math.exp(-55*t));
      out[(start+i)*2]+=v*(1-pan);
      out[(start+i)*2+1]+=v*(1+pan);
    }
  }
  const motif=s.rhythm==='bounce'?[0,7,12,9,4,7]:s.rhythm==='drift'?[0,4,11,7,12,16]:[0,12,7,4,9,7];
  [48,53,50,55,48,53,55,48,48].forEach((root,b)=>{
    note(b*2,root-12,.16,1.34);
    motif.forEach((v,j)=>{
      const start=b*2+[0,.34,.75,1,1.33,1.75][j];
      if (b===8&&j>2 || (s.rhythm==='drift'&&j%2))return;
      note(start,root+v+(b%2?24:12),.085,j%2?.44:.78,(b%2?.29:-.27));
      if(j%2===0&&b>1&&b<8)note(start,40,.072,.16,0,2);
    });
  });
  [0,.25,2.25,3.25,4.75,5.08,7.75,7.92,8.08,10.75,11.3,13.25,14.17,15.5,15.66,15.92].forEach((at,i)=>{
    note(at,54+5*(i%3),.135,.19,i%2?.34:-.34,1.7);
  });
  for(let i=0;i<30;i++)note(7.85+i*.091,63+i%4*3,.056,.075,(i%3-1)*.52,2.4);
  [60,64,67,74].forEach((m,i)=>note(14.17+i*.085,m,.114,1.01,i*.16-.24));
  [60,67,76].forEach((m,i)=>note(16.55+i*.1,m,.118,1.1,i*.18-.18));
  for (let i=0;i<out.length;i++)out[i]=Math.tanh(out[i]*1.18)*Math.min(1,(out.length-i)/24000);
  return out;
}

// Directed timelines. Shot clocks are local to the cut. Compound elements share
// one clock with the synthesizer so seeking, preview and full-size export agree.
const clamp = (n) => Math.max(0, Math.min(1, n));
const mix = (a, b, p) => a + (b - a) * p;
const smooth = (p) => p * p * (3 - 2 * p);
const tau = 2 * Math.PI;
const robotNotes = [182, 253, 197, 149, 225, 294, 167];
const cueNotes = cue => cue.notes ?? (cue.kind === 'robot' && !cue.hz ? robotNotes : [cue.hz ?? 440]);
function articulation(phase) {
  return Math.min(1, phase * 12) * clamp((0.93 - phase) * 7) * (1 - 0.19 * phase);
}
function pickup(cues, t) {
  let level = 0;
  for (const cue of cues) {
    const dt = t - cue.at;
    if (dt < 0 || dt >= cue.duration || cue.gain === 0) continue;
    const phase = dt / cue.duration * cueNotes(cue).length;
    const a = articulation(phase % 1);
    level = Math.max(level, a * (.63 + .37 * Math.cos(phase * 9.3)) * Math.min(1, (cue.gain ?? .35) * 4));
  }
  return level;
}

function position(item, t) {
  let last = [item.start ?? 0, item.x, item.y, item.size, item.angle ?? 0];
  for (const key of item.move ?? []) {
    const next = [key[0], key[1], key[2], key[3], key[4] ?? last[4]];
    if (t < next[0]) {
      const p = clamp((t - last[0]) / (next[0] - last[0]));
      const f = item.ease === 'linear' ? p : item.ease === 'hold' ? 0 : smooth(p);
      return last.map((v, i) => mix(v, next[i], f));
    }
    last = next;
  }
  return last;
}

function microphone(accent, level) {
  return repeat(3, i => {
    const r = 63 + i * 12 + level * 8;
    return group(0, -8, 1, 0,
      line(`M${r} -22 q14 22 0 44 M${-r} -22 q-14 22 0 44`, level > i * .29 + .09 ? accent : '#41474c', 5));
  }) +
    box(-40, -62, 80, 107, 40, '#00000066') +
    box(-40, -67, 80, 107, 40, paper) + box(-32, -59, 64, 91, 32, ink) +
    repeat(5, i => {
      const width = (i === 0 || i === 4 ? 20 : 32) + 10 * level;
      return box(-width / 2, -46 + i * 14, width, 6, 3, level > .1 ? accent : paper);
    }) +
    line('M-51 -6v10a51 51 0 0 0 102 0V-6M0 55V74M-30 75H30', paper, 8) +
    dot(0, 18, 5 + level * 2, accent);
}

function prop(kind, accent, t) {
  if (kind === 'mug') return line('M29 -22h9q28 0 13 24q-6 10-19 10', paper, 9) +
    path('M-42 -34H38L32 29Q30 42 17 42H-21Q-33 42 -35 29Z', paper) +
    line('M-35 -22H31', ink, 5) + sparkle(-3, 5, pine, 14, 14) +
    repeat(2, i => group(-14 + i*22, -45 + 3*Math.sin(t*7+i), 1, 0, line('M0 0q-8-7 0-13t0-13', paper, 3)));
  if (kind === 'book') return box(-37,-47,78,100,6,ink) + box(-37,-52,78,100,6,paper) +
    box(-37,-52,78,94,6,accent) + box(-29,-52,5,94,0,pine) + box(-10,-31,39,19,3,paper) +
    line('M-2 -22H21', ink, 3) + repeat(6,i=>box(-43,-40+i*14,13,6,3,ink));
  return line('M36 28Q69 33 55 -4', accent, 10) +
    path('M-39 -5L-43 -45L-16 -27Q0 -32 16 -27L41 -45L39 0Q39 42 3 42Q-43 42 -39 -5Z', accent) +
    repeat(2,i=>group(i?16:-16,0,1,0,dot(0,0,10,white)+dot(2,-1,6,ink))) +
    dot(0,10,4,ink) + line('M-9 16Q-3 21 0 13Q3 21 9 16',ink,2.7);
}

// The paper stage shares the frame clock and coordinates with the original
// timeline. Keep the older paths intact for previously approved scenes.
function mount(x, y, w, h, r, color, depth = 6) {
  return box(x + 2, y + depth * 1.6, w, h, r, '#00000028') +
    box(x + 1, y + depth, w, h, r, '#00000045') +
    box(x, y + 2, w, h, r, '#00000060') +
    box(x, y - 1.5, w, h, r, '#fffefa99') + box(x, y, w, h, r, color);
}

function paperTile(d, brand) {
  if (brand.toLowerCase() !== 'lines') return tile(0, 0, d, false, brand);
  // Same three radii and type marks as the white tile on the original desk.
  return group(0, 0, d / 160, 0, mount(-80, -80, 160, 160, 31.2, white, 5) +
    group(-61, -64, 1, 0, [[8,35.5,120],[22,21.5,106],[35.5,8,92.5]].map(([x,r,y]) =>
      line(`M${x} 6.5V${y-r}a${r} ${r} 0 0 0 ${r} ${r}H117`, ink, 5.5)).join('') +
      [24, 15, 59, 15].map((w, j) => {
        const y = 32.5 + j * 12.5;
        return (j === 0 || j === 3 ? dot(50.5, y, 2.5, '#d1d1d1') : '') +
          box(58, y - 2.25, w, 4.5, 2.25, '#d1d1d1') +
          (j % 2 ? box(78, y - 2.25, 17 + j, 4.5, 2.25, '#d1d1d1') : '');
      }).join('')));
}

function paperTicket(text, width, height, color) {
  const x = width / 2, y = height / 2;
  const edge = (sign) => repeat(16, i => {
    const tooth = (i % 2 ? -.011 : .033) + .009 * Math.sin(17 * i);
    return `L${sign * (x - tooth * height)} ${sign * (height * (i+1) / 16 - y)}`;
  });
  const d = `M${-x} ${-y+3}L${x} ${-y}${edge(1)}L${-x} ${y}${edge(-1)}Z`;
  const px = Math.min(height * .72, Math.max(1, width - height * .42) / emWidth(text));
  return group(3, 14, 1, 0, path(d, '#00000037')) + group(1, 8, 1, 0, path(d, '#00000043')) +
    path(d, color, '#ffffff36', 1.7) +
    `<text x="0" y="${px*.34}" text-anchor="middle" fill="${ink}" font-family="Nunito Sans" font-weight="900" letter-spacing="${-px*.044}" font-size="${px}">${esc(text)}</text>`;
}

// Time and hand targets use the shot clock. Expressions switch on the
// selected frame while gaze, tilt and reach interpolate independently.
function performance(keys, t, fallback) {
  if (!keys) return fallback;
  const n = Math.max(0, keys.findLastIndex(key => key[0] <= t + 1e-6));
  const a = keys[n], b = keys[n+1];
  if (!b) return a.slice(1);
  const p = smooth(clamp((t - a[0]) / (b[0] - a[0])));
  return a.slice(1).map((value, i) => typeof value === 'number' ? mix(value, b[i+1], p) : value);
}

// Handles rotate with their blades on a common brass pin. The blades
// meet at the onset of a snip, then spring open over the next three poses.
function scissors(t, cues, accent) {
  const closed = cues.reduce((amount, cue) => {
    if (cue.kind !== 'snip') return amount;
    const dt = t - cue.at;
    return Math.max(amount, smooth(clamp(1 - Math.abs(dt) / (dt < 0 ? .16 : .30))));
  }, 0);
  const spread = 18 * (1 - closed);
  return [-1, 1].map(side => group(57, 0, 1, side * spread,
    path(`M-68 ${-side*25}L-13 ${-side*9}L171 0Q174 ${side*16} 136 ${side*18}L-6 ${side*10}Z`, side < 0 ? '#aaa99a' : paper) +
    line(`M9 ${side*6}L140 ${side*3}`, '#ffffffa0', 2) +
    line(`M-12 0L-52 ${-side*22}`, pine, 18) +
    line(`M-50 ${-side*24}a24 21 0 1 1 -48 0a24 21 0 1 1 48 0`, pine, 18) +
    line(`M-50 ${-side*24-2}a24 21 0 1 1 -48 0a24 21 0 1 1 48 0`, accent, 10)
  )).join('') + dot(57, 0, 12, ink) + dot(57, -1, 8, '#d5ba7e') + line('M54 2l6 -6', pine, 2);
}

function puppet(film, item, t, level, cues) {
  const { character: id = 0, pose = 'stand' } = item;
  const artist = id === 3, glasses = id >= 2;
  const color = item.color ?? (id === 1 || artist ? paper : film.accent);
  const tick = Math.floor(t * 12 + .001) + id * 7;
  const bob = Math.sin(tick * .62) * 2.7;
  const [dx, dy, tilt, mood] = performance(item.act, t, [
    pose === 'type' ? .5 * Math.sin(tick) : artist ? -.65 : 0,
    pose === 'type' ? .85 : 0,
    pose === 'listen' ? -9 : pose === 'talk' ? level * 8 : 0,
    pose === 'yay' ? 'smile' : tick % 39 === 23 ? 'blink' : 'open',
  ]);
  const nod = bob - level * 10 + (mood === 'tired' ? 13 : mood === 'wide' ? -6 : 0);
  const shell = [37, 66, 29, 61][id];
  const flex = tilt * .55 + 9 * Math.sin(tick * .67) + (mood === 'tired' ? 28 : 0);
  let antenna = id === 1 ? mount(-34,-119,68,46,19,paper) + box(-19,-131,38,21,10,film.accent) : '';
  if (id === 0 || id === 2) {
    for (const side of id === 0 ? [1] : [-1,1]) {
      const x = side * (78 + flex), y = -140 + Math.abs(flex) * .52;
      antenna += line(`M${side*51} -74Q${side*66} -114 ${x} ${y}`, paper, 8) +
        dot(x,y+3,17,'#00000055') + dot(x,y,17,color) + dot(x-5,y-6,5,white);
    }
  }
  function eye(side) {
    const shut = mood === 'blink' || (mood === 'wink' && side === 1);
    const r = mood === 'wide' ? 34 : 29;
    const px = dx * 12, py = dy * 11;
    const iris = mood === 'wide' ? 11 : 15;
    let art = shut ? line('M-25 0H25',paper,7) :
      mood === 'smile' ? line('M-21 6Q0 -29 21 6',paper,9) :
      dot(0,0,r,paper) + dot(px,py,iris,ink) + dot(px-4,py-5,4,white);
    if (mood === 'tired') art += box(-33,-32,66,34,0,ink) + line('M-28 1H28',paper,4);
    if (glasses) art += `<rect x="-41" y="-41" width="82" height="82" rx="${artist ? 41 : 28}" fill="none" stroke="${film.accent}" stroke-width="5"/>`;
    return group(side * 49,-5,1,0,art);
  }
  const cap = artist ? group(-11,-89,1,-8,
    line('M-8 -29q-8 -19 24 -21',pine,9) +
    path('M-115 0C-128 -31 -52 -57 0 -49Q78 -44 112 4L97 19H-102Z','#487957') +
    box(-96,3,194,20,9,pine) + line('M-56 -22l23 -7',film.accent,5)) : '';
  const head = group(0, -93 + nod, 1, tilt + 1.2 * Math.sin(tick*.49),
    antenna + mount(-152,-31,304,68,17,color) +
    mount(-134,-90,268,183,shell,color,8) + mount(-112,-64,224,121,shell*.74,ink,3) +
    eye(-1) + eye(1) + (glasses ? line('M-8 -5H8',film.accent,5) : '') +
    repeat(3,i => {
      const h = pose === 'talk' ? 6 + 17 * level * (.67 + .33 * Math.sin(tick*1.6+i)) : 6;
      return box(i*17-22,72-h/2,10,h,4,ink);
    }) + cap);
  let behind = '', hands = '';
  for (const side of [-1,1]) {
    const raised = pose === 'yay' || (pose === 'wave' && side < 0) || (pose === 'listen' && side > 0);
    const reach = pose === 'hold' || pose === 'talk';
    let x = side * (raised ? 182 + 20 * Math.sin(tick*.94) : pose === 'type' ? 95 : reach ? 197 : 128);
    let y = raised ? -151 + 10*Math.cos(tick) : pose === 'type' ? 134 + side * 16 * Math.sign(Math.sin(tick*2)) : reach ? 24 + nod : 99 + bob;
    let angle = 0;
    if (side > 0 && item.hand) {
      const target = performance(item.hand, t);
      x = target[0] * 3.4; y = target[1] * 3.4; angle = target[2];
    }
    // The short forearm folds against the longer upper arm to keep the
    // elbow outside the torso when the puppet holds a cup at its side.
    const sx = side * 70, sy = 43;
    const vx = x - sx, vy = y - sy;
    const dist = Math.max(1, Math.hypot(vx,vy));
    const directed = side > 0 && item.hand;
    const upper = directed ? 115 : 121, lower = directed ? 85 : 121;
    const along = Math.min(upper,(dist**2 + upper**2 - lower**2) / (2*dist));
    const bend = (directed || reach || raised ? 1 : -1) * Math.sqrt(Math.max(0,upper**2 - along**2));
    const ex = sx + (vx * along - side * vy * bend)/dist;
    const ey = sy + (vy * along + side * vx * bend)/dist;
    const arm = `M${sx} ${sy}L${ex} ${ey}L${x} ${y}`;
    behind += group(1,6,1,0,line(arm,'#00000055',36)) + line(arm,color,35) + dot(ex,ey,12,ink) + dot(ex,ey,5,color);
    behind += group(side*52,176,1,0,box(-17,-44,34,53,4,'#888a7c') +
      mount(-43,-14,86,33,12,color) + box(-40,10,80,6,3,pine));
    const tool = side < 0 || !item.prop ? '' : item.prop === 'scissors' ? group(0,0,.86,0,scissors(t, cues, film.accent))
      : group(39,-24,1.15,0,prop(item.prop,film.accent,t));
    hands += group(x,y,1,angle,tool + dot(1,5,27,'#00000045') + dot(0,0,26,paper) +
      (raised && !tool ? repeat(3,i => line(`M${(i-1)*12} -10L${(i-1)*19} ${-42+4*Math.abs(i-1)}`,paper,13)) : '') +
      dot(-side*20,-8,12,'#00000025') + dot(-side*20,-12,12,paper));
  }
  const badge = artist && film.partner ? tile(0,81,98,true,film.partner) :
    id === 1 ? line('M-25 43V95q0 12 12 12H30',ink,8) : group(0,81,1,0,paperTile(98,film.brand));
  return behind + mount(-90,-41,180,193,35,color) +
    (artist ? path('M-75 145L-53 40L-78 0H-52L-36 33H36L51 0H78L53 40L75 145Z',pine) : '') +
    badge + head + hands;
}

function drawLayer(film, item, t, length, w, h, levels, cues) {
  const age = t - (item.start ?? 0);
  if (age < 0 || t >= (item.end ?? length)) return '';
  const [, xp, yp, size, angle] = position(item, t);
  const x = w * xp / 100, y = h * yp / 100;
  const unit = Math.min(w, h) / 100;
  const d = unit * size, width = w * size / 100;
  const { kind, text, pose = 'stand', character = 0 } = item;
  const color = item.color ?? film.accent;
  const height = unit * (item.height ?? 12);
  const p = clamp(age / ((item.end ?? length) - (item.start ?? 0)));
  const level = levels(t);
  const textured = film.finish === 'paper';
  let art = '';
  switch (kind) {
    case 'robot':
      if (textured || item.act || item.hand || item.prop) {
        art = group(0,0,d/340,0,puppet(film, item, t, ['talk','listen'].includes(pose) ? level : 0, cues));
        break;
      }
      art = robot(item.color ? {...film, accent: color} : film, t, 0, 0, d / 340, pose, character,
        pose === 'listen' ? -9 : pose === 'talk' ? level * 7 : 0,
        pose === 'talk' || pose === 'listen' ? level : 0);
      break;
    case 'logo':
    case 'partner':
      art = textured && kind === 'logo' ? paperTile(d, film.brand)
        : tile(0, 0, d, kind === 'partner', kind === 'partner' ? film.partner : film.brand);
      break;
    case 'mic':
      art = group(0, 0, d / 168 * (1 + level * .06), 0, microphone(color, levels(t - .18)));
      break;
    case 'wave': {
      const n = Math.min(60, Math.max(9, Math.round(width / 15)));
      const step = width / n;
      art = repeat(n, i => {
        const a = levels(t - .2 * i / (n - 1));
        const b = Math.max(step * .46, height * a * (.65 + .35 * Math.sin(i * 2.7 + t * 9)));
        return box(-width / 2 + i * step, -b / 2, step * .52, b, step * .26, a > .08 ? color : '#777d80');
      });
      break;
    }
    case 'ticket':
      art = textured ? paperTicket(text, Math.max(width,70), height, color)
        : ticket(text, 0, 0, Math.max(width, 70), height, color);
      break;
    case 'text':
      art = label(text, 0, 0, height, item.color ?? paper, width);
      break;
    case 'bubble':
    case 'button': {
      const r = Math.min(height * .34, width * .25);
      art = box(-width/2, -height/2 + 9, width, height, r, '#00000050') +
        box(-width/2, -height/2, width, height, r, color) +
        (kind === 'bubble' ? path(`M${-width*.36} ${height*.45}l-16 ${height*.32}l${width*.14} ${-height*.32}Z`, color) : '') +
        label(text, 0, 0, height * .58, ink, width * .88);
      break;
    }
    case 'composer': {
      const bar = unit * (item.height ?? 15);
      const n = Math.floor(clamp(p * 1.27) * [...text].length);
      const typed = [...text].slice(0, n).join('');
      const radius = Math.min(bar * .33, width * .09);
      const limit = width - radius * 3.8;
      // Use the entire line for fitting so the type size stays fixed as words arrive.
      const fontSize = Math.min(bar * .41, limit / emWidth(text + '|'));
      art = box(-width/2,-bar/2+10,width,bar,bar*.24,'#00000066') +
        box(-width/2,-bar/2,width,bar,bar*.24,paper) +
        label(typed + (p < .79 ? '|' : ''),-width/2+radius*.85,0,fontSize,ink,limit,'start') +
        group(width/2-radius*1.52,0,radius/40,0,dot(0,0,40,p>.78?pine:ink)+line('M0 19V-17M-16 -2L0 -18L16 -2',paper,7));
      break;
    }
    case 'session': {
      const bh = unit * (item.height ?? 11);
      const radius = Math.min(width*.12,bh*.26);
      art = box(-width/2,-bh/2+8,width,bh,bh*.16,'#00000066') +
        box(-width/2,-bh/2,width,bh,bh*.16,color) +
        group(-width*.39,0,radius/26,t*280,line('M0 -21A21 21 0 1 1 -21 0',pine,7)) +
        label(text,width*.07,0,bh*.45,ink,width*.68) +
        box(-width*.42,bh*.36,width*.84*(.16+p*.81),bh*.042,2,pine);
      break;
    }
    case 'cursor': art = pointer(0, 0, d / 65); break;
    case 'spark': art = sparkle(0, 0, color, d * .45, t * 60); break;
    case 'rect': art = textured && height >= 40 ? mount(-width/2,-height/2,width,height,Math.min(26,height*.14),color)
      : box(-width/2, -height/2, width, height, 12, color); break;
    case 'scissors': art = group(-d*.30,0,d/277,0,scissors(t, cues, color)); break;
    case 'circle': art = dot(0, 0, d / 2, color); break;
    case 'polygon':
      art = path('M' + item.points.map(([u, v]) => [(u/100-.5)*width, (v/100-.5)*height].join(' ')).join('L') + 'Z', color);
      break;
    case 'mug':
    case 'cat':
    case 'book': art = group(0,0,d/100,0,prop(kind,color,t)); break;
  }
  const inMotion = rise(age / .35);
  const opacity = item.enter === 'fade' ? 1 - inMotion : 1;
  return group(x - (item.enter === 'slide' ? w * .55 * inMotion : 0),
    y + (item.enter === 'rise' ? h * .35 * inMotion : 0),
    item.enter === 'pop' ? pop(age) : 1, angle, `<g opacity="${opacity}">${art}</g>`);
}

// A tile of short paper fibres. Keep it still between exposures so the
// background doesn't shimmer. Reuse one path per shade at every resolution.
let fibres;
function paperGrain() {
  if (!fibres) {
    let seed = 420;
    const random = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296;
    const strokes = color => line(repeat(1152, () => {
      const x = Math.floor(random()*96), y = Math.floor(random()*96);
      return `M${x} ${y}l${random()<.5?1:-1} ${random()<.6?0:1}`;
    }),color,1.3);
    fibres = '<defs><pattern id="grain" width="96" height="96" patternUnits="userSpaceOnUse">' +
      strokes('#ffffff0e') + strokes('#00000011') + '</pattern></defs>';
  }
  return fibres;
}

function timelineFrame(film, format, index, preview) {
  const [w, h] = sizes[format];
  const clock = index / 12;
  const i = film.shots.findLastIndex((s) => s.at <= clock);
  function stage(n, t) {
    const shot = film.shots[n];
    const length = (film.shots[n + 1]?.at ?? film.seconds) - shot.at;
    const cues = [...(shot.sounds ?? []), ...(film.track ?? []).map((s) => ({...s, at: s.at - shot.at}))];
    const voices = cues.filter((s) => s.kind === 'robot' && s.gain !== 0 && s.at < length && s.at + s.duration > 0);
    const levels = (at) => pickup(voices.length ? voices : cues, at);
    return box(0, 0, w, h, 0, shot.background ?? film.background) +
      shot.layers.map((item) => drawLayer(film, item, t, length, w, h, levels, cues)).join('');
  }
  const shot = film.shots[i];
  const local = clock - shot.at;
  const amount = rise(local / .32);
  let art = stage(i, local);
  if (amount > 0 && shot.transition === 'zoom') {
    art = group(w/2,h/2,1 + .38 * amount,0,group(-w/2,-h/2,1,0,art));
  } else if (amount > 0 && (shot.transition === 'push' || shot.transition === 'fade')) {
    const last = i ? stage(i-1, shot.at - film.shots[i-1].at - .001) : box(0,0,w,h,0,ink);
    art = shot.transition === 'push'
      ? group((amount - 1) * w,0,1,0,last) + group(amount * w,0,1,0,art)
      : last + `<g opacity="${1 - amount}">${art}</g>`;
  }
  if (film.footer) art += label(film.footer,w/2,h-37,27,paper,w-86);
  if (film.finish === 'paper') art += paperGrain() + box(0,0,w,h,0,'url(#grain)');
  const scale = preview ? 1/3 : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}">${art}</svg>`;
}

// Short synthetic syllables. A pulsed carrier excites three moving vowel
// resonances. The same syllable envelope drives the robot, microphone and trace.
const vowels = [[290, 2230, 3010], [580, 1120, 2330], [740, 1520, 2610], [368, 844, 2120]];
function voice(phase, t, u, n) {
  const vowel = vowels[n % vowels.length];
  const next = vowels[(n + 1) % vowels.length];
  const glide = smooth(clamp((u - .55) * 2.8));
  let sample = .19 * Math.sin(phase) + .09 * Math.sin(phase*2);
  for (let j = 0; j < vowel.length; j++) {
    const hz = mix(vowel[j], next[j], glide);
    sample += (.58 - .14*j) * Math.sin(tau*hz*t) * Math.exp(-t*(300+j*80));
  }
  return articulation(u) * sample;
}

function timelineScore(film) {
  const rate = 48000;
  const out = new Float32Array(film.seconds * rate * 2);
  let seed = 7523;
  const noise = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 2147483648 - 1;
  function play(cue, offset) {
    const { kind, pan = 0 } = cue;
    const gain = cue.gain ?? (kind === 'robot' ? .48 : .19);
    const start = Math.round((offset + cue.at) * rate);
    const count = Math.round(cue.duration * rate);
    const notes = cueNotes(cue);
    const left = Math.sqrt((1 - pan) / 2) * gain, right = Math.sqrt((1 + pan) / 2) * gain;
    let phase = 0, filter = 0;
    for (let i = 0; i < count && start + i < out.length / 2; i++) {
      const t = i / rate, f = i / count;
      const pos = f * notes.length, n = Math.floor(pos), u = pos - n;
      const base = notes[n], hz = mix(base, cue.toHz ?? base, u);
      const noteTime = u * cue.duration / notes.length;
      const env = Math.min(1, noteTime * 700, (1-u) * cue.duration / notes.length * 140);
      let value;
      if (kind === 'robot') {
        const pitch = hz * (1 + .06 * Math.sin(tau * u) + .012 * Math.sin(47*t));
        phase += tau * pitch / rate;
        const pulse = (phase / tau % 1) / pitch;
        value = voice(phase, pulse, u, n) + .075 * noise() * Math.exp(-u*20);
      } else {
        const decay = Math.exp(-u * 6);
        const freq = kind === 'kick' ? hz * (.12 + .38 * Math.exp(-u*14))
          : kind === 'pop' ? hz * (.5 + .8 * (1-decay)) : hz;
        phase += tau * freq / rate;
        const wave = Math.sin(phase);
        switch (kind) {
          case 'pluck':
            value = (wave + .43*Math.sin(phase*2.001) + .21*Math.sin(phase*3.004)) * Math.exp(-u*4.3)
              + (.17*noise() + .24*Math.sin(phase*5.03)) * Math.exp(-noteTime*53);
            break;
          case 'rustle': {
            const friction = noise();
            filter += (friction - filter) * (.18 + .44*Math.sin(Math.PI*u));
            const ripple = .72 + .18*Math.cos(95*u) + .1*Math.sin(181*u);
            value = (filter + .15*friction) * ripple * Math.sin(Math.PI*u);
            break;
          }
          case 'snip': {
            const scrape = noise();
            filter += (scrape - filter)*.35;
            const edge = Math.exp(-Math.abs(noteTime-.036)*115);
            value = (scrape-filter) * (.87*Math.exp(-u*4) + .56*edge)
              + (.5*wave + .18*Math.sin(phase*2.68)) * (Math.exp(-u*14) + .48*edge);
            break;
          }
          case 'snap': {
            const latch = Math.exp(-Math.abs(noteTime-.018)*230);
            value = (wave + .37*Math.sin(phase*2.41)) * Math.exp(-u*8)
              + noise() * (.88*Math.exp(-u*22) + latch) + .39*latch*Math.sin(phase*4.7);
            break;
          }
          case 'tone':
            value = (cue.wave === 'triangle' ? Math.asin(wave) * 2 / Math.PI
              : cue.wave === 'square' ? Math.tanh(4 * wave) * .75
              : cue.wave === 'saw' ? (phase/Math.PI % 2 - 1) : wave) * Math.exp(-u*1.5);
            break;
          case 'bell': value = (wave + .43*Math.sin(2.01*phase) + .24*Math.sin(3.98*phase)) * Math.exp(-u*4); break;
          case 'kick': value = wave * decay; break;
          case 'pop': value = (wave + .2*Math.sin(2*phase)) * decay; break;
          case 'click': value = (.74*wave + .7*noise()) * Math.exp(-u*12); break;
          case 'keys': {
            const beat = noteTime * 12;
            value = (noise() + .43*wave) * Math.exp(-13*(beat%1)) * (.58+.35*Math.cos(Math.floor(beat)*4.5));
            break;
          }
          case 'snare': value = (noise() + .32*wave) * decay; break;
          case 'whoosh':
            filter += (noise()-filter) * (.02+.45*u);
            value = filter * Math.sin(Math.PI*u) * 1.6;
            break;
          case 'noise': value = noise(); break;
        }
      }
      out[2*(start+i)] += left * env * value;
      out[2*(start+i)+1] += right * env * value;
    }
  }
  for (const cue of film.track ?? []) play(cue, 0);
  for (const shot of film.shots) for (const cue of shot.sounds ?? []) play(cue, shot.at);
  // Leave encoding headroom for the sharp transients of paper effects.
  const headroom = film.finish === 'paper' ? .76 : 1;
  for (let i=0; i<out.length; i++) out[i] = headroom * Math.tanh(out[i]*1.65) * Math.min(1, (out.length-i)/2400);
  return out;
}
