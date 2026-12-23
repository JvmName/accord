-- Mat codes became emoji pairs; the old three-word codes are dropped.
DELETE FROM `mat_codes` WHERE `code` GLOB '*.*.*';
