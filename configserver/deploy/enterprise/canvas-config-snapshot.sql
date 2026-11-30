CREATE SCHEMA IF NOT EXISTS canvas_config AUTHORIZATION sub2api;
CREATE OR REPLACE FUNCTION canvas_config.snapshot(p_group_ids bigint[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  result jsonb;
  sync_desc jsonb := '{}'::jsonb;
BEGIN
  BEGIN
    SELECT COALESCE((s.value::jsonb)->'imported_descriptions', '{}'::jsonb)
      INTO sync_desc
      FROM public.settings s
     WHERE s.key = 'video_relay_catalog_sync_state'
     LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    sync_desc := '{}'::jsonb;
  END;

  SELECT jsonb_build_object(
    'generatedAt', now(),
    'groups', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'platform',g.platform,'status',g.status) ORDER BY g.id) FROM public.groups g WHERE g.deleted_at IS NULL AND g.id = ANY(p_group_ids)),'[]'::jsonb),
    'accounts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'platform',a.platform,'status',a.status,'schedulable',a.schedulable,'groupId',ag.group_id,'priority',ag.priority,'modelMapping',COALESCE(a.credentials->'model_mapping','{}'::jsonb)) ORDER BY ag.priority, a.id) FROM public.accounts a JOIN public.account_groups ag ON ag.account_id=a.id WHERE a.deleted_at IS NULL AND ag.group_id = ANY(p_group_ids)),'[]'::jsonb),
    'channels', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'status',c.status,'groupId',cg.group_id,'modelDescriptions',COALESCE(c.features_config->'model_descriptions','{}'::jsonb)) ORDER BY c.id) FROM public.channels c JOIN public.channel_groups cg ON cg.channel_id=c.id WHERE cg.group_id = ANY(p_group_ids)),'[]'::jsonb),
    'pricing', COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'channelId',p.channel_id,'models',p.models,'billingMode',p.billing_mode,'perRequestPrice',p.per_request_price,'videoBillingUnit',p.video_billing_unit,
        'intervals',COALESCE((SELECT jsonb_agg(jsonb_build_object('tier',i.tier_label,'price',i.per_request_price) ORDER BY i.sort_order) FROM public.channel_pricing_intervals i WHERE i.pricing_id=p.id),'[]'::jsonb)) ORDER BY p.id)
      FROM public.channel_model_pricing p WHERE p.channel_id IN (SELECT cg.channel_id FROM public.channel_groups cg WHERE cg.group_id = ANY(p_group_ids))),'[]'::jsonb),
    'descriptions', COALESCE(sync_desc, '{}'::jsonb)
  ) INTO result;
  RETURN result;
END $$;
ALTER FUNCTION canvas_config.snapshot(bigint[]) OWNER TO sub2api;
REVOKE ALL ON FUNCTION canvas_config.snapshot(bigint[]) FROM PUBLIC;
GRANT USAGE ON SCHEMA canvas_config TO canvas_config_ro;
GRANT EXECUTE ON FUNCTION canvas_config.snapshot(bigint[]) TO canvas_config_ro;
