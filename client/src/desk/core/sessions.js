/* Trading sessions (Sydney, Tokyo, London, New York) in local exchange hours, Monday to Friday */
const TD_SESS=[{id:"syd",name:"Sydney",tz:"Australia/Sydney",o:"07:00",c:"16:00"},{id:"tok",name:"Tokyo",tz:"Asia/Tokyo",o:"09:00",c:"18:00"},{id:"lon",name:"London",tz:"Europe/London",o:"08:00",c:"17:00"},{id:"ny",name:"New York",tz:"America/New_York",o:"08:00",c:"17:00"}];
function tzParts(ms,tz){const o={};for(const p of new Intl.DateTimeFormat("en-US",{timeZone:tz,hourCycle:"h23",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).formatToParts(new Date(ms)))o[p.type]=p.value;return o;}
function zonedUtc(y,m,d,hh,mm,tz){const want=Date.UTC(y,m-1,d,hh,mm);let g=want;for(let k=0;k<3;k++){const p=tzParts(g,tz);g+=want-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour%24,+p.minute);}return g;}
function sessWindows(s,now){const p=tzParts(now,s.tz),out=[];const [oh,om]=s.o.split(":").map(Number),[ch,cm]=s.c.split(":").map(Number);
  for(const dd of [-1,0,1,2,3]){const b=new Date(Date.UTC(+p.year,+p.month-1,+p.day+dd)),wd=b.getUTCDay();if(wd===0||wd===6)continue;const Y=b.getUTCFullYear(),M=b.getUTCMonth()+1,D=b.getUTCDate();out.push({open:zonedUtc(Y,M,D,oh,om,s.tz),close:zonedUtc(Y,M,D,ch,cm,s.tz)});}return out;}
function sessState(now=Date.now()){return TD_SESS.map(s=>{const w=sessWindows(s,now);return {...s,cur:w.find(x=>now>=x.open&&now<x.close)||null,next:w.find(x=>x.open>now)||null};});}
export {TD_SESS,tzParts,zonedUtc,sessWindows,sessState};
