-- A machine's look in the rail: an icon and a colour (names from the shared
-- PROJECT_ICONS / PROJECT_COLORS sets) or a custom SVG logo. Owner-set through
-- PATCH /v1/devices/:id, read by everyone who can see the machine.
--
-- Columns only: the table already has row level security
-- (20261006000000_row_level_security).

ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "icon" TEXT;
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "color" TEXT;
ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "logo_svg" TEXT;
