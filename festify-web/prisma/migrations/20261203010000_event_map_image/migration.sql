-- Add per-event venue map image (data URL or http(s) URL), uploaded by the owning admin.
ALTER TABLE "Event" ADD COLUMN "mapImage" TEXT;
