// Standalone public preview. No portal transport, credentials or write routes.
import {createServer} from "node:http";
import {publicAsset} from "./public-assets.mjs";
const group={id:1,name:"Учебная группа"},subject={id:2,name:"Графический дизайн и мультимедиа",editable:false,plannedHours:64};
const teacher={id:3,lastName:"Демо",firstName:"Преподаватель"};
const localDate = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map(part => String(part).padStart(2, "0")).join("-");
const server=createServer(async(req,res)=>{
 try {
  const u=new URL(req.url,"http://preview.local");
  res.setHeader("Content-Security-Policy","default-src 'self'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; base-uri 'none'");
  res.setHeader("X-Content-Type-Options","nosniff");
  if(req.method!=="GET"){res.writeHead(405);return res.end();}
  const asset=await publicAsset(u.pathname);
  if(asset){
    let body=asset.body;
    if(asset.name==="index.html") body=body.toString("utf8")
      .replace('<html lang="ru">','<html lang="ru" data-preview>')
      .replace(/<form id="login-form"[\s\S]*?<\/form>/,'<form hidden id="login-form"><p id="login-message"></p></form>')
      .replace("<title>","<title>Демо · ");
    res.setHeader("Content-Type",asset.type);return res.end(body);
  }
  const now=new Date();
  const today=localDate(now);
  const previousWeek=localDate(new Date(now.getFullYear(),now.getMonth(),now.getDate()-7));
  const from=u.searchParams.get("from")||today;
  const to=u.searchParams.get("to")||from;
  const timetableDates=from===to?[from]:[from,today].filter((date,index,dates)=>date<=to&&date>=from&&dates.indexOf(date)===index);
  const data={"/api/health":{ok:true},"/api/session":{authenticated:true,profile:{name:"Демо Преподаватель"}},"/api/gradebook/settings":{},"/api/gradebook/groups":[group],
    "/api/schedule/teachers":[teacher],"/api/schedule/timetable":{days:timetableDates.map(date=>({date,lessons:[{startTime:"09:20",endTime:"10:30",lessons:[{scheduleSubject:subject,studentGroup:group}]}]}))},
    "/api/gradebook/groups/1/entries":[{id:4,startDate:"2000-01-01",endDate:"2099-12-31",scheduleSubjects:[subject]}],
    "/api/gradebook/entries/4/subjects/2":{students:Array.from({length:8},(_,i)=>({id:i+1,name:"Учебный студент "+(i+1),averageScore:4.5})),lessons:[
      {id:5,date:today,duration:2,topic:"Векторная графика",markSets:{1:{marks:{1:{value:"Five"}}}},tasks:[]},
      {id:7,date:previousWeek,duration:2,topic:"Цвет и композиция",tasks:[]},
    ],workingProgram:{topics:[{name:"Векторная графика",lessons:[{id:6,name:"Маски и слои",duration:2}]}]}}};
  if(!Object.hasOwn(data,u.pathname)){res.writeHead(404);return res.end();}
  res.setHeader("Content-Type","application/json; charset=utf-8");res.end(JSON.stringify(data[u.pathname]));
 }catch{res.writeHead(500);res.end();}
}).listen(Number(process.env.PORT||4180),process.env.RENDER?"0.0.0.0":"127.0.0.1",()=>console.log("Preview http://127.0.0.1:"+server.address().port));
