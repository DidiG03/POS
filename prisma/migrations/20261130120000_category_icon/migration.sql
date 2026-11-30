-- Optional till icon for a menu category. Null means the till guesses
-- from the category name until an admin picks one.
ALTER TABLE "Category" ADD COLUMN "icon" TEXT;
