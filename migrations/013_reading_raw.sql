-- Raw book text kept so chapters can be re-split when the splitter improves without re-downloading or losing reading positions.
CREATE TABLE reading_raw(doc_id INTEGER PRIMARY KEY REFERENCES reading_docs(id) ON DELETE CASCADE, splitter_version INTEGER NOT NULL, text TEXT NOT NULL);
