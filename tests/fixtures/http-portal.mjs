// Loaded only by the isolated HTTP integration test. No network calls.
let cell = null, writes = 0;
globalThis.fetch = async (url, init) => {
  const path = new URL(url).pathname;
  const json = (body, options) => Response.json(body, options);
  if (path === "/services/security/login")
    return json({fullName:"Учебный преподаватель"},{headers:{"set-cookie":"UID=test; Path=/"}});
  if (new Headers(init.headers).get("cookie") !== "UID=test") return json({}, {status:401});
  if (path === "/services/security/logout") return new Response(null,{status:204});
  if (path === "/services/schedule/timetable/teachers") return json([]);
  if (path === "/services/journal/gradebook/student-groups") return json([{id:3,name:"Учебная группа"}]);
  if (path === "/services/journal/gradebook/3/entries") return json([{id:1,scheduleSubjects:[{id:2,name:"Предмет",editable:true}]}]);
  if (path === "/services/journal/gradebook/1/subjects/2") return json({
    students:[{id:5,name:"Учебный студент",startDate:"2026-09-01"}],
    lessons:[{id:4,date:"2026-11-06",tasks:[{id:6,topic:"Макет"}],markSets:cell?{5:cell}:{}}]
  });
  if (path === "/services/journal/gradebook/1/subjects/2/lessons/4/students/5" && init.method === "PUT") {
    cell = {...JSON.parse(init.body),writeCount:++writes};
    return new Response(null,{status:204});
  }
  throw Error("Unexpected test route");
};
