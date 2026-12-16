-- Fase 2 (c): desafio do dia, missões diárias (Ouro de Runa) e temporadas da ranqueada.
-- Desafio do dia: uma linha por conta e dia (horário de Brasília); guarda a melhor tentativa (vitória com menos lances).
CREATE TABLE IF NOT EXISTS daily_challenge (
  user_id TEXT NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,                            -- AAAA-MM-DD
  won INTEGER NOT NULL DEFAULT 0,
  moves INTEGER,                                -- lances do jogador na melhor vitória
  tries INTEGER NOT NULL DEFAULT 1,
  updated INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS daily_challenge_day ON daily_challenge(day, won, moves);
-- Missões cumpridas: cada missão vale Ouro de Runa uma vez por dia; o saldo é a soma (nada se gasta ainda: a loja de
-- visuais é da Fase 3)
CREATE TABLE IF NOT EXISTS daily_claims (
  user_id TEXT NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,
  mission TEXT NOT NULL,
  reward INTEGER NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (user_id, day, mission)
);
-- Temporadas: o ranking final de cada uma (só contas com partida ranqueada nela)
CREATE TABLE IF NOT EXISTS season_results (
  season INTEGER NOT NULL,
  pool TEXT NOT NULL,                           -- xadrez | arcano
  user_id TEXT NOT NULL REFERENCES users(id),
  rank INTEGER NOT NULL,
  r REAL NOT NULL,
  rd REAL NOT NULL,
  games INTEGER NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (season, pool, user_id)
);
-- valores soltos do servidor (season = a temporada em curso já processada)
CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
