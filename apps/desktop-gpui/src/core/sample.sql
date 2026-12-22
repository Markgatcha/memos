-- Relative dates keep the synthetic tour useful after the release month.
WITH notes(id, space, kind, source, day, score, body) AS (VALUES
  ('atlas-npm', 'Atlas', 'decision', 'Old README', 1, 0.91, 'Install dependencies with npm install. This was the original setup.'),
  ('atlas-pnpm', 'Atlas', 'decision', 'Team notes', 18, 0.98, 'Install dependencies with pnpm install. We switched to a shared workspace.'),
  ('lock', 'Atlas', 'fact', 'Repository', 17, 0.82, 'The workspace now has a single pnpm-lock.yaml.'),
  ('ci', 'Atlas', 'observation', 'CI run', 19, 0.78, 'The frozen lockfile check passed on all three operating systems.'),
  ('tests', 'Atlas', 'fact', 'Team notes', 20, 0.71, 'Run pnpm test before sharing a build.'),
  ('docs', 'Atlas', 'observation', 'Code review', 21, 0.86, 'The setup guide still recommends the old package manager.'),
  ('map', 'Fieldwork', 'decision', 'Field journal', 2, 0.80, 'The field guide must work with no signal.'),
  ('cache', 'Fieldwork', 'fact', 'Design notes', 6, 0.72, 'Cache trail maps before the trip.'),
  ('lake', 'Fieldwork', 'observation', 'Trip log', 12, 0.77, 'The lakeside trail is easiest to follow from the east bank.'),
  ('bridge', 'Fieldwork', 'fact', 'Trip log', 15, 0.69, 'The footbridge is closed until June.'),
  ('detour', 'Fieldwork', 'decision', 'Trip log', 16, 0.68, 'Route hikers along the ridge instead of the bridge.'),
  ('ink', 'Studio', 'preference', 'Style guide', 4, 0.78, 'Use dark ink and warm paper for the printed guide.'),
  ('icons', 'Studio', 'decision', 'Design notes', 9, 0.87, 'Use shapes as well as color for trail markers.'),
  ('proof', 'Studio', 'observation', 'Print test', 14, 0.68, 'The proof is readable in grayscale.'),
  ('press', 'Studio', 'fact', 'Print notes', 22, 0.73, 'The new print run includes the ridge detour.'),
  ('tone', 'Studio', 'preference', 'Style guide', 7, 0.66, 'Prefer a short instruction over a long explanation.')
)
INSERT INTO nodes(id, namespace, type, source, created_at, updated_at, importance, content, summary)
SELECT id, space, kind, source, unixepoch('now','start of day')*1000+(day-22)*86400000,
       unixepoch('now','start of day')*1000+(day-22)*86400000, score, body,
       CASE id WHEN 'atlas-npm' THEN 'npm install - old guide'
               WHEN 'atlas-pnpm' THEN 'pnpm install - current'
               ELSE body END FROM notes;

WITH links(a,b,kind) AS (VALUES
  ('atlas-npm','atlas-pnpm','contradicts'), ('atlas-pnpm','lock','uses'),
  ('ci','lock','checks'), ('tests','ci','runs_on'), ('docs','atlas-npm','references'),
  ('map','cache','requires'), ('lake','map','uses'), ('bridge','lake','near'),
  ('detour','bridge','avoids'), ('ink','proof','tested_by'), ('icons','proof','tested_by'),
  ('icons','map','appears_on'), ('press','detour','includes'), ('tone','press','guides'),
  ('docs','tone','uses'), ('press','proof','follows')
)
INSERT INTO edges(id,source_id,target_id,relation,created_at)
SELECT a||':'||b, a, b, kind, max(s.created_at,t.created_at)
FROM links JOIN nodes s ON s.id=a JOIN nodes t ON t.id=b;

INSERT INTO contradictions(id,node_a,node_b,detected_at)
SELECT 'package-manager','atlas-npm',id,created_at FROM nodes WHERE id='atlas-pnpm';
