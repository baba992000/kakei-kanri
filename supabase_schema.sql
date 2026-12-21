-- ============================================================================
-- 家計管理アプリ用 Supabase データベース初期構築 SQL
-- Supabase ダッシュボードの「SQL Editor」に貼り付けて実行してください
-- ============================================================================

-- 1. 家計簿レコードテーブル
create table if not exists public.records (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    client_id text,
    date text not null,
    type text not null,
    category text not null,
    amount integer not null check (amount >= 0),
    memo text not null default '',
    owner text not null default '自分',
    account text not null default 'personal',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- インデックス・制約作成（日付検索・重複移行防止）
create index if not exists records_user_date_idx
    on public.records (user_id, date desc);

drop index if exists public.records_user_client_id_uidx;
alter table public.records
    drop constraint if exists records_user_client_id_unique;
alter table public.records
    add constraint records_user_client_id_unique unique (user_id, client_id);

-- 2. ユーザー設定テーブル
create table if not exists public.user_settings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    settings jsonb not null default '{}'::jsonb,
    speech_settings jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

-- 3. updated_at 自動更新トリガー関数
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists set_records_updated_at on public.records;
create trigger set_records_updated_at
    before update on public.records
    for each row
    execute function public.handle_updated_at();

drop trigger if exists set_user_settings_updated_at on public.user_settings;
create trigger set_user_settings_updated_at
    before update on public.user_settings
    for each row
    execute function public.handle_updated_at();

-- 4. Row Level Security (RLS) の有効化とポリシー設定
alter table public.records enable row level security;
alter table public.user_settings enable row level security;

-- records テーブルのポリシー（本人のデータのみ操作可能）
drop policy if exists "Users can view own records" on public.records;
create policy "Users can view own records"
    on public.records for select
    using (auth.uid() = user_id);

drop policy if exists "Users can insert own records" on public.records;
create policy "Users can insert own records"
    on public.records for insert
    with check (auth.uid() = user_id);

drop policy if exists "Users can update own records" on public.records;
create policy "Users can update own records"
    on public.records for update
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "Users can delete own records" on public.records;
create policy "Users can delete own records"
    on public.records for delete
    using (auth.uid() = user_id);

-- user_settings テーブルのポリシー（本人の設定のみ操作可能）
drop policy if exists "Users can view own settings" on public.user_settings;
create policy "Users can view own settings"
    on public.user_settings for select
    using (auth.uid() = user_id);

drop policy if exists "Users can insert own settings" on public.user_settings;
create policy "Users can insert own settings"
    on public.user_settings for insert
    with check (auth.uid() = user_id);

drop policy if exists "Users can update own settings" on public.user_settings;
create policy "Users can update own settings"
    on public.user_settings for update
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "Users can delete own settings" on public.user_settings;
create policy "Users can delete own settings"
    on public.user_settings for delete
    using (auth.uid() = user_id);

-- 5. JSON完全バックアップ復元用 RPC（トランザクション内で安全に全置換）
create or replace function public.replace_user_backup(
    p_settings jsonb,
    p_speech_settings jsonb,
    p_records jsonb
)
returns void
language plpgsql
security invoker
as $$
declare
    v_user_id uuid := auth.uid();
begin
    if v_user_id is null then
        raise exception 'Authentication required';
    end if;

    -- 設定の保存・更新
    insert into public.user_settings (user_id, settings, speech_settings)
    values (
        v_user_id,
        coalesce(p_settings, '{}'::jsonb),
        coalesce(p_speech_settings, '{}'::jsonb)
    )
    on conflict (user_id) do update
    set
        settings = excluded.settings,
        speech_settings = coalesce(excluded.speech_settings, public.user_settings.speech_settings),
        updated_at = now();

    -- 既存レコードをすべて削除してからバックアップのレコードを一括挿入
    delete from public.records where user_id = v_user_id;

    if p_records is not null and jsonb_typeof(p_records) = 'array' and jsonb_array_length(p_records) > 0 then
        insert into public.records (
            user_id,
            client_id,
            date,
            type,
            category,
            amount,
            memo,
            owner,
            account
        )
        select
            v_user_id,
            nullif(item->>'id', ''),
            coalesce(item->>'date', to_char(now(), 'YYYY-MM-DD')),
            coalesce(item->>'type', '支出'),
            coalesce(item->>'category', 'その他'),
            greatest(0, coalesce(round((item->>'amount')::numeric)::integer, 0)),
            coalesce(item->>'memo', ''),
            coalesce(nullif(item->>'owner', ''), '自分'),
            case when item->>'account' = 'joint' then 'joint' else 'personal' end
        from jsonb_array_elements(p_records) as item;
    end if;
end;
$$;
