import { confirmedWrite } from "./confirmed-write.mjs";
import { PortalError } from "./portal-client.mjs";
const pending = new Set();
export async function addTask(client, b, {includeJournal = false} = {}) {
  if (!b || ![b.group,b.entry,b.subject,b.lesson].every(x=>Number.isSafeInteger(x)&&x>0) ||
      typeof b.topic !== "string" || !b.topic.trim() || b.topic.length>200)
    throw new PortalError("Укажите название работы.",400);
  const key=[b.entry,b.subject,b.lesson].join("/");
  if(pending.has(key))throw new PortalError("Задание уже сохраняется.",409);
  pending.add(key);
  try {
    const terms=await client.getGroupEntries(b.group);
    const term=terms.filter(t=>t.id===b.entry);
    if(term.length!==1 || term[0].scheduleSubjects.filter(s=>s.id===b.subject && s.editable===true).length!==1)
      throw new PortalError("Добавление заданий недоступно.",403);
    let journal;
    const read=async()=> {
      journal = await client.getSubjectJournal(b.entry, b.subject);
      const {lessons} = journal;
      const selected=lessons.filter(l=>l.id===b.lesson && l.date===b.date);
      if(selected.length!==1 || !Array.isArray(selected[0].tasks)) throw new PortalError("Занятие изменилось.",409);
      return selected[0].tasks;
    };
    if((await read()).length)throw new PortalError("На занятии уже есть задания. Обновите журнал.",409);
    const topic=b.topic.trim();
    return await confirmedWrite(
      () => client.addLessonTask(b.entry,b.subject,b.lesson,topic,b.date.slice(0,10)),
      async receipt => {
        const matches = (await read()).filter(t => t.id && (!receipt?.id || t.id === receipt.id) &&
          (t.topic || t.name || t.title) === topic);
        return matches.length === 1 && (includeJournal ? {verified:true, journal} : {verified:true});
      }, "Проверьте список заданий перед повтором. Создание не подтверждено."
    );
  } finally {pending.delete(key);}
}
