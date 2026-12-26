# Aspect dashboard

A clickable front-end prototype of **Aspect**, an internal benchmarking dashboard for testing, grading and comparing the After Effects motion-design skills built for an AI agent harness.

It is built from the *Aspect Dashboard* Figma file (latest page "V4 layout"). Colors, type, spacing, radii and icons come straight from that file's variables and layers.

## Run it locally

The dashboard uses Node.js 24+ and has no build step. Its one npm dependency is the Claude SDK, used by the storyboard planner.

1. Copy `.env.example` to `.env`.
2. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env`. Get these from the Supabase project; never commit `.env` or put a secret key in the browser.
3. Run `npm install`.
4. Start the local server:

   ```sh
   node --env-file=.env server.mjs
   ```

5. Open <http://127.0.0.1:5173>.

Do not open `index.html` directly or use a static-only server; the app needs `/api/config` to read its local settings. For Vercel, set the same two environment variable names in the project settings.

## Supabase setup

- Apply `database/schema.sql` from the Aspect harness repository.
- Create a **private** Storage bucket named `benchmark-videos`, restricted to `video/mp4` and `video/quicktime`. The Free plan allows uploads up to 50 MB per file.
- If the database schema was already applied, run this once in the Supabase SQL Editor to allow MOV run outputs:

  ```sql
  ALTER TABLE public.test_runs
    DROP CONSTRAINT IF EXISTS test_runs_video_content_type_check;
  ALTER TABLE public.test_runs
    ADD CONSTRAINT test_runs_video_content_type_check
    CHECK (video_content_type IS NULL OR video_content_type IN ('video/mp4', 'video/quicktime'));
  ```
- Users must exist in Supabase Auth and have a row in `public.dashboard_members` before they can sign in.
- The browser uses the publishable key with authenticated user sessions. Do not use a Supabase secret key in this app.

## Storyboards

`#/storyboards` covers the end-to-end workflow: a storyboard goes in, a plan comes out, the After Effects agent builds from the plan, and the run is scored against it.

1. **New storyboard.** Paste the storyboard or attach a file (TXT, MD, PDF, PNG or JPG, up to 3 MB).
2. **Plan storyboard.** `POST /api/plan` sends the storyboard and the current skill list to Claude and gets back a shot list: timing, the media to look for, on-screen text, the skill for each shot, the transition into the next shot, and anything no skill covers. It also lists the skills that should exist but do not, including pipeline steps such as finding media, assembling the timeline, audio and rendering.
3. **Review.** Add or remove skills per shot and change transitions. Edits save as you make them.
4. **Copy agent brief** or **Download plan.** The brief is the prompt for the agent that has After Effects and the Aspect drive. The dashboard cannot drive After Effects itself.
5. **Score.** After the run, mark each shot Matches, Partly or Misses. Adherence counts a partial as half. **Log the run** opens Upload with the Storyboard level, the plan's skills, the brief as the prompt and adherence as Fidelity filled in.

Setup:

- **Planner key.** Set `ANTHROPIC_API_KEY` in `.env` locally and in the Vercel project settings. Only signed-in dashboard members can call `/api/plan`; the key never reaches the browser. Without a key, the page offers **Plan with your own agent**: copy the planning prompt into any agent and paste back the JSON it returns.
- **Table.** Apply `database/migrations/20261212_storyboards.sql` in the Supabase SQL Editor. Until then storyboards are saved in the browser only, and the page says so.

The plan's shape, the planner prompt and the agent brief live in `js/plan-shape.js`, shared by the page and the endpoint.

## Screens

### Optional After Effects project attachments

Apply `database/migrations/20261212_optional_project_files.sql` from the harness
repository before using project uploads. It adds nullable attachment fields to
`test_runs`, creates the private `benchmark-projects` bucket, and restricts access
to approved dashboard members. Existing runs and video-only uploads stay valid.

The optional picker accepts `.aep` and `.zip` files up to 50 MB. Files are uploaded
without overwriting existing objects; the database stores their key, original
filename, content type and byte size. Run details download through a fresh,
five-minute signed link. Soft deletion retains both attachments for restore;
Delete forever removes the project and video before deleting the run record.
Failed submissions attempt cleanup and report when an admin needs to check it.

An AEP can reference external footage. For a portable project, use After Effects'
Collect Files workflow and ZIP the collected folder. The dashboard stores files;
it does not open projects, check linked footage, or extract ZIPs. No attachment is
required when recording a benchmark run.

Manual verification after applying the migration: upload a video with no project,
then one with an AEP and one with a ZIP; refresh and download each attachment.
Confirm a soft-deleted run restores with its project, and permanent deletion
removes both objects. Use disposable test files and remove the test runs afterward.

| Route | Figma frame | What works |
| --- | --- | --- |
| `#/overview` | 01 · Overview | Day/Week/Month/Year/All toggle, Month by default (Day is today; Week, Month and Year are the last 7, 30 and 365 days), live run-count, average-token and completion metrics, and up to 10 recent runs in the selected range (each shows its skill name). The table is read-only; runs open from All runs and Archive. |
| `#/runs` | 01b · All runs | Search, Skill/Level/Quality/Date filters, sort, pagination, Export CSV of the filtered rows. |
| `#/runs/:id` | 01c · Run detail | Run modal with private video playback, skills, level, token cost, prompt, benchmark results, feedback, **Edit** and "Open in archive". |
| `#/upload` | 02, 02b, 03, 04b, 05, 05b | Four steps. **Enter run**: run details (skills with add-new, level, token cost, prompt, drag-and-drop video) and benchmark results from local testing (Complete, Editable, Fidelity %, Quality / 5). **Review & upload**: run info and results as cards; Upload run saves the run. **Quality check**: compare against the current best for that skill and level. **Feedback**: what you liked and what to change, plus an optional suggested prompt you can edit and copy. |
| `#/skills` | 06b, 06d | Skills table with descriptions and stats that update as runs are uploaded, **Edit skills** (rename, remove with undo, add, save, cancel). |
| `#/archive` | 07 to 07h | Video grid with mid-video thumbnails, search, multi-skill filter with search, level filter with "Best runs only", tag tooltips, hover state, preview modal with **Edit**, delete with confirmation. |
| `#/deleted` | 08 · Recently deleted | Days-left countdown (red at 3 days or fewer), restore, delete forever, delete all. |

### Behavior worth knowing

- **Benchmark results are entered by hand** from local testing. Skill(s), Fidelity (0–100) and Quality (0–5) are required; the form flags anything missing or out of range. Runs at level and the upload date fill in automatically.
- **Uploading a run** accepts MP4 and MOV files, stores them in the private bucket with the matching content type, and saves run details and skill links in Postgres. The first run for a selected skill set and level stays unranked. A later matching run opens Quality check so a reviewer can compare both and choose Best. Feedback is saved when submitted.
- **Editing a run** (Edit on the run details card) can change only the benchmark results (Completion, Editability, Fidelity, Quality), the original prompt and the feedback. Skills, level, token cost and the video are read-only and are never sent in the update, because skills and level decide which run is Best.
- **The run details card** keeps the Original prompt box level with the bottom of the video and lines up "What you liked" with "Benchmark results". The prompt and feedback boxes scroll when the text is long. The editing card keeps the same size and layout as the normal card.
- **Skills page stats** (tests covering, levels, best quality, last run) are recalculated from the loaded runs whenever the page renders, so new uploads show up without refreshing.
- **Archive thumbnails** show a frame from the middle of each video and are reused while filtering, so the grid doesn't reload.
- **Removing a skill** moves runs tagged *only* with that skill to Recently deleted. This matches the warning in the Figma file. **Renaming a skill** updates every run that uses it.
- **Escape** closes menus and dialogs. Focus stays inside open dialogs, and every control works from the keyboard.

## Data behavior and limits

- **Run and skill data comes from Supabase after sign-in.** Overview metrics are calculated from saved runs in the selected time range. An empty range shows zero runs and unavailable averages; prototype run samples are not shown.
- **Run uploads collect token counts, not dollar costs.** The sidebar spend card ("USD spend this month", `$5,000` reference budget) is hidden because budget isn't tracked. It is commented out in `index.html` and its styles remain, so it can be brought back.
- **The suggested prompt** combines the original prompt with the user's feedback on what to preserve and change. It is available once "What should change" is filled in, and it is assembled locally; no AI model is called.
- **Run versions are not tracked.** Version numbers are not shown on tables, cards, the quality check or the Export CSV.
- **MOV playback depends on browser codec support.** The dashboard accepts and stores QuickTime files, but some MOV codecs may not preview in a browser.
- **Sign-in lasts for one browser tab.** Refreshing that tab keeps you signed in. Closing the tab, signing out, opening the site in a new or duplicated tab, or 30 minutes without activity signs you out. The session is kept in the tab's `sessionStorage`, not shared across tabs.

## Files

```
index.html        App shell: sidebar, view, modal and toast regions
css/styles.css    Design tokens (Figma variables) and all component styles
js/icons.js       Icon set exported from the Figma icon/* layers
js/data.js        Prototype-only copy and UI defaults
js/supabase.js    Auth, PostgREST and private Storage requests
js/app.js         Router, views, upload flow, modals and interactions
js/storyboards.js Storyboards pages: new, plan review, per-shot scoring
js/plan-shape.js  Plan schema, planner prompt, agent brief (page and endpoint)
api/plan.js       Storyboard planner endpoint (Claude API)
server.mjs        Local static server and runtime config endpoint
api/config.js     Vercel runtime config endpoint
assets/           Aspect mark and favicon
```
