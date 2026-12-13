-- Group 4 removed the venue-manager role: places have no owner, and a
-- venue charge belongs to the promoter who booked the room.
ALTER TABLE "venue_charge" DROP COLUMN "venue_manager_id";
