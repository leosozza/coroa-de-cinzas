-- Contadores anônimos por dia (horário de Brasília): visit = visitas do site e do jogo; ai_game = partidas contra a IA de reserva da fila.
CREATE TABLE IF NOT EXISTS metrics (
  day TEXT NOT NULL,                            -- AAAA-MM-DD
  key TEXT NOT NULL,                            -- visit | ai_game
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
