import assert from "node:assert/strict";
import test from "node:test";
import {advanceTimer, comparePeriods, exportCalendar, weekStart} from "../premium-model.js";
import {groupIntervals, renderWorkout, workoutMainSummary, workoutTimeline} from "../workout.js";

const cycles = Array.from({length: 12}, (_, index) => [
  {title: "Répétition " + (index + 1) + "/12 · 2 min de pédalage fluide", detail: "Cible : 4/10. Garde les mouvements souples.", minutes: 2},
  {title: "3 min de récupération facile", detail: "Cible : 2/10. Relâche les épaules.", minutes: 3}
]).flat();

test("twelve pairs with identical instructions render in one group and still time every interval", () => {
  const groups = groupIntervals(cycles);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 12);
  assert.deepEqual(groups[0].steps.map(step => [step.title, step.minutes, step.effort]), [
    ["Pédalage fluide", 2, "4/10"], ["Récupération facile", 3, "2/10"]
  ]);
  const session = {duration: 60, segments: [{role: "main", minutes: 60, blocks: cycles}]};
  const html = renderWorkout(session);
  assert.equal((html.match(/class="interval-row"/g) || []).length, 2);
  assert.equal((html.match(/Garde les mouvements souples/g) || []).length, 1);
  const timer = workoutTimeline(session);
  assert.equal(timer.length, 24);
  assert.equal(timer.at(-1).repeat, 12);
  assert.equal(timer.reduce((sum, step) => sum + step.seconds, 0), 3600);
});

test("a different exercise keeps its own instruction and order", () => {
  const mixed = cycles.map(block => ({...block}));
  mixed[8].detail = "Adapte cet effort à un terrain différent.";
  const groups = groupIntervals(mixed);
  const labels = groups.flatMap(group => Array.from({length: group.count}, () => group.steps.map(step => step.detail)).flat());
  assert.deepEqual(labels, mixed.map(block => block.detail));
});

test("a compact sprint block keeps eight-second efforts and exposes them on the closed card", () => {
  const session={duration:35,mainSummary:"4 × 8 s rapides · 3 min très faciles entre les efforts",segments:[
    {role:"warmup",minutes:12,instruction:"Progressif."},
    {role:"main",minutes:18,blocks:[{title:"Accélération rapide",detail:"Segment dégagé.",seconds:8,minutes:572/60,repetitions:4,effort:"8 à 9/10",recoverySeconds:180,recoveryTitle:"Très facile",recoveryEffort:"2/10",recoveryAfterLast:false},{title:"Endurance facile",detail:"Roule tranquillement.",seconds:508,minutes:508/60,effort:"3/10"}]},
    {role:"cooldown",minutes:5,instruction:"Très facile."}
  ]};
  assert.equal(workoutMainSummary(session),"4 × 8 s rapides · 3 min très faciles entre les efforts");
  const timeline=workoutTimeline(session);
  assert.equal(timeline.filter(step=>step.title==="Accélération rapide").length,4);
  assert.equal(timeline.filter(step=>step.title==="Très facile").length,3);
  assert.equal(timeline.reduce((sum,step)=>sum+step.seconds,0),35*60);
  const html=renderWorkout(session);
  assert.match(html,/8 s/);
  assert.match(html,/3 min/);
});

test("timer advances through elapsed phases after a delayed tick", () => {
  const intervals = [5, 7, 9].map(seconds => ({seconds}));
  const running = {status: "running", index: 0, endsAt: 5000, remaining: 5000};
  const middle = advanceTimer(running, intervals, 12500);
  assert.equal(middle.index, 2);
  assert.equal(middle.remaining, 8500);
  assert.equal(advanceTimer(running, intervals, 21000).status, "done");
  const paused = {...running, status: "paused"};
  assert.deepEqual(advanceTimer(paused, intervals, 50000), paused);
});

test("dates in Paris and weighted speed feed the comparison and iCalendar export", () => {
  const rides = [
    {date: "2026-11-23T22:30:00Z", duration: 30, distance: 10, discipline: "route"},
    {date: "2026-11-23T23:30:00Z", duration: 90, distance: 21, discipline: "route"},
    {date: "2026-11-24T15:00:00Z", duration: 30, distance: 19, discipline: "vtt"}
  ];
  const a = {start: "2026-11-23", end: "2026-11-23"};
  const b = {start: "2026-11-24", end: "2026-11-24"};
  assert.deepEqual(comparePeriods(rides, a, b, "route").map(stats => stats.speed), [20, 14]);
  assert.deepEqual(comparePeriods(rides, a, b).map(stats => stats.speed), [20, 20]);
  assert.equal(comparePeriods(rides, {...a, start: "2026-11-26"}, b), null);
  assert.equal(weekStart("2026-11-22"), "2026-11-16");
  const files = exportCalendar([{id: "cadencio-test", title: "Souplesse, puis récupération", duration: 42}], {"cadencio-test":"2026-11-23"}, new Date("2026-11-22T12:00:00Z"));
  assert.match(files, /DTSTART;VALUE=DATE:20261123\r\nDTEND;VALUE=DATE:20261124/);
  assert.ok(files.includes("SUMMARY:Souplesse\\, puis récupération"));
});
