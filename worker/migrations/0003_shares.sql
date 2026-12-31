-- Enlaces para compartir una partitura en modo lectura. Sin fila, la partitura es privada. El token es lo único que
-- lleva el enlace (nunca el usuario ni el uid); dejar de compartir borra la fila y el enlace deja de servir.
create table shares (
  token text primary key,
  user_id text not null,
  uid text not null,
  created integer not null,
  unique (user_id, uid)
);
