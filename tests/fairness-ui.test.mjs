import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {TradeoffComparison,compareOutcome,fromBoardSlot} from "../dist/fairness-ui.mjs";
import {GroupStore} from "../dist/group.mjs";
import {plan} from "../dist/planner.mjs";
const render=(baseline,options)=>renderToStaticMarkup(React.createElement(TradeoffComparison,{
 id:"test-compare",baseline:{label:"Earliest eligible",slot:baseline},options,context:"Only eligible slots"
}));
const state=new GroupStore().snapshot();
const first=fromBoardSlot(state.slots.find(s=>s.id===state.first));
const fair=fromBoardSlot(state.slots.find(s=>s.id===state.recommendation));

test("current ledger projection compares real board scores without changing its ranking",()=>{
 assert.equal(first.id,"tue");assert.equal(fair.id,"thu");
 assert.deepEqual(compareOutcome(fair,first),{highestBurden:-1,addedBurden:0,available:0,delayMinutes:2880});
 const html=render(first,[{label:"Ledger pick",slot:fair}]);
 assert.match(html,/48 h later/);assert.match(html,/Highest individual burden/);
 assert.match(html,/New inconvenience points/);assert.match(html,/Members available/);
 assert.match(html,/not confirmed attendance/);assert.match(html,/\(-1\)/);
 assert(!html.includes("m01")&&!html.includes("m05"));
});
test("cost trade-off, attendance reduction, ties and DST use explicit differences",()=>{
 const later={...fair,addedBurden:first.addedBurden+4,available:first.available-2};
 const html=render(first,[{label:"Ledger pick",slot:later}]);
 assert.match(html,/Lower worst individual burden, but more new inconvenience overall/);
 assert.match(html,/\(\+4\)/);assert.match(html,/\(-2\)/);
 const same=render(first,[{label:"Ledger pick",slot:first}]);
 assert.match(same,/Ledger pick is also the earliest option/);
 assert.equal((same.match(/class="tradeoff-card"/g)||[]).length,1);
 const hard={...fair,start:"2027-03-28T01:30:00Z"};
 const before={...first,start:"2027-03-28T00:00:00Z"};
 assert.equal(compareOutcome(hard,before).delayMinutes,90);
 assert.match(render(before,[{label:"Option 1",slot:hard}]),/1 h 30 min later/);
});
test("planner compares within filtered slots even when a preferred day overrides fairness",()=>{
 const result=plan("Prefer Tuesday, not Wednesday",state);
 assert.equal(result.kind,"shortlist");
 assert.equal(result.earliestBaseline.id,"tue");
 assert.equal(result.options[0].id,"tue");
 const html=render(result.earliestBaseline,result.options.map((slot,i)=>({label:"Option "+(i+1),slot})));
 assert.match(html,/Option 1 is also the earliest option/);
 assert.match(html,/Option 2/);
});

test("comparison exposes only explicit eligible shortlist actions and places ranked options first",()=>{
 const html=renderToStaticMarkup(React.createElement(TradeoffComparison,{
  id:"test-choose",baseline:{label:"Earliest eligible",slot:first},context:"Compare",
  options:[{label:"Option 1",slot:fair,action:"Open vote for option 1"}],onChoose:()=>{}
 }));
 assert.match(html,/Open vote for option 1/);
 assert.equal((html.match(/<button/g)||[]).length,1);
 assert(html.indexOf("Option 1")<html.indexOf("Earliest eligible"));
 const noAction=render(first,[{label:"Option 1",slot:fair,action:"Open vote for option 1"}]);
 assert(!noAction.includes("<button"));
});