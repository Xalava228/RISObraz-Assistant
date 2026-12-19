// Loaded only by the isolated HTTP integration test. No network calls.
let cell = null, writes = 0;
globalThis.fetch = async (url, init) => {
  const path = new URL(url).pathname;
  const json = (body, options) => Response.json(body, options);
  if (path === "/services/security/login") {
    const {login} = JSON.parse(init.body);
    const role = {student:"Student", parent:"Parent", teacher:"Teacher"}[login];
    return json({fullName:"Учебный преподаватель",role, token:"hidden-token"},
      {headers:{"set-cookie":"UID=" + (login === "empty" ? "empty" : "test") + "; Path=/"}});
  }
  if (new Headers(init.headers).get("cookie") === "UID=empty" && path.endsWith("/student-groups")) return json([]);
  if (new Headers(init.headers).get("cookie") !== "UID=test") return json({}, {status:401});
  if (path === "/services/security/logout") return new Response(null,{status:204});
  if (path === "/services/schedule/timetable/teachers") return json([]);
  if (path === "/services/schedule/timetable/2026-11-01/2026-11-30") return json({days:[
    {date:"2026-11-06",lessons:[{lessons:[{studentGroup:{id:3,name:"Учебная группа"}},{studentGroupId:3}]}]},
    {date:"2026-12-01",lessons:[{lessons:[{studentGroupId:5}]}]},
  ]});
  if (path === "/services/journal/gradebook/student-groups") return json([{id:3,name:"Учебная группа",internal:"hidden-data"}]);
  if (path === "/services/journal/gradebook/3/entries") return json([{id:1,startDate:"2026-09-01",endDate:"2026-12-31",scheduleSubjects:[{id:2,name:"Предмет",editable:true}]}]);
  if (path === "/services/journal/gradebook/1/subjects/9") return json({
    students:Array.from({length:64},(_,i)=>({id:i+1,name:"Учебный студент "+(i+1),startDate:null})),lessons:[]
  });
  if (path === "/services/journal/gradebook/1/subjects/2") return json({
    students:[{id:5,name:"Учебный студент",startDate:"2026-09-01",email:"hidden-data",phone:"hidden-data"}],
    lessons:[{id:4,date:"2026-11-06",tasks:[{id:6,topic:"Макет"}],markSets:cell?{5:cell}:{}}]
  });
  if (path === "/services/journal/gradebook/1/subjects/2/lessons/4/students/5" && init.method === "PUT") {
    cell = {...JSON.parse(init.body),writeCount:++writes,internal:"hidden-data"};
    return new Response(null,{status:204});
  }
  throw Error("Unexpected test route");
};
