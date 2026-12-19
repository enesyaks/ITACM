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
module.exports=router;
