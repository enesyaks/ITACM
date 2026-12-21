-- Keep pending requests visible in the requester's history after requester is
-- cleared at decision time. Do not infer ownership for completed legacy rows.
UPDATE asset_loans l
SET review_log=jsonb_set(l.review_log,'{-1}',(l.review_log->-1) ||
    jsonb_build_object('actor',l.requester,'name',u.username,'due',l.due))
FROM users u
WHERE l.requester=u.id AND l.returned IS NULL AND l.requested IS NOT NULL
 AND l.review_log->-1->>'action'='extend' AND l.review_log->-1->>'actor' IS NULL;

-- Retarget only the existing matching reviewer alert, preserving read status.
UPDATE notifications n
SET type='approval',link='#/approvals?open=loan-'||l.id||'-'||jsonb_array_length(l.review_log)
FROM asset_loans l JOIN assets a ON a.id=l.asset_id
WHERE n.type='handover' AND n.link='#/assets?loans=1'
 AND l.returned IS NULL AND l.requested IS NOT NULL AND n.user_id<>l.requester
 AND n.body=a.asset_tag||' · '||l.requested::text AND l.review_log->-1->>'action'='extend'
 AND n.created_at BETWEEN (l.review_log->-1->>'at')::timestamptz - interval '1 minute'
                      AND (l.review_log->-1->>'at')::timestamptz + interval '1 minute';
