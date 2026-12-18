CREATE TABLE IF NOT EXISTS fairslot_group_heads (
    group_key text PRIMARY KEY,
    revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE IF NOT EXISTS fairslot_group_events (
    group_key text NOT NULL REFERENCES fairslot_group_heads(group_key) ON DELETE CASCADE,
    revision integer NOT NULL CHECK (revision > 0),
    command jsonb NOT NULL CHECK (jsonb_typeof(command) = 'object'),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (group_key, revision)
);
