'use strict';
const pool=require('./pool');
const approvals=require('./approvalService');
const {HttpError}=require('../../utils/httpError');
const {normalizeSale}=require('../../utils/saleNote');

async function checkAvailable(client,asset){
  if(!['In Stock','Assigned'].includes(asset.status)||['Network','Server'].includes(asset.category))
    throw HttpError.conflict('This device is not available for sale');
  const pending=await client.query("SELECT 1 FROM approval_requests WHERE type IN ('asset_sale','asset_scrap') AND resource_ref=$1 AND status='pending'",[asset.id]);
  if(pending.rowCount)throw HttpError.conflict('Disposal approval already pending');
}
async function context(id,user){
  const {rows:[asset]}=await pool.query('SELECT * FROM assets WHERE id=$1',[id]);
  if(!asset)throw HttpError.notFound('Asset not found');
  await checkAvailable(pool,asset);
  const config=await approvals.getConfig();
  const policy=config.policy.asset_sale;
  const mandatory=!!(config.enabled&&Array.isArray(policy)&&policy.length);
  const levels=mandatory?policy:['manager'];
  const {rows:[me]}=await pool.query("SELECT id FROM employees WHERE lower(email)=lower($1) AND status='Active' LIMIT 1",[user.email]);
  const requester=me?.id||asset.current_employee_id;
  return {asset,requester,mandatory,levels};
}
async function options(id,user){
  const {asset,requester,mandatory,levels}=await context(id,user);
  const chain=await approvals.previewChain(requester,levels);
  return {mandatory,chain:chain.map(step=>step.approvers.join(' / ')).filter(Boolean),status:asset.status,holder:asset.current_employee_id};
}
async function submit(id,user,body){
  const {asset,requester,mandatory,levels}=await context(id,user);
  const mode=body.saleMode||(mandatory?'approval':'direct');
  if(!['approval','direct'].includes(mode))throw HttpError.badRequest('Invalid sale mode');
  if(mandatory&&mode==='direct')throw HttpError.forbidden('Approval required');
  if(body.saleSnapshot&&(body.saleSnapshot.holder!==asset.current_employee_id||body.saleSnapshot.status!==asset.status))
    throw HttpError.conflict('Device changed');
  const sale=normalizeSale({...body.sale,approvedBy:''});
  if(!sale?.price||!/^\d{1,12}(?:\.\d{1,2})? [A-Z]{3}$/.test(sale.price)||!sale.buyer)
    throw HttpError.badRequest('Buyer and valid sale price required');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(sale.saleDate)||!Number.isFinite(Date.parse(sale.saleDate))||
      new Date(sale.saleDate).toISOString().slice(0,10)!==sale.saleDate)throw HttpError.badRequest('Invalid sale date');
  if(Date.parse(sale.saleDate)>Date.now()+14*3600000)throw HttpError.badRequest('Future sale date');
  body.sale={...sale,date:sale.saleDate};
  body.saleSnapshot={status:asset.status,holder:asset.current_employee_id};
  if(mode==='direct')return null;
  const plan=await approvals.createRequest({type:'asset_sale',prepare:true,optionalSale:true,levels,
    requesterEmployeeId:requester,requesterName:user.username||user.email,resourceRef:id,
    summary:`${asset.asset_tag} · ${sale.buyer} · ${sale.price}`,
    payload:{assetId:id,sale:body.sale,saleSnapshot:{status:asset.status,holder:asset.current_employee_id,tag:asset.asset_tag,serial:asset.serial_number},
      itUser:{uid:user.uid,username:user.username,email:user.email}}});
  if(!plan.required)throw HttpError.conflict('No eligible manager found');
  const request=await pool.withTransaction(async client=>{
    const {rows:[now]}=await client.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE',[id]);
    if(!now||now.status!==asset.status||now.current_employee_id!==asset.current_employee_id)throw HttpError.conflict('Device changed');
    await checkAvailable(client,now);
    return plan.insert(client.query.bind(client));
  });
  await approvals.announceStep(request);
  return {pendingApproval:true,request};
}
module.exports={options,submit,checkAvailable};
