-- =============================================================================
-- NutriFind — Tabla public.historial_precios + Trigger Automático de Scraping
-- Adaptado a public.productos_integrales (Lider, Jumbo y Tottus)
-- Ejecutar en Supabase SQL Editor bloque por bloque (Bloque 1 -> Bloque 2 -> Bloque 3)
-- =============================================================================

-- =============================================================================
-- BLOQUE 1: Función auxiliar de tienda + Tabla public.historial_precios + Carga inicial
-- =============================================================================
create or replace function public.resolve_store_from_url(p_url text)
returns text
language sql
immutable
as $$
  select case
    when lower(coalesce(p_url, '')) like '%jumbo.cl%' then 'Jumbo'
    when lower(coalesce(p_url, '')) like '%tottus.cl%' then 'Tottus'
    else 'Lider'
  end;
$$;

create table if not exists public.historial_precios (
  id_historial bigint generated always as identity primary key,
  product_id bigint not null check (product_id > 0),
  tienda text not null default 'Lider' check (char_length(trim(tienda)) between 1 and 60),
  precio_registrado integer not null check (precio_registrado >= 0),
  disponible boolean not null default true,
  fecha_captura timestamptz not null default now()
);

create index if not exists idx_historial_precios_product_fecha
  on public.historial_precios(product_id, fecha_captura asc);

-- Poblar la 1ª captura histórica para todos los productos actuales en productos_integrales
insert into public.historial_precios (product_id, tienda, precio_registrado, disponible, fecha_captura)
select
  p.id,
  public.resolve_store_from_url(p.url_origen),
  round(p.precio)::integer,
  coalesce(p.disponible, true),
  coalesce(p.scraped_at, p.created_at, now())
from public.productos_integrales p
where p.precio is not null
  and p.precio >= 0
  and not exists (
    select 1
    from public.historial_precios h
    where h.product_id = p.id
  );


-- =============================================================================
-- BLOQUE 2: Permisos de Mínimo Privilegio + RLS (Lectura pública de catálogo)
-- =============================================================================
revoke all on table public.historial_precios from anon;
revoke all on table public.historial_precios from public;
revoke all on table public.historial_precios from authenticated;

grant select on table public.historial_precios to anon, authenticated;

alter table public.historial_precios enable row level security;

create policy "Public can read price history"
  on public.historial_precios
  for select
  to anon, authenticated
  using (true);


-- =============================================================================
-- BLOQUE 3: Trigger automático al ejecutar scrapers sobre productos_integrales
-- Guarda un nuevo punto en historial_precios si el precio cambió o si pasaron
-- más de 12 horas desde la última captura registrada para ese producto.
-- =============================================================================
create or replace function public.record_product_price_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price integer;
  v_last_price integer;
  v_last_date timestamptz;
begin
  if new.precio is null or new.precio < 0 then
    return new;
  end if;

  v_price := round(new.precio)::integer;

  select h.precio_registrado, h.fecha_captura
    into v_last_price, v_last_date
  from public.historial_precios h
  where h.product_id = new.id
  order by h.fecha_captura desc
  limit 1;

  if v_last_price is null
     or v_last_price <> v_price
     or v_last_date < (now() - interval '12 hours') then
    insert into public.historial_precios (
      product_id,
      tienda,
      precio_registrado,
      disponible,
      fecha_captura
    )
    values (
      new.id,
      public.resolve_store_from_url(new.url_origen),
      v_price,
      coalesce(new.disponible, true),
      coalesce(new.scraped_at, now())
    );
  end if;

  return new;
end;
$$;

create or replace trigger trg_productos_integrales_price_history
  after insert or update on public.productos_integrales
  for each row
  execute function public.record_product_price_history();
