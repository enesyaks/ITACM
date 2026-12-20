const router=require('express').Router();
const {authenticate,requireRole,requirePermission}=require('../middleware/auth');
const {asyncHandler}=require('../utils/asyncHandler');
const health=require('../providers/postgres/storageHealth');
router.use(authenticate,requirePermission('storage','read'));
router.get('/',asyncHandler(async(req,res)=>{
  const data=await health.overview();
  if(req.user.role!=='Owner'&&data.scan)data.scan={...data.scan,orphans:[]};
  res.set('Cache-Control','no-store').json({success:true,data});
}));
const recovery=require('../providers/postgres/recovery');
router.get('/diagnostics',asyncHandler(async(req,res)=>{
  res.set('Cache-Control','no-store').json({success:true,data:await recovery.diagnostics()});
}));
router.use(requireRole('Owner'),requirePermission('settings','manage'));
router.post('/scan',asyncHandler(async(req,res)=>{
  await health.scan();
  res.json({success:true,data:true});
}));
router.put('/policy',asyncHandler(async(req,res)=>{
  await health.update(req.body,req.user.uid);
  res.json({success:true,data:true});
}));
const targets=require('../providers/postgres/backupTarget');
const backups=require('../providers/postgres/backupService');
const {HttpError}=require('../utils/httpError');
const {isLocalhostHostHeader}=require('../utils/setupAccess');
router.get('/backup',asyncHandler(async(req,res)=>{
  const data=await targets.view();
  data.running=backups.isRunning();
  if(!data.running&&data.last?.outcome==='running')data.last.outcome='failed';
  res.set('Cache-Control','no-store').json({success:true,data});
}));
let attempts=0,reset=0;
router.use('/backup',(req,res,next)=>{
  if(!req.secure&&!isLocalhostHostHeader(req))return next(HttpError.forbidden('backup.https'));
  if(Date.now()>reset){attempts=0;reset=Date.now()+60000;}
  if(++attempts>12)return next(HttpError.tooMany('backup.wait'));
  next();
});
router.post('/backup/test',asyncHandler(async(req,res)=>{
  await targets.configure(req.body,true);
  res.json({success:true,data:true});
}));
router.put('/backup',asyncHandler(async(req,res)=>{
  await targets.configure(req.body);
  res.json({success:true,data:true});
}));
router.post('/backup/run',asyncHandler(async(req,res)=>{
  if(!backups.startManual())throw HttpError.conflict('backup.wait');
  res.status(202).json({success:true,data:true});
}));


router.get('/recovery',asyncHandler(async(req,res)=>{
  res.set('Cache-Control','no-store').json({success:true,data:recovery.list()});
}));
router.get('/backup/remote',asyncHandler(async(req,res)=>{
  res.set('Cache-Control','no-store').json({success:true,data:await recovery.listRemote()});
}));
router.post('/backup/verify',asyncHandler(async(req,res)=>{
  res.set('Cache-Control','no-store').json({success:true,data:await recovery.prepare(req.body?.name,undefined,undefined,req.body?.revision)});
}));
router.post('/backup/package',asyncHandler(async(req,res)=>{
  const result=await recovery.prepare(req.body?.name,req.body?.digest??null,req.user.uid,req.body?.revision);
  const cleanup=()=>require('../providers/postgres/migrationService').cleanupExportArtifacts(result);
  if(res.destroyed)return cleanup();
  res.set('Cache-Control','no-store');
  res.download(result.archivePath,err=>{
    cleanup();
    if(err&&!res.headersSent&&!res.destroyed)res.sendStatus(500);
  });
}));

module.exports=router;
