-- Local development only. Never run against a hosted project.
alter role app_server password 'local-only';
-- Lets the test adapter store its "TEST - NOT VALID" numbers. Without this row the database refuses them.
insert into app.environment (name) values ('development');
