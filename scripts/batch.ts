import {createClient} from "@supabase/supabase-js";
import {put} from "@vercel/blob";
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const slot=Number(process.env.SLOT);
if(!Number.isInteger(slot)||slot<1||slot>100) throw Error("Invalid slot");
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false,autoRefreshToken:false}});
const {data:p,error}=await db.from("social_agent_posts")
 .select("id,site_name,site_url,source_url,credit_name,hook,captions,sound")
 .eq("sound->>batch","ig-dec22").eq("sound->>slot",String(slot))
 .eq("status","rendering").is("reel_url",null).maybeSingle();
if(error) throw error;
if(!p) {console.log("Slot not awaiting capture");process.exit(0)}
const env={PATH:process.env.PATH,HOME:process.env.HOME,LANG:"C.UTF-8",SHOWCASE_WORKERS:"3"};
const candidates=[p,...p.sound.alternates];
let done=false;
for(const [index,c] of candidates.entries()){
 const dir=mkdtempSync(join(tmpdir(),"capture-"));
 try {
  const manifest=join(dir,"job.json");
  const fields={site_name:c.site_name,site_url:c.site_url,source_url:c.source_url,credit_name:c.credit_name,hook:c.hook,captions:c.captions};
  writeFileSync(manifest,JSON.stringify({id:p.id,business_name:c.site_name,site_url:c.site_url,accent_color:"#315cff",reel_hook:c.hook}));
  const args=["scripts/render-social-showcase.py",manifest,dir];
  const pre=spawnSync("python",args,{env:{...env,SHOWCASE_PREFLIGHT:"1"},timeout:240000});
  if(pre.status!==0){console.log("Site unavailable",index,pre.stderr?.toString().split("\n").at(-2)?.split(":")[0]);continue}
  const stats=JSON.parse(readFileSync(join(dir,"preflight.json"),"utf8"));
  const filled=stats.busy.filter((b:number,i:number)=>b>=.09&&stats.bars[i]<.42&&stats.blank[i]<.86).length;
  console.log("Variation and filled frames",stats.changed,filled);
  if(stats.changed<4||filled<4||stats.blank[0]>.96) continue;
  const render=spawnSync("python",args,{env,timeout:3900000,maxBuffer:4000000});
  if(render.status!==0){console.log("Capture failed",render.stderr?.toString().split("\n").at(-2)?.split(":")[0]);continue}
  const path=join(dir,"reel.mp4");
  const probe=spawnSync("ffprobe",["-v","error","-select_streams","v:0","-show_entries","stream=width,height,duration","-of","json",path]);
  const v=JSON.parse(probe.stdout.toString()).streams[0];
  if(v.width!==1080||v.height!==1920||!(Number(v.duration)>=5))continue;
  const poster=join(dir,"cover.jpg");
  if(spawnSync("ffmpeg",["-v","error","-ss","1","-i",path,"-frames:v","1","-q:v","2",poster]).status!==0)throw Error("Poster failed");
  async function upload(file:string,contentType:string){
    return (await put("social-batch/"+p.id+"/"+file,readFileSync(join(dir,file)),{access:"public",contentType,addRandomSuffix:true})).url;
  }
  const reel_url=await upload("reel.mp4","video/mp4"),cover_url=await upload("cover.jpg","image/jpeg");
  // A rendered master is never an approval. Audio clearance is a separate step.
  const result=await db.from("social_agent_posts").update({...fields,reel_url,cover_url,
   sound:{batch:p.sound.batch,slot,audioReady:false,choice:index},updated_at:new Date().toISOString(),error:null})
   .eq("id",p.id).eq("status","rendering").is("reel_url",null).select("id").single();
  if(result.error)throw Error("Could not save master");
  done=true;console.log("Validated master",slot,index,v.duration);break;
 } finally {rmSync(dir,{recursive:true,force:true})}
}
if(!done){
 await db.from("social_agent_posts").update({error:"No usable capture. Replace site before scheduling."}).eq("id",p.id).eq("status","rendering").is("reel_url",null);
 throw Error("No usable capture");
}
