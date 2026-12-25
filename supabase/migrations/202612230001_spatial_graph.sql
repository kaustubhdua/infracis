-- Spatial dependency graph. Runs unchanged on Supabase/Postgres with PostGIS and on
-- the embedded PGlite build used by the app and the tests.
-- Geometry is stored in metres on a local plane per area (SRID 0), so ST_DWithin and
-- the <-> operator work in metres and use the GiST index directly.
create extension if not exists postgis;

create table if not exists spatial_area (
  id text primary key,
  label text not null,
  fictional boolean not null default false,
  origin_lat double precision check (origin_lat between -90 and 90),
  origin_lon double precision check (origin_lon between -180 and 180),
  bundle jsonb,
  built_at timestamptz not null default now(),
  check (fictional or (origin_lat is not null and origin_lon is not null))
);

create table if not exists spatial_entity (
  area_id text not null references spatial_area(id) on delete cascade,
  id text not null,
  kind text not null check (kind in ('road','building','drain','utility','water','school','hospital','transit_stop','transit_route','industrial','green')),
  name text not null,
  attrs jsonb not null default '{}'::jsonb,
  source_id text not null,
  observed_at date not null,
  geom geometry not null,
  primary key (area_id, id)
);
create index if not exists spatial_entity_geom_idx on spatial_entity using gist (geom);
create index if not exists spatial_entity_kind_idx on spatial_entity (area_id, kind);

create table if not exists spatial_dependency (
  area_id text not null references spatial_area(id) on delete cascade,
  from_id text not null,
  to_id text not null,
  relation text not null,
  method text not null check (method in ('recorded','inferred')),
  confidence real not null check (confidence between 0 and 1),
  distance_m real,
  source_id text,
  rule text not null,
  primary key (area_id, from_id, relation, to_id),
  foreign key (area_id, from_id) references spatial_entity(area_id, id) on delete cascade,
  foreign key (area_id, to_id) references spatial_entity(area_id, id) on delete cascade
);
create index if not exists spatial_dependency_to_idx on spatial_dependency (area_id, to_id);

-- Only the server reads these tables.
alter table spatial_area enable row level security;
alter table spatial_entity enable row level security;
alter table spatial_dependency enable row level security;
