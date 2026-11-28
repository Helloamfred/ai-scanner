/* Indicators, candle patterns and strategy rules (ported unchanged from the original Trade Desk) */
import {last,sign,fmt} from "./util.js";
const IND={
  ema(v,n){const o=new Array(v.length).fill(NaN);if(v.length<n)return o;let s=0;for(let i=0;i<n;i++)s+=v[i];o[n-1]=s/n;const k=2/(n+1);for(let i=n;i<v.length;i++)o[i]=v[i]*k+o[i-1]*(1-k);return o;},
  sma(v,n){const o=new Array(v.length).fill(NaN);let s=0;for(let i=0;i<v.length;i++){s+=v[i];if(i>=n)s-=v[i-n];if(i>=n-1)o[i]=s/n;}return o;},
  rsi(v,n=14){const o=new Array(v.length).fill(NaN);if(v.length<=n)return o;let g=0,l=0;for(let i=1;i<=n;i++){const d=v[i]-v[i-1];d>0?g+=d:l-=d;}g/=n;l/=n;o[n]=l===0?100:100-100/(1+g/l);for(let i=n+1;i<v.length;i++){const d=v[i]-v[i-1];g=(g*(n-1)+Math.max(d,0))/n;l=(l*(n-1)+Math.max(-d,0))/n;o[i]=l===0?100:100-100/(1+g/l);}return o;},
  macd(v,f=12,s=26,sig=9){const a=IND.ema(v,f),b=IND.ema(v,s);const m=v.map((_,i)=>a[i]-b[i]);const st=m.findIndex(x=>!isNaN(x));const sl=new Array(v.length).fill(NaN);if(st>=0)IND.ema(m.slice(st),sig).forEach((x,i)=>sl[st+i]=x);return {macd:m,signal:sl,hist:m.map((x,i)=>x-sl[i])};},
  bb(v,n=20,k=2){const mid=IND.sma(v,n),up=[],lo=[];for(let i=0;i<v.length;i++){if(isNaN(mid[i])){up.push(NaN);lo.push(NaN);continue;}let s=0;for(let j=i-n+1;j<=i;j++)s+=(v[j]-mid[i])**2;const sd=Math.sqrt(s/n);up.push(mid[i]+k*sd);lo.push(mid[i]-k*sd);}return {mid,up,lo};},
  stoch(h,l,c,n=14,sm=3){const k=new Array(c.length).fill(NaN);for(let i=n-1;i<c.length;i++){let hh=-Infinity,ll=Infinity;for(let j=i-n+1;j<=i;j++){hh=Math.max(hh,h[j]);ll=Math.min(ll,l[j]);}k[i]=hh===ll?50:100*(c[i]-ll)/(hh-ll);}const st=k.findIndex(x=>!isNaN(x));const ks=new Array(c.length).fill(NaN);if(st>=0)IND.sma(k.slice(st),sm).forEach((x,i)=>ks[st+i]=x);return ks;},
  adx(h,l,c,n=14){const len=c.length,o=new Array(len).fill(NaN);if(len<2*n+1)return o;const tr=[],pd=[],md=[];for(let i=1;i<len;i++){const up=h[i]-h[i-1],dn=l[i-1]-l[i];pd.push(up>dn&&up>0?up:0);md.push(dn>up&&dn>0?dn:0);tr.push(Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])));}
    let atr=0,p=0,m=0;for(let i=0;i<n;i++){atr+=tr[i];p+=pd[i];m+=md[i];}const dx=[];const push=()=>{const a=atr?100*p/atr:0,b=atr?100*m/atr:0;dx.push(a+b?100*Math.abs(a-b)/(a+b):0);};push();
    for(let i=n;i<tr.length;i++){atr=atr-atr/n+tr[i];p=p-p/n+pd[i];m=m-m/n+md[i];push();}let a=0;for(let i=0;i<n;i++)a+=dx[i];a/=n;o[2*n]=a;for(let i=n;i<dx.length;i++){a=(a*(n-1)+dx[i])/n;o[i+n]=a;}return o;},
  atr(h,l,c,n=14){const o=new Array(c.length).fill(NaN);if(c.length<=n)return o;const tr=[NaN];for(let i=1;i<c.length;i++)tr.push(Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])));let a=0;for(let i=1;i<=n;i++)a+=tr[i];a/=n;o[n]=a;for(let i=n+1;i<c.length;i++){a=(a*(n-1)+tr[i])/n;o[i]=a;}return o;},
  /* swing high/low = extreme of k candles on each side */
  swings(c,k=3){const H=[],L=[],n=c.close.length;for(let i=k;i<n-k;i++){let isH=true,isL=true;for(let j=i-k;j<=i+k;j++){if(j===i)continue;if(j<i?c.high[j]>=c.high[i]:c.high[j]>c.high[i])isH=false;if(j<i?c.low[j]<=c.low[i]:c.low[j]<c.low[i])isL=false;}if(isH)H.push({i,v:c.high[i]});if(isL)L.push({i,v:c.low[i]});}return {H,L};},
  /* Smart money structure: a close through the latest confirmed swing. Same direction as before = BOS, flip = CHoCH */
  smcEvents(c,k=3){const {H,L}=IND.swings(c,k),n=c.close.length,ev=[];let hi=0,lo=0,curH=null,curL=null,usedH=null,usedL=null,trend=0;
    for(let t=1;t<n;t++){while(hi<H.length&&H[hi].i+k<=t-1)curH=H[hi++];while(lo<L.length&&L[lo].i+k<=t-1)curL=L[lo++];
      if(curH&&curH!==usedH&&c.close[t]>curH.v){ev.push({t,dir:1,level:curH.v,swing:curH.i,type:trend===-1?"CHoCH":"BOS"});usedH=curH;trend=1;}
      else if(curL&&curL!==usedL&&c.close[t]<curL.v){ev.push({t,dir:-1,level:curL.v,swing:curL.i,type:trend===1?"CHoCH":"BOS"});usedL=curL;trend=-1;}}
    return ev;},
  /* Liquidity sweep: wick through one of the last 3 confirmed swings, close back inside */
  sweeps(c,k=3){const {H,L}=IND.swings(c,k),n=c.close.length,out=[],cH=[],cL=[];let hi=0,lo=0;
    for(let t=1;t<n;t++){while(hi<H.length&&H[hi].i+k<=t-1)cH.push({...H[hi++]});while(lo<L.length&&L[lo].i+k<=t-1)cL.push({...L[lo++]});
      for(const s of cL.slice(-3)){if(s.used)continue;if(c.low[t]<s.v&&c.close[t]>s.v){out.push({t,dir:1,level:s.v,ext:c.low[t]});s.used=true;break;}if(c.close[t]<s.v)s.used=true;}
      for(const s of cH.slice(-3)){if(s.used)continue;if(c.high[t]>s.v&&c.close[t]<s.v){out.push({t,dir:-1,level:s.v,ext:c.high[t]});s.used=true;break;}if(c.close[t]>s.v)s.used=true;}}
    return out;},
  /* Fair value gaps: 3-candle imbalance. filled = a close beyond the far edge */
  fvgs(c,minAtr=0.1){const n=c.close.length,atr=IND.atr(c.high,c.low,c.close,14),out=[];
    for(let i=2;i<n;i++){const a=isFinite(atr[i])?atr[i]:atr[n-1];if(!isFinite(a))continue;
      if(c.low[i]>c.high[i-2]&&c.low[i]-c.high[i-2]>=minAtr*a)out.push({i,dir:1,top:c.low[i],bot:c.high[i-2]});
      if(c.high[i]<c.low[i-2]&&c.low[i-2]-c.high[i]>=minAtr*a)out.push({i,dir:-1,top:c.low[i-2],bot:c.high[i]});}
    for(const g of out){g.filled=false;g.lastTap=null;for(let j=g.i+1;j<n;j++){if(g.dir>0){if(c.low[j]<=g.top)g.lastTap=j;if(c.close[j]<g.bot){g.filled=true;break;}}else{if(c.high[j]>=g.bot)g.lastTap=j;if(c.close[j]>g.top){g.filled=true;break;}}}}
    return out;},
  /* Equal highs / lows = resting liquidity */
  equalLevels(c,k=3,tolAtr=0.15){const {H,L}=IND.swings(c,k),n=c.close.length,a=last(IND.atr(c.high,c.low,c.close,14)),out=[];if(!isFinite(a))return out;
    const scan=(arr,dir)=>{const r=arr.slice(-15);for(let x=r.length-1;x>0;x--)for(let y=x-1;y>=0;y--){if(Math.abs(r[x].v-r[y].v)<=tolAtr*a){const v=dir>0?Math.max(r[x].v,r[y].v):Math.min(r[x].v,r[y].v);let taken=false;for(let j=r[x].i+1;j<n;j++){if(dir>0?c.high[j]>v:c.low[j]<v){taken=true;break;}}if(!taken){out.push({dir,v,i1:r[y].i,i2:r[x].i,type:dir>0?"Equal highs":"Equal lows"});return;}}}};
    scan(H,1);scan(L,-1);return out;}
};
function crossed(a,b,within){const n=a.length;if(n<within+2||isNaN(a[n-within-1])||isNaN(b[n-within-1]))return null;for(let i=n-1;i>=n-within;i--){const pd=a[i-1]-b[i-1],cd=a[i]-b[i];if(pd<=0&&cd>0)return {dir:"up",ago:n-1-i};if(pd>=0&&cd<0)return {dir:"down",ago:n-1-i};}return {dir:"",ago:null};}
function cp(c,i){const o=c.open[i],x=c.close[i],h=c.high[i],l=c.low[i];return {o,x,h,l,body:Math.abs(x-o),range:h-l,upper:h-Math.max(o,x),lower:Math.min(o,x)-l,bull:x>o,bear:x<o};}
const PAT={
  pin(c,ratio=2){const k=cp(c,c.close.length-1);if(!k.range)return {buy:false,sell:false};return {buy:k.lower>=ratio*k.body&&k.lower>=.6*k.range&&k.upper<=.25*k.range,sell:k.upper>=ratio*k.body&&k.upper>=.6*k.range&&k.lower<=.25*k.range};},
  engulf(c){const n=c.close.length;if(n<2)return {buy:false,sell:false};const a=cp(c,n-2),b=cp(c,n-1);return {buy:a.bear&&b.bull&&b.x>=a.o&&b.o<=a.x,sell:a.bull&&b.bear&&b.x<=a.o&&b.o>=a.x};},
  star(c){const n=c.close.length;if(n<3)return {buy:false,sell:false};const a=cp(c,n-3),m=cp(c,n-2),b=cp(c,n-1);const big=a.range&&a.body>.5*a.range,small=m.body<.35*a.body,mid=(a.o+a.x)/2;return {buy:big&&small&&a.bear&&b.bull&&b.x>mid,sell:big&&small&&a.bull&&b.bear&&b.x<mid};},
  tweezer(c){const n=c.close.length;if(n<2)return {buy:false,sell:false};const a=cp(c,n-2),b=cp(c,n-1),tol=.1*Math.max(a.range,b.range);return {buy:a.bear&&b.bull&&Math.abs(a.l-b.l)<=tol,sell:a.bull&&b.bear&&Math.abs(a.h-b.h)<=tol};},
  insideBreak(c){const n=c.close.length;if(n<3)return {buy:false,sell:false};const mo=cp(c,n-3),ib=cp(c,n-2),b=cp(c,n-1);const inside=ib.h<mo.h&&ib.l>mo.l;return {buy:inside&&b.x>mo.h,sell:inside&&b.x<mo.l};}
};
function tickBuckets(t,mins){const sz=mins*60,map=new Map();for(let i=1;i<t.prices.length;i++){const k=Math.floor(t.times[i]/sz);let b=map.get(k);if(!b){b={k,n:0,up:0,dn:0,o:t.prices[i-1],x:0};map.set(k,b);}b.n++;const d=t.prices[i]-t.prices[i-1];if(d>0)b.up++;else if(d<0)b.dn++;b.x=t.prices[i];}
  const arr=[...map.values()].sort((a,b)=>a.k-b.k);arr.pop();arr.shift();return arr;}

/* ================= Strategy rules (written for BUY, mirrored for SELL) ================= */
const TF={"1m":60,"5m":300,"15m":900,"30m":1800,"1h":3600,"4h":14400,"1d":86400};
function smcRule(c,p,type){const ev=IND.smcEvents(c,+p.swing),n=c.close.length;if(!ev.length)return {buy:false,sell:false,info:"no structure break yet"};
  const le=last(ev);let hit=null;
  for(let j=ev.length-1;j>=0;j--){const e=ev[j];if(n-1-e.t>+p.within||e.dir!==le.dir)break;if(!type||e.type===type){hit=e;break;}}
  const d=e=>`${e.dir>0?"bullish":"bearish"} ${e.type} at ${fmt(e.level)}, ${n-1-e.t} candles ago`;
  return {buy:!!hit&&hit.dir>0,sell:!!hit&&hit.dir<0,info:hit?d(hit):"latest: "+d(le)};}
const RULES={
  trend_ema:{group:"Trend",name:"EMA trend (fast vs slow)",p:{fast:50,slow:200},desc:p=>`Buy: EMA ${p.fast} above EMA ${p.slow}. Sell: below.`,
    eval(c,p){const f=last(IND.ema(c.close,+p.fast)),s=last(IND.ema(c.close,+p.slow));if(isNaN(f)||isNaN(s))return null;return {buy:f>s,sell:f<s,info:`EMA${p.fast} ${fmt(f)} vs EMA${p.slow} ${fmt(s)}`};}},
  ema_cross:{group:"Trend",name:"EMA crossover (recent)",p:{fast:9,slow:21,within:10},desc:p=>`Buy: EMA ${p.fast} crossed above EMA ${p.slow} within ${p.within} candles. Sell: crossed below.`,
    eval(c,p){const r=crossed(IND.ema(c.close,+p.fast),IND.ema(c.close,+p.slow),+p.within);if(!r)return null;return {buy:r.dir==="up",sell:r.dir==="down",info:r.dir?`crossed ${r.dir} ${r.ago} candles ago`:`no cross in ${p.within} candles`};}},
  price_ema:{group:"Trend",name:"Price vs EMA",p:{period:50},desc:p=>`Buy: close above EMA ${p.period}. Sell: below.`,
    eval(c,p){const e=last(IND.ema(c.close,+p.period)),x=last(c.close);if(isNaN(e))return null;return {buy:x>e,sell:x<e,info:`close ${fmt(x)} vs EMA ${fmt(e)}`};}},
  rsi_mom:{group:"Momentum",name:"RSI momentum side",p:{period:14,level:50},desc:p=>`Buy: RSI ${p.period} above ${p.level}. Sell: below ${100-p.level}.`,
    eval(c,p){const r=last(IND.rsi(c.close,+p.period));if(isNaN(r))return null;return {buy:r>+p.level,sell:r<100-p.level,info:`RSI ${r.toFixed(1)}`};}},
  rsi_dip:{group:"Momentum",name:"RSI oversold / overbought",p:{period:14,level:30},desc:p=>`Buy: RSI ${p.period} below ${p.level}. Sell: above ${100-p.level}.`,
    eval(c,p){const r=last(IND.rsi(c.close,+p.period));if(isNaN(r))return null;return {buy:r<+p.level,sell:r>100-p.level,info:`RSI ${r.toFixed(1)}`};}},
  macd_hist:{group:"Momentum",name:"MACD above / below signal",p:{fast:12,slow:26,signal:9},desc:p=>`Buy: MACD (${p.fast},${p.slow},${p.signal}) histogram above 0. Sell: below 0.`,
    eval(c,p){const h=last(IND.macd(c.close,+p.fast,+p.slow,+p.signal).hist);if(isNaN(h))return null;return {buy:h>0,sell:h<0,info:`histogram ${fmt(h)}`};}},
  macd_cross:{group:"Momentum",name:"MACD crosses signal (recent)",p:{fast:12,slow:26,signal:9,within:3},desc:p=>`Buy: MACD crossed above signal within ${p.within} candles. Sell: crossed below.`,
    eval(c,p){const m=IND.macd(c.close,+p.fast,+p.slow,+p.signal);const r=crossed(m.macd,m.signal,+p.within);if(!r)return null;return {buy:r.dir==="up",sell:r.dir==="down",info:r.dir?`crossed ${r.dir} ${r.ago} candles ago`:"no cross"};}},
  stoch:{group:"Momentum",name:"Stochastic oversold / overbought",p:{period:14,level:20},desc:p=>`Buy: %K below ${p.level}. Sell: above ${100-p.level}.`,
    eval(c,p){const k=last(IND.stoch(c.high,c.low,c.close,+p.period));if(isNaN(k))return null;return {buy:k<+p.level,sell:k>100-p.level,info:`%K ${k.toFixed(1)}`};}},
  adx:{group:"Momentum",name:"ADX trend strength",p:{period:14,level:20},desc:p=>`Both sides: ADX ${p.period} above ${p.level}.`,
    eval(c,p){const a=last(IND.adx(c.high,c.low,c.close,+p.period));if(isNaN(a))return null;const ok=a>+p.level;return {buy:ok,sell:ok,info:`ADX ${a.toFixed(1)}`};}},
  ema_system:{group:"Trend",name:"EMA 20/50 cross + EMA 200 trend system",p:{fast:20,slow:50,long:200,within:6,pullback:1,cross:1,early:1,break200:1},
    desc:p=>`Buy when EMA ${p.fast} is above EMA ${p.slow} and one of these happens: (1) EMA ${p.fast} crossed above EMA ${p.slow} within ${p.within} candles and a later candle closed bullish above EMA ${p.fast} (marked early if price is still below EMA ${p.long}); (2) price closed back above EMA ${p.long} within ${p.within} candles, continuing the trend; (3) price is above EMA ${p.long}, pulled back to EMA ${p.fast} and closed bullish above it${+p.pullback?"":" (turned off)"}. Sell: the mirror.`,
    eval(c,p){const cl=c.close,n=cl.length,F=IND.ema(cl,+p.fast),S=IND.ema(cl,+p.slow),L=IND.ema(cl,+p.long),W=+p.within;if(n<+p.long+5||!isFinite(L[n-1])||!isFinite(S[n-1]))return null;
      const f=dir=>{const side=i=>dir*(F[i]-S[i])>0,ab=i=>dir*(cl[i]-L[i])>0,up=dir>0;if(!side(n-1))return null;
        if(+p.cross!==0)for(let k=n-1;k>=Math.max(1,n-W);k--){if(side(k)&&!side(k-1)){for(let j=k+1;j<n;j++){if(dir*(cl[j]-c.open[j])>0&&dir*(cl[j]-F[j])>0)return {kind:ab(n-1)?"cross":"early",txt:`EMA ${p.fast} crossed ${up?"above":"below"} ${p.slow} ${n-1-k} bars ago, confirmation candle closed at ${fmt(cl[j])}${ab(n-1)?`, price ${up?"above":"below"} EMA ${p.long}`:`. Early entry: price still ${up?"below":"above"} EMA ${p.long}`}`};}break;}}
        if(+p.break200!==0)for(let k=n-1;k>=Math.max(1,n-W);k--){if(ab(k)&&!ab(k-1)){if(ab(n-1))return {kind:"break200",txt:`Price closed ${up?"above":"below"} EMA ${p.long} ${n-1-k} bars ago with EMA ${p.fast} ${up?"above":"below"} ${p.slow}: trend continuation`};break;}}
        if(+p.pullback&&ab(n-1)){const i=n-1,touched=[i,i-1,i-2].some(j=>up?c.low[j]<=F[j]:c.high[j]>=F[j]);if(touched&&dir*(cl[i]-c.open[i])>0&&dir*(cl[i]-F[i])>0)return {kind:"pullback",txt:`Pullback to EMA ${p.fast} held and closed ${up?"above":"below"} it, ${up?"above":"below"} EMA ${p.long}: trend continuation`};}
        return null;};
      const ok=r=>r&&!(r.kind==="early"&&+p.early===0)?r:null,b=ok(f(1)),s=ok(f(-1));return {buy:!!b,sell:!!s,kind:(b||s)?.kind,info:(b||s)?.txt||(F[n-1]>S[n-1]?`EMA ${p.fast} above ${p.slow}, waiting for a confirmation candle, EMA ${p.long} break or pullback`:`EMA ${p.fast} below ${p.slow}, waiting for a confirmation candle, EMA ${p.long} break or pullback`)};}},
  smc_break:{group:"Smart money",name:"BOS or CHoCH (recent)",p:{swing:3,within:20},desc:p=>`Buy: a bullish break of structure or change of character within ${p.within} candles, with no bearish break since. Sell: mirror.`,eval:(c,p)=>smcRule(c,p,null)},
  bos:{group:"Smart money",name:"BOS only (continuation)",p:{swing:3,within:20},desc:p=>`Buy: bullish break of structure (trend continuation) within ${p.within} candles. Sell: bearish.`,eval:(c,p)=>smcRule(c,p,"BOS")},
  choch:{group:"Smart money",name:"CHoCH only (reversal)",p:{swing:3,within:30},desc:p=>`Buy: bullish change of character (first break against the old trend) within ${p.within} candles. Sell: bearish.`,eval:(c,p)=>smcRule(c,p,"CHoCH")},
  sweep:{group:"Smart money",name:"Liquidity sweep",p:{swing:3,within:20},desc:p=>`Buy: a wick took out a swing low (sell-side liquidity) and closed back above it within ${p.within} candles, and that low still holds. Sell: mirror at a swing high.`,
    eval(c,p){const sw=IND.sweeps(c,+p.swing),n=c.close.length;const f=dir=>{for(let j=sw.length-1;j>=0;j--){const s=sw[j];if(n-1-s.t>+p.within)return null;if(s.dir!==dir)continue;for(let i=s.t+1;i<n;i++)if(dir>0?c.close[i]<s.ext:c.close[i]>s.ext)return null;return s;}return null;};
      const b=f(1),s=f(-1);const pick=b&&s?(b.t>s.t?b:s):b||s;return {buy:!!pick&&pick.dir>0,sell:!!pick&&pick.dir<0,info:pick?`${pick.dir>0?"sell-side":"buy-side"} liquidity swept at ${fmt(pick.level)}, ${n-1-pick.t} candles ago`:"no recent sweep"};}},
  fvg:{group:"Smart money",name:"FVG entry zone (price in gap)",p:{within:40,tap:3,minAtr:0.1},desc:p=>`Buy: an unfilled bullish fair value gap (≥ ${p.minAtr} ATR, formed within ${p.within} candles) was tapped in the last ${p.tap} candles. Sell: bearish gap.`,
    eval(c,p){const n=c.close.length,gs=IND.fvgs(c,+p.minAtr).filter(g=>!g.filled&&n-1-g.i<=+p.within&&g.lastTap!=null&&g.lastTap>=n-+p.tap);
      const b=gs.filter(g=>g.dir>0).pop(),s=gs.filter(g=>g.dir<0).pop();return {buy:!!b,sell:!!s,info:b?`in bullish FVG ${fmt(b.bot)}–${fmt(b.top)}`:s?`in bearish FVG ${fmt(s.bot)}–${fmt(s.top)}`:"not in an open FVG"};}},
  structure:{group:"Price action",name:"Market structure (HH/HL vs LH/LL)",p:{swing:3},desc:p=>`Buy: higher high and higher low. Sell: lower high and lower low.`,
    eval(c,p){const {H,L}=IND.swings(c,+p.swing);if(H.length<2||L.length<2)return null;const [h1,h2]=H.slice(-2),[l1,l2]=L.slice(-2);const up=h2.v>h1.v&&l2.v>l1.v,dn=h2.v<h1.v&&l2.v<l1.v;return {buy:up,sell:dn,info:up?"HH + HL":dn?"LH + LL":"mixed swings"};}},
  retest:{group:"Price action",name:"Breakout retest (holding)",p:{swing:3,within:30,atrTol:0.5},desc:p=>`Buy: after a bullish break (last ${p.within} candles) price came back to the broken level (± ${p.atrTol} ATR) and holds above it. Sell: mirror.`,
    eval(c,p){const ev=IND.smcEvents(c,+p.swing),n=c.close.length,tol=+p.atrTol*last(IND.atr(c.high,c.low,c.close,14));if(!ev.length||!isFinite(tol))return null;const e=last(ev);
      if(n-1-e.t>+p.within||e.t>=n-1)return {buy:false,sell:false,info:"no recent break"};let touched=false,ok=true;
      for(let i=e.t+1;i<n;i++){if(e.dir>0){if(c.close[i]<e.level-tol)ok=false;if(c.low[i]<=e.level+tol)touched=true;}else{if(c.close[i]>e.level+tol)ok=false;if(c.high[i]>=e.level-tol)touched=true;}}
      const hold=ok&&touched&&(e.dir>0?last(c.close)>e.level:last(c.close)<e.level);return {buy:hold&&e.dir>0,sell:hold&&e.dir<0,info:hold?`retested ${fmt(e.level)} and holding`:touched?"retest failed":"waiting for a retest"};}},
  sr_zone:{group:"Price action",name:"At support / resistance",p:{swing:3,lookback:150,touches:2,atrTol:0.4},desc:p=>`Buy: last candle reached a support zone touched ${p.touches}+ times in ${p.lookback} candles. Sell: at resistance.`,
    eval(c,p){const n=c.close.length,st=Math.max(0,n-+p.lookback),sub={open:c.open.slice(st),high:c.high.slice(st),low:c.low.slice(st),close:c.close.slice(st)};const tol=+p.atrTol*last(IND.atr(c.high,c.low,c.close,14));if(!isFinite(tol))return null;
      const {H,L}=IND.swings(sub,+p.swing);const lv=[...H,...L].map(s=>s.v);const x=last(c.close),lo=last(c.low),hi=last(c.high);const z=lv.map(v=>({v,t:lv.filter(w=>Math.abs(w-v)<=tol).length})).filter(q=>q.t>=+p.touches);
      const sup=z.filter(q=>q.v<=x).sort((a,b)=>b.v-a.v).find(q=>lo<=q.v+tol),res=z.filter(q=>q.v>=x).sort((a,b)=>a.v-b.v).find(q=>hi>=q.v-tol);
      return {buy:!!sup,sell:!!res,info:sup?`at support ${fmt(sup.v)} (${sup.t} touches)`:res?`at resistance ${fmt(res.v)} (${res.t} touches)`:"between levels"};}},
  breakout:{group:"Price action",name:"Breakout of recent range",p:{lookback:20},desc:p=>`Buy: close above the highest high of ${p.lookback} candles. Sell: below the lowest low.`,
    eval(c,p){const n=c.close.length,L=+p.lookback;if(n<L+1)return null;const hh=Math.max(...c.high.slice(n-1-L,n-1)),ll=Math.min(...c.low.slice(n-1-L,n-1)),x=last(c.close);return {buy:x>hh,sell:x<ll,info:`range ${fmt(ll)}–${fmt(hh)}`};}},
  rev_any:{group:"Candlesticks",name:"Any reversal candle",p:{},desc:()=>`Buy: bullish pin bar, engulfing, morning star or tweezer bottom. Sell: bearish versions.`,
    eval(c){const nm={pin:"pin bar",engulf:"engulfing",star:"star",tweezer:"tweezer"},b=[],s=[];for(const k in nm){const r=PAT[k](c);if(r.buy)b.push(nm[k]);if(r.sell)s.push(nm[k]);}return {buy:b.length>0,sell:s.length>0,info:b.length?"bullish "+b.join(", "):s.length?"bearish "+s.join(", "):"no reversal candle"};}},
  engulf:{group:"Candlesticks",name:"Engulfing candle",p:{},desc:()=>`Buy: bullish engulfing. Sell: bearish engulfing.`,eval(c){const r=PAT.engulf(c);return {...r,info:r.buy?"bullish engulfing":r.sell?"bearish engulfing":"none"};}},
  pin_bar:{group:"Candlesticks",name:"Pin bar",p:{wickRatio:2},desc:p=>`Buy: hammer, lower wick ≥ ${p.wickRatio}× body. Sell: shooting star.`,eval(c,p){const r=PAT.pin(c,+p.wickRatio);return {...r,info:r.buy?"hammer":r.sell?"shooting star":"none"};}},
  inside_break:{group:"Candlesticks",name:"Inside bar breakout",p:{},desc:()=>`Buy: inside bar, then a close above the mother bar. Sell: below.`,eval(c){const r=PAT.insideBreak(c);return {...r,info:r.buy?"broke up":r.sell?"broke down":"none"};}},
  tick_vol:{group:"Volume & order flow",src:"ticks",only:"fxc",name:"Tick-volume spike",p:{minutes:5,mult:1.5},desc:p=>`Buy: the last ${p.minutes}-min block had ≥ ${p.mult}× average tick volume and closed up. Sell: closed down.`,
    eval(t,p){const b=tickBuckets(t,+p.minutes);if(b.length<6)return null;const lb=last(b),prev=b.slice(-21,-1),avg=prev.reduce((s,x)=>s+x.n,0)/prev.length,ratio=lb.n/avg,spike=ratio>=+p.mult;return {buy:spike&&lb.x>lb.o,sell:spike&&lb.x<lb.o,info:`${ratio.toFixed(2)}× average ticks`};}},
  tick_delta:{group:"Volume & order flow",src:"ticks",only:"fxc",name:"Tick delta (buy vs sell pressure)",p:{minutes:5,blocks:3,level:55},desc:p=>`Buy: upticks ≥ ${p.level}% over the last ${p.blocks}×${p.minutes} min. Sell: downticks ≥ ${p.level}%.`,
    eval(t,p){const b=tickBuckets(t,+p.minutes).slice(-+p.blocks);if(b.length<+p.blocks)return null;const up=b.reduce((s,x)=>s+x.up,0),dn=b.reduce((s,x)=>s+x.dn,0);if(!(up+dn))return null;const q=100*up/(up+dn);return {buy:q>=+p.level,sell:100-q>=+p.level,info:`upticks ${q.toFixed(1)}%`};}}
};
const GROUPS=["Trend","Momentum","Smart money","Price action","Candlesticks","Volume & order flow"];
const ONLY={all:"All markets",fxc:"Forex, metals, energies",syn:"Synthetics only"};
function applies(rule,market){const o=rule.only||"all";if(o==="fxc")return market==="forex"||market==="commodities";if(o==="syn")return market==="synthetic_index";return true;}
const DEFAULT_STRAT={minScore:100,rules:[
  {type:"ema_system",tf:"15m",must:true,only:"all",p:{fast:20,slow:50,long:200,within:6,pullback:1}},
  {type:"trend_ema",tf:"5m",must:true,only:"all",p:{fast:20,slow:50}}
]};
const OLD_DEFAULT={minScore:70,rules:[
  {type:"trend_ema",tf:"1h",must:true,only:"all",p:{fast:50,slow:200}},
  {type:"trend_ema",tf:"15m",must:true,only:"all",p:{fast:9,slow:21}},
  {type:"ema_cross",tf:"15m",must:false,only:"all",p:{fast:9,slow:21,within:10}},
  {type:"rsi_mom",tf:"15m",must:false,only:"all",p:{period:14,level:50}},
  {type:"macd_hist",tf:"15m",must:false,only:"all",p:{fast:12,slow:26,signal:9}},
  {type:"smc_break",tf:"15m",must:true,only:"all",p:{swing:3,within:20}},
  {type:"sweep",tf:"15m",must:false,only:"all",p:{swing:3,within:20}},
  {type:"fvg",tf:"15m",must:false,only:"all",p:{within:40,tap:3,minAtr:0.1}}
]};

export {IND,PAT,crossed,cp,tickBuckets,TF,smcRule,RULES,GROUPS,ONLY,applies,DEFAULT_STRAT};
