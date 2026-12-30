-- Emergency stop for the historical points shop.
-- Safe to run repeatedly. It does not delete or revoke orders, ledger entries,
-- audit records, products, wallet history or the ability to view own orders.
begin;
do $$
declare
  current_settings pkc_points_shop.settings%rowtype;
  at timestamptz:=clock_timestamp();
begin
  if to_regclass('pkc_points_shop.settings') is null then
    raise exception '积分商城迁移尚未安装';
  end if;
  select * into current_settings from pkc_points_shop.settings where singleton for update;
  if current_settings.store_enabled then
    update pkc_points_shop.settings
    set store_enabled=false,version=version+1,updated_by='database-emergency-stop',updated_at=at
    where singleton;
    insert into pkc_points_shop.audit(
      action,actor_id,actor_label,target_type,target_id,details,created_at)
    values('settings.emergency_disabled','database-emergency-stop','数据库紧急停用',
      'settings','singleton',
      jsonb_build_object('before_enabled',true,'after_enabled',false),at);
  end if;
end
$$;
commit;
