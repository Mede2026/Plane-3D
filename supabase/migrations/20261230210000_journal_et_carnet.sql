-- Journal des bugs envoyé par le site : aucune position, aucun nom, aucune adresse IP. Gardé 14 jours.
create table public.journal_avions (
  id bigint generated always as identity primary key,
  recu_le timestamptz not null default now(),
  session text not null check (length(session) <= 40),
  version text check (length(version) <= 40),
  appareil text check (length(appareil) <= 300),
  genre text not null check (length(genre) <= 20),
  message text check (length(message) <= 600),
  donnees jsonb
);
create index journal_avions_recu_le on public.journal_avions (recu_le);
alter table public.journal_avions enable row level security;
revoke all on public.journal_avions from public, anon, authenticated;
grant select, insert, delete on public.journal_avions to service_role;

create function public.noter_journal(p_session text, p_version text, p_appareil text, p_lignes jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  delete from public.journal_avions where recu_le < now() - interval '14 days';
  -- Au plus 5 000 lignes par jour : un visiteur malveillant ne peut pas remplir la base.
  if (select count(*) from public.journal_avions where recu_le > now() - interval '1 day') > 5000 then return; end if;
  insert into public.journal_avions (session, version, appareil, genre, message, donnees)
  select left(p_session, 40), left(p_version, 40), left(p_appareil, 300), left(coalesce(x->>'genre', '?'), 20), left(x->>'message', 600), x->'donnees'
  from jsonb_array_elements(p_lignes) with ordinality as t(x, n) where n <= 30;
end $$;
revoke execute on function public.noter_journal(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.noter_journal(text, text, text, jsonb) to service_role;

-- Carnet de spotter : chaque personne voit et change seulement ses propres lignes.
create table public.carnet_avions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  hex text not null check (hex ~ '^[0-9a-f]{6}$'),
  immatriculation text check (length(immatriculation) <= 12),
  type text check (length(type) <= 8),
  modele text check (length(modele) <= 60),
  compagnie text check (length(compagnie) <= 60),
  indicatif text check (length(indicatif) <= 10),
  photographie boolean not null default false,
  vu_le timestamptz not null default now(),
  primary key (user_id, hex)
);
alter table public.carnet_avions enable row level security;
revoke all on public.carnet_avions from public, anon, authenticated;
grant select, insert, update, delete on public.carnet_avions to authenticated;
create policy "lire son carnet" on public.carnet_avions for select to authenticated using ((select auth.uid()) = user_id);
create policy "ajouter a son carnet" on public.carnet_avions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "changer son carnet" on public.carnet_avions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "effacer de son carnet" on public.carnet_avions for delete to authenticated using ((select auth.uid()) = user_id);

create function public.limiter_carnet() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.carnet_avions where user_id = new.user_id) >= 5000 then
    raise exception 'Carnet plein';
  end if;
  return new;
end $$;
create trigger limite_carnet before insert on public.carnet_avions for each row execute function public.limiter_carnet();
revoke execute on function public.limiter_carnet() from public, anon, authenticated;
