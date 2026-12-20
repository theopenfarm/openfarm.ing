-- Visit bookings are matched to an account by email, and sign-up and booking
-- have both lowercased addresses since 2026-12-16. Bookings made before that
-- kept the case they were typed in, so a farmer who booked as
-- "Anna@Example.de" never saw the visit on their account page. Store those
-- the way every newer booking is stored. Rerunning changes nothing.
UPDATE demo_requests
SET email = lower(trim(email))
WHERE email IS NOT NULL AND email <> lower(trim(email));
