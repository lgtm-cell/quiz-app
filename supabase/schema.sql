-- 答题软件云同步：数据库结构
-- 在 Supabase Dashboard → SQL Editor 里整段执行即可

-- 1) 数据表：code 即同步码，data 是整份数据（题目 + 图片 base64 + 答题记录）
create table if not exists public.sync_spaces (
  code text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2) 开启 RLS，且不建任何 policy：
--    anon 角色无法直接 select / insert / update 这张表，也就无法遍历别人的数据
alter table public.sync_spaces enable row level security;

-- 3) 只开放两个函数，必须知道完整同步码才能读写
create or replace function public.sync_pull(p_code text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select data from public.sync_spaces where code = p_code;
$$;

create or replace function public.sync_push(p_code text, p_data jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  ts timestamptz := now();
begin
  insert into public.sync_spaces (code, data, updated_at)
  values (p_code, p_data, ts)
  on conflict (code) do update
    set data = excluded.data,
        updated_at = excluded.updated_at;
  return ts;
end;
$$;

-- 4) 权限：撤销默认权限，只给 anon 执行这两个函数
revoke all on function public.sync_pull(text) from public;
revoke all on function public.sync_push(text, jsonb) from public;
grant execute on function public.sync_pull(text) to anon;
grant execute on function public.sync_push(text, jsonb) to anon;

-- 可选：定期清理长期不用的同步码（在 Dashboard 里手动执行即可）
-- delete from public.sync_spaces where updated_at < now() - interval '180 days';
