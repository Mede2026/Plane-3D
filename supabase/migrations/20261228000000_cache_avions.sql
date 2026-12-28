-- Cache et verrou partagés par tous les visiteurs.
-- Une fonction Edge tourne en plusieurs copies : seule la base voit tout le monde.

create table public.cache_avions (
  cle text primary key,
  corps text not null,
  recu_le timestamptz not null
);
create table public.verrou_avions (
  id int primary key default 1 check (id = 1),
  libre_le timestamptz not null default '-infinity'
);
insert into public.verrou_avions (id) values (1);

-- Aucune règle d'accès : seule la clé secrète de la fonction peut lire ou écrire.
alter table public.cache_avions enable row level security;
alter table public.verrou_avions enable row level security;
revoke all on public.cache_avions, public.verrou_avions from public, anon, authenticated;
grant select, insert, update on public.cache_avions, public.verrou_avions to service_role;

-- Donne la copie en cache et dit si l'appelant a le droit d'appeler adsb.fi.
-- La mise à jour du verrou est atomique : un seul visiteur gagne, au plus une fois par 1,5 s.
create function public.reserver_avions(p_cle text, p_age_max_ms int)
returns table (corps text, age_ms double precision, reserve boolean)
language plpgsql set search_path = '' as $$
declare
  v_corps text;
  v_age double precision;
begin
  select c.corps, extract(epoch from clock_timestamp() - c.recu_le) * 1000
    into v_corps, v_age from public.cache_avions c where c.cle = p_cle;
  if v_age < p_age_max_ms then
    return query select v_corps, v_age, false;
    return;
  end if;
  update public.verrou_avions v set libre_le = clock_timestamp() + interval '1500 ms'
    where v.id = 1 and v.libre_le <= clock_timestamp();
  return query select v_corps, v_age, found;
end $$;

create function public.enregistrer_avions(p_cle text, p_corps text)
returns void language sql set search_path = '' as $$
  insert into public.cache_avions (cle, corps, recu_le) values (p_cle, p_corps, clock_timestamp())
  on conflict (cle) do update set corps = excluded.corps, recu_le = excluded.recu_le;
$$;

-- Après un code 429, plus personne n'appelle adsb.fi pendant ce délai.
create function public.bloquer_avions(p_ms int)
returns void language sql set search_path = '' as $$
  update public.verrou_avions
    set libre_le = greatest(libre_le, clock_timestamp() + make_interval(secs => p_ms / 1000.0)) where id = 1;
$$;

revoke execute on function public.reserver_avions(text, int), public.enregistrer_avions(text, text),
  public.bloquer_avions(int) from public, anon, authenticated;
grant execute on function public.reserver_avions(text, int), public.enregistrer_avions(text, text),
  public.bloquer_avions(int) to service_role;
