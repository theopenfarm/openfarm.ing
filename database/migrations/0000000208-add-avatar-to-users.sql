-- The framework's User model declares `avatar` as personal data, and erasure
-- (`eraseSubject` in @stacksjs/orm) empties every declared personal column.
-- The framework's auth tables create `users` without it, so erasing an
-- account failed with "no such column: avatar". Open Farming stores no
-- avatar; the column stays empty and exists so the users table matches the
-- model the erasure reads.
ALTER TABLE users ADD COLUMN avatar TEXT;
