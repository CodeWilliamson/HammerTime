-- Migration 2.2.0: Christmas elf
--
-- A cartoon elf visits the kiosk display now and then (wandering along an edge) and, when
-- the draw changes state, winds up and slaps the screen. It is a seasonal visual, so it
-- ships off and lives entirely on the single timer_config row:
--
--   show_elf               master on/off for the whole feature
--   elf_frequency_minutes  roughly how often he wanders in, in whole minutes (1-60);
--                          NULL until configured, and required while show_elf is on
--   elf_slaps              whether he also slaps on state changes (start, new end,
--                          warning, time's up)
--   elf_december_only      only appear in December, so nobody has to remember to switch
--                          him off in January; off lets him visit all year
--
-- Nothing here touches draw data, so existing rows and the timer payload are unchanged
-- while the feature is off.
ALTER TABLE timer_config ADD COLUMN show_elf INTEGER NOT NULL DEFAULT 1;
ALTER TABLE timer_config ADD COLUMN elf_frequency_minutes INTEGER;
ALTER TABLE timer_config ADD COLUMN elf_slaps INTEGER NOT NULL DEFAULT 1;
ALTER TABLE timer_config ADD COLUMN elf_december_only INTEGER NOT NULL DEFAULT 1;

UPDATE timer_config SET show_elf = 1 WHERE show_elf IS NULL;
UPDATE timer_config SET elf_slaps = 1 WHERE elf_slaps IS NULL;
UPDATE timer_config SET elf_frequency_minutes = 1 WHERE elf_frequency_minutes IS NULL;
UPDATE timer_config SET elf_december_only = 1 WHERE elf_december_only IS NULL;
