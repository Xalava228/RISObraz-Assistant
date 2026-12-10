import { mount } from "./app";
import { demoWeek } from "./fixtures";
mount(document.body.attachShadow({ mode: "open" }), demoWeek, "demo", () =>
  location.assign("https://prof.obramur.ru/schedule/#/timetable"),
);
