import {evaluate} from "./planner-eval.mjs";
const result=await evaluate();
console.log(JSON.stringify(result,null,2));
process.exitCode=result.total===result.passed?0:1;
