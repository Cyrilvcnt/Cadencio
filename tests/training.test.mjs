import assert from "node:assert/strict";
import test from "node:test";
import {createProgram, parisDate, refreshProgram, rideComparison} from "../training.js";

const now = new Date("2026-11-21T17:30:00Z");
const profile = {
  discipline: "route", level: "regulier", duration: 90, frequency: 3, goalMode: "target", targetType: "distance",
  targetValue: 120, timelineMode: "weeks", planWeeks: 4, referenceMinutes: 60, referenceSpeed: 24
};
const ride = (day, n, extra = {}) => ({
  id: "ride-" + n, date: day + "T12:00:00Z", createdAt: day + "T15:00:00Z",
  discipline: "route", terrain: "flat", conditions: "normal", distance: 24, duration: 60, feeling: "confortable", ...extra
});
const history = [ride("2026-11-12", 1), ride("2026-11-14", 2), ride("2026-11-17", 3)];

test("date in France, partial weeks, workout timing and no premature verdict before a first ride", () => {
  assert.equal(parisDate(new Date("2026-11-21T23:30:00Z")), "2026-11-22");
  const plan = createProgram({...profile, timelineMode: "date", deadlineDate: "2026-11-24"}, [], now);
  assert.equal(plan.goalDate, "2026-11-24");
  assert.equal(plan.weeks.length, 1);
  assert.equal(plan.weeks[0].endDate, "2026-11-23");
  assert.equal(plan.readiness.status, "unknown");
  assert.match(plan.readiness.text, /première sortie/i);
  for (const session of plan.weeks[0].sessions.filter(item => item.kind === "ride")) {
    assert.equal(session.segments.reduce((minutes, segment) => minutes + segment.minutes, 0), session.duration);
    for (const segment of session.segments.filter(segment => segment.blocks?.length)) {
      assert.equal(segment.blocks.reduce((minutes, block) => minutes + block.minutes, 0), segment.minutes);
    }
  }
});

test("pace requires three comparable rides and ignores a windy or different terrain ride", () => {
  const hard = ride("2026-11-21", 4, {distance: 20, feeling: "difficile"});
  assert.deepEqual(rideComparison(hard, history), {percent: -17, baseline: 24, count: 3});
  assert.equal(rideComparison(hard, history.slice(1)), null);
  assert.equal(rideComparison({...hard, conditions: "affected"}, history), null);
  assert.equal(rideComparison({...hard, terrain: "hilly"}, history), null);
});

test("fatigue reduces a future ride once and removal restores it", () => {
  const plan = createProgram(profile, history, now);
  const original = plan.weeks[0].sessions[0];
  const hard = ride("2026-11-21", 4, {distance: 20, feeling: "difficile"});
  const updated = refreshProgram(plan, [...history, hard], now);
  assert.equal(updated.feedback.signal, "effort_speed");
  assert.equal(updated.feedback.adjusted.id, original.id);
  assert.ok(updated.feedback.adjusted.after < original.duration);
  assert.equal(updated.weeks[0].sessions[0].segments.reduce((sum, segment) => sum + segment.minutes, 0), updated.feedback.adjusted.after);
  assert.equal(refreshProgram(updated, [...history, hard], now).feedback.adjusted.after, updated.feedback.adjusted.after);
  assert.equal(refreshProgram(updated, history, now).weeks[0].sessions[0].duration, original.duration);
});

test("an unusual breathing report lightens the next ride", () => {
  const plan = createProgram(profile, history, now);
  const report = ride("2026-11-21", 4, {breathing: "inhabituelle"});
  const updated = refreshProgram(plan, [...history, report], now);
  assert.equal(updated.feedback.signal, "breathing_unusual");
  assert.ok(updated.feedback.adjusted.after < updated.feedback.adjusted.before);
});

test("two comparable slower rides lower duration and two easy rides add up to five minutes", () => {
  const plan = createProgram(profile, history, now);
  const slower = [ride("2026-11-21", 4, {distance: 18}), ride("2026-11-22", 5, {distance: 18})];
  const later = new Date("2026-11-22T17:00:00Z");
  const lower = refreshProgram(plan, [...history, ...slower], later).feedback;
  assert.equal(lower.signal, "slow_twice");
  assert.ok(lower.adjusted.after < lower.adjusted.before);
  const easier = [ride("2026-11-21", 4, {feeling: "facile"}), ride("2026-11-22", 5, {feeling: "facile"})];
  const raised = refreshProgram(plan, [...history, ...easier], later).feedback;
  assert.equal(raised.signal, "easy_twice");
  assert.equal(raised.adjusted.after - raised.adjusted.before, 5);
});

test("a distance cap is achieved on a single ride, with a separate unknown state", () => {
  const targetProfile = {...profile, targetValue: 45, referenceSpeed: null};
  const plan = createProgram(targetProfile, [], now);
  assert.equal(plan.readiness.status, "unknown");
  const shortRides = [ride("2026-11-21", 4), ride("2026-11-21", 5)];
  assert.notEqual(refreshProgram(plan, shortRides, now).readiness.status, "done");
  assert.equal(refreshProgram(plan, [ride("2026-11-21", 6, {distance: 46, duration: 120})], now).readiness.status, "done");
  const expired = refreshProgram(plan, [], new Date("2027-01-03T12:00:00Z"));
  assert.equal(expired.readiness.status, "out");
});

test("a declared longest distance informs the plan without being mistaken for a completed ride", () => {
  const plan = createProgram({...profile, referenceDistance: 72}, [], now);
  assert.equal(plan.referenceDistance, 72);
  assert.equal(plan.readiness.status, "unknown");
  assert.match(plan.readiness.text, /72 km/);
});

test("multiple sensors and optional nutrition personalize long sessions", () => {
  const plan = createProgram({...profile, referenceMinutes: 90, equipment: ["cadence", "power"], nutritionEnabled: true}, [], now);
  const longRide = plan.weeks.flatMap(week => week.sessions).find(session => session.kind === "ride" && session.duration >= 75);
  assert.ok(longRide);
  assert.match(longRide.desc, /capteur de cadence/i);
  assert.match(longRide.desc, /puissance/i);
  assert.match(longRide.nutritionNote, /eau/i);
  const withoutNutrition = createProgram({...profile, referenceMinutes: 90, equipment: [], nutritionEnabled: false}, [], now)
    .weeks.flatMap(week => week.sessions).find(session => session.kind === "ride" && session.duration >= 75);
  assert.equal(withoutNutrition.nutritionNote, "");
});
