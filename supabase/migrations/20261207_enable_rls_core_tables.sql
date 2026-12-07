-- Zeilenschutz fuer die Kerntabellen (eingespielt am 07.12.2026 im SQL-Editor).
-- Die App greift nur serverseitig mit dem service_role-Schluessel zu, der RLS
-- umgeht. Ohne Policies haben anon/authenticated damit keinen Zugriff mehr.
-- Rueckweg: "alter table ... disable row level security;"
alter table public.projects enable row level security;
alter table public.metaphors enable row level security;
alter table public.generated_images enable row level security;
