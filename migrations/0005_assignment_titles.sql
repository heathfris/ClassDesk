ALTER TABLE assignments
  ADD COLUMN title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 80);

UPDATE assignments
SET title = CAST(substr(assigned_on, 6, 2) AS INTEGER) || '.' ||
            CAST(substr(assigned_on, 9, 2) AS INTEGER) || kind ||
            CASE WHEN export_sequence > 1 THEN CAST(export_sequence AS TEXT) ELSE '' END;
