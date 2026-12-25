-- 0002_rls_all_public_tables.sql
-- 补齐 RLS：对 public schema 下所有尚未开启 RLS 的普通表启用行级安全（不创建策略）。
-- 应用只通过服务端 postgres 角色（DATABASE_URL 直连，表 owner 默认绕过 RLS）读写，
-- 因此不会影响现网接口；目的是阻断 PostgREST 的 anon / authenticated 角色直接访问。
-- 幂等：已启用 RLS 的表会被跳过，可重复执行。
-- 阶段 4 若引入客户端直连 Supabase，再逐表补充策略。

do $$
declare
  target record;
begin
  for target in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and not c.relrowsecurity
    order by c.relname
  loop
    execute format('alter table public.%I enable row level security', target.relname);
  end loop;
end
$$;

-- 验证：以下查询应返回 0 行
-- select c.relname from pg_class c
-- join pg_namespace n on n.oid = c.relnamespace
-- where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
