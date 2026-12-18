import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {StdioServerTransport} from "@modelcontextprotocol/sdk/server/stdio.js";
import {z} from "zod";
import {plan} from "./planner";
import {GroupStore} from "./group";
const demo=new GroupStore();
const server=new McpServer({name:"fairslot-synthetic-planner",version:"0.1.0"});
server.registerTool("compare_slots",{
 description:"Compare eligible times in FairSlot's synthetic demo. Read-only: never accesses real accounts or writes proposals.",
 inputSchema:{request:z.string().max(240)},
 annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
},async ({request})=>{
 const result=plan(request,demo.snapshot());
 return {content:[{type:"text",text:JSON.stringify(result)}],structuredContent:result};
});
await server.connect(new StdioServerTransport());
