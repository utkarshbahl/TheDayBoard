// Behaviour guards (static, no prod): sign-in redirect, push auth, DB perms.
import { readFileSync } from 'node:fs';
const read=(f)=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const assert=(c,m)=>{ if(!c) throw new Error(m); };
assert(read('scripts/site-shell.js').includes('/signin'),'signed-out redirect to /signin');
const push=read('api/push.js');
assert(push.includes('401')&&push.includes('403'),'push rejects anon/non-staff');
assert(!push.includes('process.env'),'push env only via _env.js');
const mig=read('database/migrations/supabase-migration-lock-internal-functions-20261231.sql');
assert((mig.match(/revoke execute/g)||[]).length===5,'internal functions revoked');
assert(!read('scripts/config.js').includes('androidApp'),'android download removed');
console.log('behaviour tests passed');
