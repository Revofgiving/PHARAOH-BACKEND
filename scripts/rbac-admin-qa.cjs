'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const http = require('node:http');
const root = path.resolve(process.argv[2] || path.join(__dirname,'..'));
// Test credentials are ephemeral and never printed. Never load .env or api-server.
process.env.NODE_ENV='test';
const superKey = crypto.randomBytes(32).toString('hex');
const staffAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const staffKey = Array.from({length:20},()=>staffAlphabet[crypto.randomInt(staffAlphabet.length)]).join('');
const digest = value=>crypto.createHash('sha256').update(value,'utf8').digest('hex');
const staffHash = digest(staffKey);
process.env.ADMIN_API_KEY = superKey;
process.env.STAFF_ADMIN_KEY_SHA256 = staffHash;
const originalLoad=Module._load;
const noOp=(_req,_res,next)=>next();
const multer=()=>({single:()=>noOp}); multer.memoryStorage=()=>({});
// Offline test: only dependencies for registering the real route handlers
// and emitting logs are mocked. No production service, no DB, no Telegram.
Module._load=function(request,parent,isMain){
  if(request==='helmet'||request==='express-rate-limit')return ()=>noOp;
  if(request==='multer')return multer;
  if(request==='./alert-manager')return {alertAdminUnauthorized:()=>{},alertRateLimit:()=>{},sendAlert:()=>{}};
  if(request==='./pg-connection-manager')return new Proxy({}, {get(){throw Error('Database access prohibited in this test');}});
  return originalLoad.call(this,request,parent,isMain);
};
const security=require(path.join(root,'security-manager.js'));
const auth=require(path.join(root,'admin-role-auth.js'));
const {registerAdminRoutes}=require(path.join(root,'admin-routes.js'));
const {registerEconomicAdmin}=require(path.join(root,'economic-admin.js'));
const routes=[];
const app=new Proxy({}, {get:(_,method)=>(route,...handlers)=>routes.push({method:method.toUpperCase(),route,handlers})});
registerAdminRoutes({app,pg:null,security});
registerEconomicAdmin(app,security);
// Keep the alert and DB stubs active until all tests finish.
const originalFetch=globalThis.fetch;
globalThis.fetch=(input,options)=>{
 const url=new URL(typeof input==='string'?input:input.url);
 if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw Error('External requests forbidden in RBAC test');
 return originalFetch(input,options);
};
test.after(()=>{Module._load=originalLoad;globalThis.fetch=originalFetch;});
const approved=new Set([
 'GET /api/admin/auth/verify','GET /api/admin/dashboard','GET /api/admin/partecipanti','GET /api/admin/partecipanti/:wallet',
 'GET /api/admin/posizioni-tavole','GET /api/admin/posizioni-tavole/:numero','GET /api/admin/doni','GET /api/admin/doni/:id',
 'GET /api/admin/testimonianze','POST /api/admin/testimonianze/:id/update','POST /api/admin/testimonianze/:id/delete-image',
 'GET /api/admin/comunicazioni','POST /api/admin/comunicazioni/upsert','POST /api/admin/comunicazioni/:id/delete',
 'POST /api/admin/risorse/upload','GET /api/admin/risorse','POST /api/admin/risorse/upsert','POST /api/admin/risorse/:id/delete',
 'GET /api/admin/eventi','POST /api/admin/eventi/upsert','POST /api/admin/eventi/:id/delete','GET /api/admin/meta/options'
]);
// api-server is not loaded because it starts the production application.
// Review exact route declarations and exercise their real named middleware.
const apiSrc=fs.readFileSync(path.join(root,'api-server.js'),'utf8');
const criticalNonAdmin=new Set(['/api/sistema/init','/api/donazione/entrata','/api/donazione/pharaoh']);
const inline=Array.from(apiSrc.matchAll(/app\.(get|post|put|patch|delete)\(\s*'([^']+)'\s*,\s*((?:security\.\w+\s*,\s*)*)/g));
for(const [,method,route,stack] of inline){
 if(!route.startsWith('/api/admin/')&&!criticalNonAdmin.has(route))continue;
 assert.match(stack,/security\.requireAdminKey\s*,/,`Missing protection: ${method} ${route}`);
 assert.doesNotMatch(stack,/requireStaffOrSuperadmin/,`Unapproved STAFF route ${route}`);
 routes.push({method:method.toUpperCase(),route,handlers:[security.requireAdminKey]});
}
assert.equal(criticalNonAdmin.size, routes.filter(r=>criticalNonAdmin.has(r.route)).length);
const protectedRoutes=routes.filter(r=>r.route.startsWith('/api/admin/')||criticalNonAdmin.has(r.route));
const routeKey=r=>`${r.method} ${r.route}`;
assert.equal(new Set(protectedRoutes.map(routeKey)).size,protectedRoutes.length);
assert.deepEqual(new Set(protectedRoutes.filter(r=>r.handlers[0]===security.requireStaffOrSuperadmin).map(routeKey)),approved);
for(const r of protectedRoutes)assert.equal(r.handlers[0],approved.has(routeKey(r))?security.requireStaffOrSuperadmin:security.requireAdminKey,routeKey(r));

function runMiddleware(fn,{key,query={},headers={},body={},adminRole}={}){
 const req={headers:{...headers,...(key===undefined?{}:{'x-admin-key':key})},query,body,adminRole};
 const result={status:200,body:null,passed:false,headers:{}};
 const res={setHeader(k,v){result.headers[k]=v;},status(n){result.status=n;return this;},json(data){result.body=data;return this;}};
 fn(req,res,()=>{result.passed=true;});
 return {...result,role:req.adminRole,authenticated:req.adminAuthenticated};
}

test('credentials are independent, hash itself is not a credential, absent and malformed configuration fail closed',()=>{
 assert.deepEqual(auth.authenticate(superKey),{status:200,role:'SUPERADMIN'});
 assert.deepEqual(auth.authenticate(staffKey),{status:200,role:'STAFF-PHARAOH'});
 for(const val of [undefined,'',staffHash,'bad',[staffKey],`${staffKey}, ${superKey}`,` ${staffKey}`])assert.equal(auth.authenticate(val).status,401);
 for(const val of [undefined,'bad',digest(superKey)]){
   const env={ADMIN_API_KEY:superKey,STAFF_ADMIN_KEY_SHA256:val};
   assert.equal(auth.authenticate(staffKey,env).status,401);
   assert.equal(auth.authenticate(superKey,env).role,'SUPERADMIN');
 }
 assert.equal(auth.staffConfigError({ADMIN_API_KEY:superKey,STAFF_ADMIN_KEY_SHA256:digest(superKey)}),'STAFF_ADMIN_KEY_MUST_DIFFER_FROM_SUPERADMIN');
 assert.equal(auth.authenticate(staffKey,{STAFF_ADMIN_KEY_SHA256:staffHash}).status,503);
});
test('STAFF accepts exactly 20 case-sensitive ASCII alphanumeric characters; hash remains strict hex64',()=>{
 const fixture='aB3dE5fG7hJ9kL2mN4pQ';
 const envFor=key=>({ADMIN_API_KEY:superKey,STAFF_ADMIN_KEY_SHA256:digest(key)});
 assert.equal(fixture.length,20);
 assert.deepEqual(auth.authenticate(fixture,envFor(fixture)),{status:200,role:'STAFF-PHARAOH'});
 assert.equal(auth.authenticate(fixture.toLowerCase(),envFor(fixture)).status,401);
 for(const val of [fixture.slice(1),fixture+'A','a'.repeat(64),fixture.slice(1)+'!',fixture.slice(1)+'é',fixture+'\n',' '+fixture.slice(1),fixture.slice(1)+' ',fixture.slice(1)+'\t']){
   assert.equal(auth.authenticate(val,envFor(val)).status,401,'invalid STAFF format accepted');
 }
 for(const val of [digest(fixture)+'\n',digest(fixture).toUpperCase(),digest(fixture).slice(1),fixture]){
   assert.equal(auth.staffConfigError({ADMIN_API_KEY:superKey,STAFF_ADMIN_KEY_SHA256:val}),'STAFF_ADMIN_KEY_SHA256_INVALID');
   assert.equal(auth.authenticate(fixture,{ADMIN_API_KEY:superKey,STAFF_ADMIN_KEY_SHA256:val}).status,401);
 }
 assert.equal(auth.authenticate(digest(fixture),envFor(fixture)).status,401);
 assert.equal(auth.authenticate(superKey,envFor(fixture)).role,'SUPERADMIN');
});
test('each registered protected route has correct middleware, all roles and denied requests checked',()=>{
 let staffAllowed=0,staffDenied=0;
 for(const route of protectedRoutes){
  const fn=route.handlers[0], name=routeKey(route), permit=approved.has(name);
  const superResult=runMiddleware(fn,{key:superKey}); assert.equal(superResult.passed,true,name);assert.equal(superResult.role,'SUPERADMIN',name);
  const staffResult=runMiddleware(fn,{key:staffKey,headers:{'x-admin-role':'SUPERADMIN'},body:{role:'SUPERADMIN'}});
  assert.equal(staffResult.status,permit?200:403,name);assert.equal(staffResult.passed,permit,name);
  assert.equal(staffResult.role,'STAFF-PHARAOH',name);
  if(permit)staffAllowed++;else staffDenied++;
  const bad=runMiddleware(fn,{key:'INVALID'});assert.equal(bad.status,401,name);assert.equal(bad.passed,false,name);
  const none=runMiddleware(fn,{query:{admin_key:superKey},headers:{'x-admin-role':'SUPERADMIN'},adminRole:'SUPERADMIN'});assert.equal(none.status,401,name);assert.equal(none.passed,false,name);
  assert.equal(none.role,undefined,name);assert.equal(none.headers['Cache-Control'],'private, no-store',name);
 }
 assert.equal(staffAllowed,22); console.log(`PASS ROUTES: ${protectedRoutes.length} protected; ${staffAllowed} shared; ${staffDenied} SUPERADMIN-only`);
});
test('real authorization middleware and login handler over local HTTP, no economic handlers executed',async()=>{
 const login=protectedRoutes.find(r=>routeKey(r)==='GET /api/admin/auth/verify');
 const deny=protectedRoutes.find(r=>routeKey(r)==='POST /api/admin/donazioni/blocca');
 const allowed=protectedRoutes.find(r=>routeKey(r)==='POST /api/admin/comunicazioni/upsert');
 let allowedCalls=0,forbiddenCalls=0;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1'); const method=req.method;
  const route=[login,deny,allowed].find(r=>r.route===url.pathname&&r.method===method);
  if(!route){res.writeHead(404);res.end();return;}
  const input={headers:req.headers,query:Object.fromEntries(url.searchParams),method,path:url.pathname,ip:'127.0.0.1'};
  const output={setHeader:(k,v)=>res.setHeader(k,v),status(n){res.statusCode=n;return this;},json(data){res.setHeader('content-type','application/json');res.end(JSON.stringify(data));return this;}};
  route.handlers[0](input,output,()=>{
    if(route===login)return route.handlers[1](input,output);
    if(route===deny)forbiddenCalls++;else allowedCalls++;
    output.json({success:true,role:input.adminRole,simulated:true});
  });
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const base=`http://127.0.0.1:${server.address().port}`;
  async function call(p,key,method='GET',role='SUPERADMIN'){
   const response=await fetch(base+p,{method,headers:{'x-admin-role':role,...(key?{'x-admin-key':key}:{})}});
   return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
  }
  for(const [key,role] of [[superKey,'SUPERADMIN'],[staffKey,'STAFF-PHARAOH']]){const result=await call(login.route,key);assert.equal(result.status,200);assert.deepEqual(result.body,{success:true,authorized:true,role});assert.equal(result.cache,'private, no-store');}
  assert.equal((await call(login.route+'?admin_key='+superKey,null)).status,401);
  assert.equal((await call(deny.route,staffKey,'POST')).status,403);assert.equal(forbiddenCalls,0);
  assert.equal((await call(deny.route,superKey,'POST')).status,200);assert.equal(forbiddenCalls,1);
  assert.equal((await call(allowed.route,staffKey,'POST')).status,200);assert.equal(allowedCalls,1);
 } finally {await new Promise(resolve=>server.close(resolve));}
});
