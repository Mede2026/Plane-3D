-- Avec beaucoup de zones, les vieilles réponses rempliraient la base : on les jette à chaque enregistrement.
grant delete on public.cache_avions to service_role;

create or replace function public.enregistrer_avions(p_cle text, p_corps text)
returns void language sql set search_path = '' as $$
  delete from public.cache_avions
    where cle <> p_cle and recu_le < clock_timestamp() - case when cle like 'meteo%' then interval '90 minutes' else interval '2 minutes' end;
  insert into public.cache_avions (cle, corps, recu_le) values (p_cle, p_corps, clock_timestamp())
  on conflict (cle) do update set corps = excluded.corps, recu_le = excluded.recu_le;
$$;
