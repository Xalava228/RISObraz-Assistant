import { createHmac, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

// Project portal responses at the HTTP boundary. Server-side writes still use
// the complete, freshly read records, including fields the UI never receives.
function fields(row, keys) {
  const result = {};
  for (const key of keys) {
    const value = row?.[key];
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) result[key] = value;
  }
  return result;
}

function list(data, names) {
  const items = [data, ...names.map(name => data?.[name]), data?.items, data?.data, data?.results].find(Array.isArray);
  if (!items) throw Error("Unexpected portal list");
  return items;
}

const names = ["name", "lastName", "firstName", "middleName", "surname", "patronymic", "fullName", "displayName", "title", "code"];
function person(row, keys) {
  const item = fields(row, [...names, ...keys]);
  if (row?.personName) item.personName = typeof row.personName === "string" ? row.personName : fields(row.personName, names);
  return item;
}
const labels = ["name", "title", "groupName", "displayName", "code"];
const group = row => fields(row, ["id", "studentGroupId", "yearNumber", ...labels]);
const subject = row => ({
  ...fields(row, ["id", "scheduleSubjectId", "editable", "isAttendanceEditable", "plannedHours", "subgroupNumber", ...labels]),
  ...(row?.subgroup ? {subgroup: fields(row.subgroup, ["name"])} : {}),
});

export const groupsView = raw => list(raw, ["studentGroups", "groups"]).map(group);
export const teachersView = raw => list(raw, ["teachers"]).map(row => person(row, ["id", "teacherId"]));
const rosterView = students => students.map(row => person(row, ["id"]));
export const entriesView = (raw, writable) => list(raw, ["entries", "terms", "studentGroupEntries"]).map(entry => ({
  ...fields(entry, ["id", "startDate", "endDate", "termType", "termNumber"]),
  ...(Array.isArray(entry.students) && entry.students.length ? {students: rosterView(entry.students)} : {}),
  scheduleSubjects: (entry.scheduleSubjects ?? entry.subjects ?? []).map(item => writable ? subject(item) :
    {...subject(item), editable: false, isAttendanceEditable: false}),
}));

function scheduleLesson(row) {
  const item = fields(row, ["studentGroupId", "scheduleSubjectId"]);
  const room = row.classroom || row.room;
  item.studentGroup = group(row.studentGroup || row.group);
  const course = row.scheduleSubject || row.subject;
  item.scheduleSubject = typeof course === "string" ? course : subject(course);
  item.subgroup = fields(row.subgroup, ["name"]);
  item.lessonType = fields(row.lessonType, ["name"]);
  item.classroom = typeof room === "string" ? room : fields(room, ["name", "number", "buildingName"]);
  if (room?.building) item.classroom.building = fields(room.building, ["name"]);
  return item;
}

export function timetableView(raw) {
  const days = raw?.days ?? raw?.data?.days;
  return {days: days.map(day => ({
    ...fields(day, ["date", "day"]),
    lessons: (day.lessons ?? []).filter(Boolean).map(event => ({
      ...fields(event, ["startTime", "endTime", "ring", "duration"]),
      lessons: (event.lessons ?? []).filter(Boolean).map(scheduleLesson),
    })),
  }))};
}

function byId(values, project) {
  if (values == null) return values;
  if (Array.isArray(values) && !values.length) return {};
  if (typeof values !== "object" || Array.isArray(values)) throw Error("Unexpected journal map");
  return Object.fromEntries(Object.entries(values).filter(([id]) => /^\d+$/.test(id))
    .map(([id, value]) => [id, value == null ? value : project(value)]));
}

const revisionKey = randomBytes(32);
function orderedKeys(_key, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}
export function cellView(set) {
  if (set == null) return set;
  const view = fields(set, ["absenceType", "absenceReason"]);
  if (Object.hasOwn(set, "marks")) view.marks = byId(set.marks, mark => fields(mark, ["value", "isRequired"]));
  // Preserve optimistic concurrency for hidden metadata without publishing it.
  if (!isDeepStrictEqual(set, view)) {
    view.revision = createHmac("sha256", revisionKey).update(JSON.stringify(set, orderedKeys)).digest("base64url");
  }
  return view;
}

function lessonView(lesson) {
  const view = fields(lesson, ["id", "date", "scheduleLessonId", "duration", "name", "topic"]);
  view.tasks = lesson.tasks?.map(task => fields(task, ["id", "topic", "name", "title"]));
  view.markSets = byId(lesson.markSets, cellView);
  view.plannedLessons = byId(lesson.plannedLessons, hours => {
    if (typeof hours !== "number") throw Error("Unexpected lesson duration");
    return hours;
  });
  return view;
}

export function journalView(raw, rosterOnly = false) {
  const data = raw?.gradebook ?? raw?.data?.gradebook ?? raw?.data ?? raw;
  if (rosterOnly) return rosterView(data.students);
  const program = data.workingProgram;
  return {
    students: data.students.map(row => person(row, ["id", "number", "startDate", "endDate", "averageScore"])),
    lessons: data.lessons.map(lessonView),
    workingProgram: program && {
      isApproved: program.isApproved === true,
      topics: (program.topics ?? []).map(topic => ({
        ...fields(topic, ["sectionIndex", "index", "code", "number", "topicNumber", "name", "title", "content", "hours", "duration"]),
        lessons: (topic.lessons ?? []).map(work =>
          fields(work, ["id", "name", "topic", "title", "description", "content", "duration", "type"])),
      })),
    },
  };
}
