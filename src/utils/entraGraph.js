'use strict';
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { HttpError } = require('./httpError');
const graph = 'https://graph.microsoft.com/v1.0/';
const fields =
  'id,displayName,givenName,surname,mail,userPrincipalName,department,jobTitle,companyName,officeLocation,accountEnabled,userType';
const guid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const authority = (c) => 'https://login.microsoftonline.com/' + c.tenant;
const tokenUrl = (c) => authority(c) + '/oauth2/v2.0/token';
function certificate(c) {
  try {
    const cert = new crypto.X509Certificate(c.cert);
    const key = crypto.createPrivateKey(c.clientSecret);
    if (
      !cert.checkPrivateKey(key) ||
      key.asymmetricKeyType !== 'rsa' ||
      key.asymmetricKeyDetails.modulusLength < 2048 ||
      Date.parse(cert.validTo) <= Date.now() ||
      Date.parse(cert.validFrom) > Date.now()
    )
      throw Error();
    return { key, thumb: crypto.createHash('sha256').update(cert.raw).digest('base64url') };
  } catch {
    throw HttpError.badRequest('Invalid or expired RSA certificate / private key');
  }
}
async function token(c) {
  const body = new URLSearchParams({
    client_id: c.clientId,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  if (c.cert) {
    const { key, thumb } = certificate(c);
    body.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
    body.set(
      'client_assertion',
      jwt.sign({ sub: c.clientId, iss: c.clientId, aud: tokenUrl(c), jti: crypto.randomUUID() }, key, {
        algorithm: 'PS256',
        header: { 'x5t#S256': thumb },
        expiresIn: 300,
        notBefore: 0,
      }),
    );
  } else body.set('client_secret', c.clientSecret);
  const res = await fetch(tokenUrl(c), {
    method: 'POST',
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw HttpError.badGateway('Microsoft token HTTP ' + res.status);
  const data = await res.json();
  if (!data.access_token) throw HttpError.badGateway('Missing Graph token');
  return data.access_token;
}
async function read(access, url, options = {}, attempt = 0) {
  if (
    typeof url !== 'string' ||
    !url.startsWith(graph) ||
    new URL(url).origin !== 'https://graph.microsoft.com'
  )
    throw HttpError.badRequest('Invalid Graph URL');
  const res = await fetch(url, {
    ...options,
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json',
      ...(url.startsWith(graph+'groups/')?{ConsistencyLevel:'eventual'}:{}) },
    signal: AbortSignal.timeout(30000),
  });
  if ([429, 503].includes(res.status) && attempt < 2) {
    await new Promise((r) => setTimeout(r, 1000 * Math.min(30, Number(res.headers.get('retry-after')) || 2)));
    return read(access, url, options, attempt + 1);
  }
  if (!res.ok) {
    const e = HttpError.badGateway('Microsoft Graph HTTP ' + res.status);
    e.graphStatus = res.status;
    throw e;
  }
  return res;
}
async function pages(access, url, delta = false) {
  const rows = [];
  for (let i = 0; i < 2000; i++) {
    const data = await (await read(access, url)).json();
    if (!Array.isArray(data.value)) throw HttpError.badGateway('Invalid Graph response');
    rows.push(...data.value);
    url = data['@odata.nextLink'];
    if (!url) {
      const cursor = data['@odata.deltaLink'];
      if (delta && !cursor?.startsWith(graph + 'users/delta'))
        throw HttpError.badGateway('Incomplete Graph delta');
      return { rows, cursor };
    }
  }
  throw HttpError.badGateway('Graph page limit');
}
async function load(c, probe = false) {
  const access = await token(c);
  const groups = new Map();
  for (const rule of c.rules) {
    const result = await pages(access, graph + 'groups/' + rule.id + '/members/microsoft.graph.user?$select=id&$count=true');
    for (const m of result.rows) if (!groups.has(m.id)) groups.set(m.id, rule.role);
  }
  let skus = [],
    assignments = new Map();
  if (c.licenses) {
    const inventory = await pages(
      access,
      graph + 'subscribedSkus?$select=skuId,skuPartNumber,consumedUnits,prepaidUnits',
    );
    skus = inventory.rows.map((s) => ({
      id: s.skuId,
      name: s.skuPartNumber,
      total: s.prepaidUnits?.enabled,
      used: s.consumedUnits,
    }));
    if (skus.some((s) => !guid(s.id) || !s.name || !Number.isInteger(s.total) || !Number.isInteger(s.used)))
      throw HttpError.badGateway('Incomplete Microsoft 365 inventory');
    const users = probe ? { rows: [] } : await pages(access, graph + 'users?$select=id,assignedLicenses');
    for (const u of users.rows) {
      if (!Array.isArray(u.assignedLicenses)) throw HttpError.badGateway('Check User.Read.All');
      assignments.set(
        u.id,
        u.assignedLicenses.map((a) => a.skuId),
      );
    }
  }
  const first = graph + 'users/delta?$select=' + fields;
  let full = !c.cursor,
    result;
  if (probe) {
    const data = await (await read(access, graph + 'users?$top=1&$select=' + fields)).json();
    if (!data.value?.[0]?.id || typeof data.value[0].accountEnabled !== 'boolean')
      throw HttpError.badGateway('Check User.Read.All');
    if (c.photos) await photo(access, data.value[0].id);
    return { ok: true, groups: c.rules.length, photos: c.photos };
  }
  try {
    result = await pages(access, c.cursor || first, true);
  } catch (e) {
    if (!c.cursor || e.graphStatus !== 410) throw e;
    full = true;
    result = await pages(access, first, true);
  }
  return { ...result, full, groups, access, skus, assignments };
}
// A manager change need not modify the user's scalar fields. Refresh links separately.
async function managers(access, ids) {
  const links = new Map();
  for (let i = 0; i < ids.length; i += 20) {
    const requests = ids
      .slice(i, i + 20)
      .map((id) => ({ id, method: 'GET', url: '/users/' + id + '/manager?$select=id' }));
    const r = await (
      await read(access, graph + '$batch', { method: 'POST', body: JSON.stringify({ requests }) })
    ).json();
    for (const x of r.responses || []) {
      if (x.status === 404) links.set(x.id, null);
      else if (x.status === 200 && guid(x.body?.id)) links.set(x.id, x.body.id);
      else throw HttpError.badGateway('Graph manager HTTP ' + x.status);
    }
    if (requests.some((x) => !links.has(x.id))) throw HttpError.badGateway('Incomplete manager batch');
  }
  return links;
}
async function photo(access, id) {
  try {
    const res = await read(access, graph + 'users/' + id + '/photos/96x96/$value');
    const b = Buffer.from(await res.arrayBuffer());
    if (b.length > 131072 || b[0] !== 255 || b[1] !== 216)
      throw HttpError.badGateway('Invalid profile image');
    return b;
  } catch (e) {
    if (e.graphStatus === 404) return null;
    throw e;
  }
}
module.exports = { guid, authority, certificate, load, managers, photo };
