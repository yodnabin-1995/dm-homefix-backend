-- Delete all jobs from the database
DELETE FROM "Job";

-- Verify deletion
SELECT COUNT(*) as remaining_jobs FROM "Job";
