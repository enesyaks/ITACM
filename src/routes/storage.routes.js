const router=require('express').Router();
const {authenticate,requireRole,requirePermission}=require('../middleware/auth');
const {asyncHandler}=require('../utils/asyncHandler');
const health=require('../providers/postgres/storageHealth');
router.use(authenticate,requireRole('Owner','Admin'));
router.get('/',asyncHandler(async(req,res)=>{
  const data=await health.overview();
  if(req.user.role!=='Owner'&&data.scan)data.scan={...data.scan,orphans:[]};
  res.set('Cache-Control','no-store').json({success:true,data});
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
module.exports=router;
