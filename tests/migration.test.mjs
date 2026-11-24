import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {localDatabase} from "../scripts/local-db.mjs";
import {createHandler} from "../server/index.js";

test("a V15 database retains account, profile, plan, goals, calendar and activities across V16 restarts",async()=>{
  const folder=mkdtempSync(join(tmpdir(),"cadencio-migration-"));
  const file=join(folder,"cadencio.sqlite");
  try {
    const old=new DatabaseSync(file);
    for (const migration of ["0000_cadencio.sql","0001_checkout.sql","0002_training_calendar.sql"]) {
      old.exec(readFileSync(new URL("../drizzle/"+migration,import.meta.url),"utf8"));
    }
    old.exec("PRAGMA user_version=3");
    old.prepare("INSERT INTO users (id,provider,subject,email,created_at) VALUES (?,?,?,?,?)").run("old-id","sites","old-subject","v15@example.test",1);
    const session={id:"ride1",kind:"ride",title:"Sortie facile",duration:40};
    const profile={name:"Lou",onboardingComplete:true,frequency:2};
    const plan={id:"legacy-plan",weeks:[{weekNumber:1,sessions:[session]}]};
    const goal={id:"legacy-goal",type:"activities",targetValue:3,title:"Mes sorties"};
    const activity={id:"existing",date:"2026-09-20T12:00:00Z",distance:10,duration:30};
    old.prepare("INSERT INTO training_accounts (user_id,profile,active_plan,archived_plans,activities,goals,scheduled_sessions,free_plan_used,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run("old-id",JSON.stringify(profile),JSON.stringify(plan),JSON.stringify([{...plan,id:"archive"}]),JSON.stringify([activity]),JSON.stringify([goal]),JSON.stringify({ride1:"2026-11-23"}),1,9,1);
    old.close();
    for(let restart=0;restart<2;restart++){
      const DB=localDatabase(file);
      const env={DB,AUTH_MODE:"sites",PREMIUM_PREVIEW:"1"};
      const request=new Request("https://app.example.test/api/account",{headers:{"oai-authenticated-user-id":"old-subject","oai-authenticated-user-email":"v15@example.test"}});
      const response=await createHandler(()=>null)(request,env);
      const a=await response.json();
      assert.equal(response.status,200);
      assert.equal(a.user.id,"old-id");assert.equal(a.revision,9);assert.equal(a.data.profile.name,"Lou");
      assert.equal(a.data.plan.id,"legacy-plan");assert.equal(a.data.planArchives[0].id,"archive");
      assert.deepEqual(a.data.completed,[activity]);assert.deepEqual(a.data.goals,[goal]);
      assert.equal(a.data.schedule.ride1,"2026-11-23");assert.equal(a.data.freePlanUsed,true);
      assert.equal(a.data.premium,false);assert.equal(a.premiumPreview,false);assert.equal(a.previewAvailable,true);
      DB.close();
    }
  } finally {rmSync(folder,{recursive:true,force:true});}
});
