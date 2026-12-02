-- Two tubs in one unit ("Pintar 2 bañera mas envolvente en el mismo apartamento $600"): one
-- order, one bill line, the rate times the number of tubs. Null means as read from his notes;
-- a number is what a person set, or what the job was included at.
alter table public.appwork_tub_jobs
  add column if not exists tub_count smallint check (tub_count between 1 and 6);

-- With two tubs and tile, the tile may have been in one bathroom or both: a person says which,
-- and nothing is priced until they do. Null means not said; with one tub, tile means one.
alter table public.appwork_tub_jobs
  add column if not exists tile_count smallint check (tile_count between 0 and 6);
