-- Delete all bookings from the database
DELETE FROM "Booking";

-- Verify deletion
SELECT COUNT(*) as remaining_bookings FROM "Booking";
