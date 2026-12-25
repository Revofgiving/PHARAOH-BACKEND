"use strict";
const crypto = require('node:crypto');
const SUPERADMIN = 'SUPERADMIN';
const STAFF = 'STAFF-PHARAOH';
const HEX64 = /^[a-f0-9]{64}$/;
const STAFF_KEY = /^[A-Za-z0-9]{20}$/;
const digest = value => crypto.createHash('sha256').update(value, 'utf8').digest();
const equal = (a,b) => crypto.timingSafeEqual(a,b);

function staffConfigError(env = process.env) {
  const value = env.STAFF_ADMIN_KEY_SHA256;
  if (!value) return null; // Optional until explicitly provisioned: STAFF denied.
  if (typeof value !== 'string' || value.length !== 64 || !HEX64.test(value)) return 'STAFF_ADMIN_KEY_SHA256_INVALID';
  if (env.ADMIN_API_KEY && equal(digest(env.ADMIN_API_KEY),Buffer.from(value,'hex')))
    return 'STAFF_ADMIN_KEY_MUST_DIFFER_FROM_SUPERADMIN';
  return null;
}

function authenticate(provided, env = process.env) {
  const superKey = env.ADMIN_API_KEY;
  if (typeof superKey !== 'string' || !superKey) return { status: 503 };
  if (typeof provided !== 'string' || !provided || Buffer.byteLength(provided,'utf8') > 1024)
    return { status: 401 };
  const supplied = digest(provided);
  const superMatch = equal(supplied, digest(superKey));
  const staffHash = env.STAFF_ADMIN_KEY_SHA256;
  const validStaff = !!staffHash && !staffConfigError(env);
  const staffMatch = validStaff && equal(supplied, Buffer.from(staffHash,'hex')) && provided.length === 20 && STAFF_KEY.test(provided);
  if (superMatch) return { status: 200, role: SUPERADMIN };
  if (staffMatch) return { status: 200, role: STAFF };
  return { status: 401 };
}

// The allowed role is a server-side property of the registered route.
// Never trust query parameters, body role, X-Admin-Role or origin as identity.
function enforce(req,res,next,{allowStaff=false,securityLog=()=>{}}={}) {
  res.setHeader('Cache-Control','private, no-store');
  req.adminAuthenticated = false;
  delete req.adminRole;
  const auth = authenticate(req.headers?.['x-admin-key']);
  if (auth.status === 503) {
    securityLog('ADMIN_NO_KEY_CONFIGURED','Servizio amministrativo non configurato',req.ip);
    return res.status(503).json({success:false,error:'Servizio amministrativo non configurato'});
  }
  if (auth.status !== 200) {
    securityLog('ADMIN_UNAUTHORIZED','Tentativo accesso admin con chiave errata',req.ip);
    return res.status(401).json({success:false,error:'Non autorizzato'});
  }
  req.adminAuthenticated = true;
  req.adminRole = auth.role;
  if (auth.role !== SUPERADMIN && !allowStaff) {
    securityLog('ADMIN_FORBIDDEN','Operazione riservata a SUPERADMIN; ruolo STAFF-PHARAOH',req.ip);
    return res.status(403).json({success:false,code:'ADMIN_ROLE_FORBIDDEN',error:'Operazione riservata a SUPERADMIN'});
  }
  return next();
}
module.exports={SUPERADMIN,STAFF,authenticate,staffConfigError,enforce};
