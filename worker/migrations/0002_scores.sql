-- Partituras en la nube: una fila por partitura (last-write-wins por `updated`, en ms) y lápidas (`deleted = 1`) para
-- que un PUT viejo reintentado no resucite una partitura borrada. `user_id` es el id de Better Auth ("user"."id").
create table scores (
  user_id text not null,
  uid text not null,
  data text,
  updated integer not null,
  deleted integer not null default 0,
  primary key (user_id, uid)
);

-- Estado del espacio de trabajo: partitura activa, carpetas (JSON) y orden de las pestañas (JSON, arreglo de uids).
create table workspaces (
  user_id text primary key,
  active_uid text,
  folders text,
  "order" text
);

-- Una fila por usuario que ya subió sus partituras locales: la clave primaria garantiza que la migración
-- ocurra una sola vez (se inserta en el mismo batch que las partituras).
create table migrations (
  user_id text primary key,
  at integer not null,
  count integer not null
);
