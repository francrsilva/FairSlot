import {build} from "esbuild";
import {copyFile, mkdir} from "node:fs/promises";
await mkdir("dist", {recursive:true});
await Promise.all([
  build({entryPoints:["src/server.ts"],bundle:true,format:"esm",platform:"node",target:"node18",packages:"external",outfile:"dist/server.mjs"}),
  build({entryPoints:["src/migrate-db.ts"],bundle:true,format:"esm",platform:"node",target:"node18",packages:"external",outfile:"dist/migrate-db.mjs"}),
  build({entryPoints:["src/pg-group.ts"],bundle:true,format:"esm",platform:"node",target:"node18",packages:"external",outfile:"dist/pg-group.mjs"}),
  build({entryPoints:["src/issue-invite.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/issue-invite.mjs"}),
  build({entryPoints:["src/identity.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/identity.mjs"}),
  build({entryPoints:["src/reminder-worker.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/reminder-worker.mjs"}),
  build({entryPoints:["src/model-interpreter.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/model-interpreter.mjs"}),
  build({entryPoints:["src/planner-trace.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/planner-trace.mjs"}),
  build({entryPoints:["src/planner.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/planner.mjs"}),
  build({entryPoints:["src/mcp.ts"],bundle:true,format:"esm",platform:"node",target:"node18",packages:"external",outfile:"dist/mcp.mjs"}),
  build({entryPoints:["src/calendar-export.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/calendar-export.mjs"}), build({entryPoints:["src/calendar.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/calendar.mjs"}),
  build({entryPoints:["src/alternatives.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/alternatives.mjs"}),
  build({entryPoints:["src/fairness-ui.tsx"],bundle:true,format:"esm",platform:"node",target:"node18",packages:"external",outfile:"dist/fairness-ui.mjs"}),
  build({entryPoints:["src/group.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/group.mjs"}),
  build({entryPoints:["src/domain.ts"],bundle:true,format:"esm",platform:"node",target:"node18",outfile:"dist/domain.mjs"}),
  build({entryPoints:["src/ui.tsx"],bundle:true,format:"esm",platform:"browser",target:"es2022",outfile:"dist/app.js",
    define:{"process.env.NODE_ENV": JSON.stringify("production")}}),
  copyFile("src/index.html","dist/index.html"),
  ...["manifest.webmanifest","fairslot-180.png","fairslot-192.png","fairslot-512.png"].map(name=>copyFile("src/"+name,"dist/"+name)),
  copyFile("src/style.css","dist/style.css"),copyFile("node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2","dist/fraunces.woff2"),copyFile("node_modules/@fontsource-variable/fraunces/LICENSE","dist/Fraunces-LICENSE.txt")
]);
