-- Trajets vus dans les traces : lus et écrits par lot, sans passer par le verrou d'adsb.fi.
create function public.lire_avions(p_cles text[])
returns table (cle text, corps text, age_ms double precision)
language sql stable set search_path = '' as $$
  select c.cle, c.corps, extract(epoch from clock_timestamp() - c.recu_le) * 1000
    from public.cache_avions c where c.cle = any(p_cles);
$$;

create function public.retenir_avions(p_lot jsonb)
returns void language sql set search_path = '' as $$
  insert into public.cache_avions (cle, corps, recu_le)
    select e.key, e.value, clock_timestamp() from jsonb_each_text(p_lot) e
  on conflict (cle) do update set corps = excluded.corps, recu_le = excluded.recu_le;
$$;

revoke execute on function public.lire_avions(text[]), public.retenir_avions(jsonb) from public, anon, authenticated;
grant execute on function public.lire_avions(text[]), public.retenir_avions(jsonb) to service_role;

-- Chaque sorte de réponse a sa durée. Avant, tout sauf la météo était jeté après 2 minutes, même les alertes gardées 30 minutes.
create or replace function public.enregistrer_avions(p_cle text, p_corps text)
returns void language sql set search_path = '' as $$
  delete from public.cache_avions
    where cle <> p_cle and recu_le < clock_timestamp() - case
      when cle ~ '^-?[0-9]' then interval '2 minutes'
      when cle like 'vol:%' then interval '14 days'
      when cle like 'depart:%' then interval '12 hours'
      else interval '90 minutes' end;
  insert into public.cache_avions (cle, corps, recu_le) values (p_cle, p_corps, clock_timestamp())
  on conflict (cle) do update set corps = excluded.corps, recu_le = excluded.recu_le;
$$;
