# FairSlot

[Portfolio walkthrough and verification evidence](docs/PORTFOLIO.md).

FairSlot helps recurring groups schedule their next meeting without asking the same person to take the inconvenient time every week.

## Run locally

Requires Node.js 18.15+ for the prototype (use a currently supported LTS release for deployment).

```sh
npm ci
npm test
npm start
```

Open http://127.0.0.1:4178 for the home page, or http://127.0.0.1:4178/?demo=ledger for the original demo. The original demo uses four fictional people and simulated votes. It does not contact people, access real calendars, or write appointments. Do not expose this service publicly: it has no authentication. The local process keeps proposals, votes and confirmations in the Git-ignored .fairslot-state/round.json file, so restarting keeps the round. Use Reset demo to return to the synthetic starting state. This store supports one local server process and is not a shared database.

## First walkthrough

1. Compare Tuesday, the first free slot, with Thursday, which avoids making someone with more historical inconvenience take it again.
2. Propose Thursday, choose each simulated participant, and approve as all four before pressing **Confirm slot**.
3. Reset and repeat with **Decline** to see a fresh proposal with no inherited votes, or **Simulate a late conflict** to see that an earlier approval cannot be used.

The policy discards unavailable slots, minimizes the largest projected individual burden, then minimizes this week's total added burden, then picks the earlier start. A burden point represents a deliberately simplified soft preference in this fixture, not a universal definition of fairness. The public snapshot emits group-level scores, not individual availability reasons or burden counts.

`src/domain.ts` owns ranking and proposal transitions; `src/server.ts` exposes the loopback versioned API; `src/ui.tsx` contains the React board. Application tests cover feasibility, retry handling, stale revisions, unanimity, redaction, and the HTTP entry point.

## Next slice

Use explicit preferences and a read-only calendar adapter; add participant identity and shared transactional storage before connecting any real group. Add an agent planner that can ask about missing constraints and explain ranked alternatives, but leave feasibility and writes under deterministic rules. Port the tested ranking contract to Rust once the policy is agreed. MCP, queues, cloud deployment, and actual invitations are not implemented here.

## Large-group pilot sandbox

Open `http://127.0.0.1:4178/?group=large`. The original four-person demo is unchanged.

- Start with 30 fictional participants (the controls support 20–30), 18 yes votes, two required attendees, and a 48-hour simulated voting window. These are editable sandbox defaults.
- Propose a slot, use the batch button for optional yes votes, then approve separately as Member 01 and Member 02. An optional no does not veto; a required no closes the proposal. A new conflict invalidates the slot and its prior votes. A deadline expiring or a proposal closing prevents confirmation and reminders.
- To test reminders, leave some people unvoted, disable reminders for a simulated member, advance the clock 24 hours and run the reminder check twice. The second check adds nothing. The outbox uses only example.invalid addresses, never sends email, and does not contain calendar details. Proposals and dummy outbox entries survive restart in the Git-ignored group ledger.
- The 24-hour check is manually triggered in this sandbox; it is not a background worker. Real delivery will need a worker, a mail provider, consent controls and a verified sender.

The simulated member selector is not authentication. The separate sign-in sandbox below verifies identity-backed votes with dummy accounts. Before a real pilot, add a transactional shared database and a controlled identity and email rollout. Do not upload a real roster to this sandbox.

## Sign-in sandbox with invite codes

Stop the local server before creating invitations. From the project directory:

```powershell
npm.cmd run build
npm.cmd run invite -- m01
npm.cmd run invite -- m02
npm.cmd start
```

Open `http://127.0.0.1:4178/register`, enter the dummy email and private one-time code printed by the CLI, and choose a test password you do not use elsewhere. Open `/login` to sign in, then `/pilot` to enter the protected group. Use a separate browser profile to test another member. The local organiser is m01. Registration does not send an email; there is no public signup or password recovery. An unclaimed code expires after 24 hours; running the command again for the same unregistered ID replaces the old code.

The protected group has its own synthetic round, separate from the open demo. Votes are bound to the session identity on the server, not a member supplied by the UI. Only the organiser can propose or confirm. Accounts are persisted locally; sessions expire or are cleared on restart. The roster of 30, the time slots, and the clock are still synthetic and cannot run a real pilot yet.

This is a loopback-only identity prototype, not a deployed identity provider. Before hosting, use a managed identity flow or a reviewed auth service with HTTPS, durable sessions and rate limits appropriate for multiple clients, email ownership verification, and a shared transactional database. Do not copy real addresses or passwords into the sandbox.

## Shared Postgres ledger (local integration)

The authenticated group can now use Postgres. The four-person demo and open 30-person simulation stay local as before. The existing member-round file is not imported, overwritten, or deleted.

With Docker running, stop the FairSlot web server and use these PowerShell commands in the repository:

```powershell
docker compose up -d --wait postgres
$env:FAIRSLOT_DATABASE_URL = 'postgresql://fairslot:fairslot_dev_only@127.0.0.1:55432/fairslot'
npm.cmd run build
npm.cmd run db:migrate
$env:FAIRSLOT_TEST_DATABASE_URL = $env:FAIRSLOT_DATABASE_URL
npm.cmd test
npm.cmd start
```

Open `/login` using an existing dummy account. Configuring the database starts a separate authenticated demo round; initial votes from the file sandbox are not copied. Unset the database environment variable and restart to return to the file-backed round. The integration tests create and clean up their own groups. The Compose database and credentials are for loopback development only.

The schema stores immutable group commands and a revision head. A transaction locks the head, runs the same policy reducer, then writes both the event and the new revision. Concurrent votes by different members can apply to the same still-open proposal; stale organiser actions and votes for an invalidated proposal are rejected. Confirmation retries record one event. The prototype still uses local dummy credentials and process-local sessions. This is shared storage for votes, not a production authentication deployment, real calendar integration, or mail delivery.

## Event brief and cancellation

In the large-group sandbox or as the organiser of the signed-in group, **Edit event details** sets title, location, city, description, and optional per-person price in EUR. Once proposed, the brief is locked so a vote cannot silently apply to changed terms. Cancel an open or confirmed proposal with **Cancel event**, then confirm the cancellation. Old approvals cannot confirm that proposal, and the reminder check no longer targets it.

A cancellation shows a **fictional** shortlist. It checks same city, capacity for the full group, and description overlap, then ranks by description and distance from the original price. It uses no web search, maps, live prices or availability. Unknown price is not free. Choosing an alternative only copies its details into a new draft; a fresh proposal and votes are required.

The ranker is separate from the candidate source. A future search adapter should supply source links, timestamped price and capacity evidence, and unknown fields without inventing them. Do not send private event text to a search provider without deciding what information the group is comfortable sharing. No API key is needed for this fixture.

Signed-in members can also set **My availability** manually. The server binds changes to the signed-in account; other members do not see those per-slot choices. Changing availability for the proposed slot makes that proposal stale, requiring a fresh proposal and votes. This is the manual fallback, not a calendar integration.

## Optional Google Calendar free/busy

Manual availability works without credentials. For an explicitly opted-in local integration, configure a Google OAuth web application with `http://127.0.0.1:4178/api/v1/calendar/callback` as its authorized redirect URI. Set `FAIRSLOT_GOOGLE_CLIENT_ID` and `FAIRSLOT_GOOGLE_CLIENT_SECRET` locally before starting FairSlot; do not commit secrets. Open the app via its 127.0.0.1 URL and sign in to a dummy member. Click **Connect Google Calendar**, complete Google consent, then **Import busy times**. An organization may require approving the OAuth application before live testing.

The adapter requests the free/busy scope only. It queries the primary calendar and stores per-slot busy flags separately from manual choices, never event titles, raw intervals or calendar identifiers. It does not write calendar events. Access tokens stay in process memory and the prototype does not request refresh tokens. Signing out or clearing a link drops the local token. The active group's flags can be cleared with **Clear calendar link**; historical local ledger commands remain audit records of derived flags only. Revoking Google's grant itself is separate from disconnecting FairSlot.

A participant who imported flags must still have a live link when the organiser confirms. FairSlot rechecks the proposed time for imported calendars, fails closed if a provider is unavailable, and makes votes stale if the checked time changed. Do not treat this local prototype as a continuously synced or production calendar service. Provider tests use stubbed OAuth and free/busy responses; nothing uses a live account by default.

## Read-only planner and eval gate

Open the large-group sandbox or sign in and use **Compare times in your own words**. For example: “Find the fairest 45-minute slot, preferably Thursday, not Friday.” It can compare eligible 45-minute slots by fairness, earliest start, or potential attendance, and supports named weekdays, Lisbon-time limits, and minimum headcounts. Ambiguous or unsupported requests produce a clarification rather than silently dropping constraints. A shortlist is not a proposal and does not change any shared state.

The planner uses a bounded parser and the scheduler's aggregate eligible-slot data. It does not call an LLM or search engine, and it does not fetch calendar details. Its local evaluation is 36 versioned synthetic cases in `eval/planner.v1.json`; `npm run eval` prints pass/fail JSON and exits nonzero on any mismatch. `npm test` also tests the MCP handshake, authorization and read-only API behavior. The preconfigured GitHub Actions workflow runs the tests with Postgres after the repository is pushed; no workflow has run remotely yet.

Run `node dist/mcp.mjs` as a stdio subprocess from an MCP client (build first). The sole tool, `compare_slots`, uses fresh synthetic demo data only, with no credentials or write tools. Use Node.js 22 LTS for the full development toolchain. A future model adapter should produce validated structured constraints and be benchmarked against this local baseline before being enabled.

### Optional model wording drafts

The rules-based planner is always the default. To enable the **synthetic sandbox only**, set both `FAIRSLOT_MODEL_OPENAI_KEY` and `FAIRSLOT_MODEL_NAME` in your local environment before starting the server. Use a model that supports structured responses, and never put credentials in the repository or paste them into the interface.

When the deterministic planner cannot understand the wording, the optional button requires explicit opt-in and sends only the synthetic text to the [OpenAI Responses API](https://developers.openai.com/api/docs/guides/structured-outputs), with `store: false`. FairSlot does not send calendar data, event details from the database, attendee identifiers or votes. Keep the synthetic text free of personal information; the simple private-text guard is not a general redaction system. The adapter limits output, has a six-second timeout and permits at most 12 calls an hour per local process.

A returned draft must be parseable by the rules. Check the draft against the original request, then copy it into the request field and press **Compare times** yourself. No model output picks a slot or changes the round. The signed-in group and MCP both stay deterministic. Live model quality has not been measured; the included tests use a mocked provider and cover boundaries, not model accuracy.

### Automatic dummy reminders in a local test inbox

The earlier preview-only outbox still works without a worker. For a real capture test on localhost:

```powershell
docker compose --profile dummy-mail up -d mailpit
$env:FAIRSLOT_DUMMY_MAIL = '1'
npm.cmd start
```

Open the 30-person sandbox, propose a time, and advance its **simulated clock** by 24 hours. Every five seconds while FairSlot runs, the worker checks the dummy round, creates due reminders, then rechecks each recipient just before asking the local inbox to capture it. Open `http://127.0.0.1:58025` to see captured messages. Choose **Run reminder check** only if you want to generate a preview manually. The worker does not use real time to advance the dummy round, does not run in the background when FairSlot stops, and never uses addresses outside the generated `m01`–`m30` `example.invalid` roster.

The durable local capture log skips an already-started reminder after a restart. If the inbox is down, no attempt is consumed; if a send is attempted but its response is unclear, the worker records it for review instead of blindly resending. This prioritizes not sending duplicates over recovering an ambiguous dummy attempt. It is not a distributed queue or exactly-once mail delivery guarantee.

Leave `FAIRSLOT_DUMMY_MAIL` unset for preview-only mode. Set `FAIRSLOT_TEST_MAILPIT=1` with the local inbox running to include one real dummy-capture integration test; it appends exactly one test message and does not clear the inbox. This does not deliver email to a real address, and does not turn on reminders for the signed-in group.

## Optional live replacement search

After cancelling a proposal, the organizer can explicitly send public activity
keywords, city, a per-person budget and the group size to
[Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search).
The request does not include the original name, location or private notes, votes,
names, emails or calendar data. Use public keywords only. Results are source links,
not confirmed prices, availability or capacity. Search never books anything or
changes the calendar. Once details are verified, the organizer can enter a
replacement manually. This creates a draft with no inherited approvals. The
fictional shortlist remains available if search fails.

Put `TAVILY_API_KEY` in the ignored local `.env` next to `package.json`, or supply
it in the launching environment (which takes precedence); restart FairSlot.
Only the Tavily key is read from this file. No key is required for tests. The
server allows one in-flight request and eight attempts per hour, using basic
search with a 6.5 second timeout. No request is sent automatically.

## Find an establishment with Google Maps

The group organizer can use **Find an establishment** to search with only a
public service and area. FairSlot asks
[Places API (New) Text Search](https://developers.google.com/maps/documentation/places/web-service/text-search)
for at most five place IDs and opens the shortlist in Google Maps. It does not
retrieve, store or send place details to an LLM. No contact or booking occurs.
General Google Maps search is available even without a key.

Add `GOOGLE_MAPS_API_KEY` in the ignored local `.env` and restart FairSlot.
Use a server-side key for a Google Cloud project with Places API (New) enabled
and billing configured, and restrict it to that API. No request fires until
the user submits the form. There is one provider request in flight at a time
and a local limit of eight attempts an hour.

## Container sandbox

With Docker Desktop running, start the isolated app and database from the repo:

```powershell
docker compose --env-file .env.example -f compose.container.yaml up --build -d --wait
```

Open [the sandbox](http://127.0.0.1:4180/?group=large). The large demo board
remains the demo; the signed-in pilot stores its event ledger in the internal
Postgres database. To issue a dummy organizer invitation and then restart the
app so it reads the new invitation:

```powershell
docker compose --env-file .env.example -f compose.container.yaml exec app node dist/issue-invite.mjs m01
docker compose --env-file .env.example -f compose.container.yaml restart app
```

Visit `http://127.0.0.1:4180/register`, then sign in and open the pilot.
Stop the stack with `docker compose --env-file .env.example -f compose.container.yaml down`;
its named volumes persist. This does not touch the existing Windows file
stores or the other Compose stack. The image build copies only allowlisted
source files; it does not load or contain the local `.env`. No live providers
or mail transport are configured. The container runs as a non-root user.
This is a localhost demo, not a public deployment.

## Cancellation follow-up

When editing an event, enable **Automatically look for similar places** and save
the public service and neighbourhood. After the organizer records a cancellation
in FairSlot, it searches Google Places with only these two public fields.
Review the shortlist in Google Maps; it doesn't confirm distance, capacity, price
or appointment availability and may include the original establishment.

FairSlot records only the attempt count and status in local state, not the
returned Google links or provider details. A restart does not resend a search.
The organizer can explicitly start a new search if the attempt was interrupted,
failed, or its link is no longer in memory. Up to three attempts are allowed per
cancellation. This local attempt file assumes one app process per state directory.
This prototype does not watch merchants' notices, emails, or calendar events for
cancellations. The manual place finder remains available.

### Opt-in Maps-only Docker sandbox

The default Docker preview on port 4180 keeps all live providers off. To
try real place search and cancellation recovery, keep the Maps key in the
ignored `.env` and use the explicit opt-in launcher:

```powershell
npm.cmd run docker:maps
```

Open [the Maps sandbox](http://127.0.0.1:4181/?group=large). It has a separate
database and file state. The launcher passes only the Maps key to Compose;
[Compose mounts it as a secret](https://docs.docker.com/compose/how-tos/use-secrets/)
for the app service, not in the image or container environment. Gmail, Tavily,
calendar connections, model assistance and mail remain off here. Stop it with
`npm.cmd run docker:maps -- down` (data persists). The optional `smoke` argument
creates and cleans up its own synthetic test stack and makes one live Places call.

## Uploaded cancellation notices

For a confirmed appointment, use **Review a cancellation notice** to link the
original iCalendar invitation (.ics). Then upload a cancellation .ics. FairSlot
matches the same event UID and organizer, checks the start if present, and
requires a newer sequence number. It shows the appointment before asking you to
confirm. Confirmation uses the existing cancellation and optional Maps flow.

The notice is not proof of sender identity: only use files you trust. This first
version accepts one non-recurring timed UTC event, in a file of up to 12 KB.
No raw file, organizer address, or event UID is saved; only a reference
fingerprint, time and sequence are stored. No inbox is connected. The sample
files in `examples/calendar-notices` match the Thursday 14 January 2027, 19:00
Lisbon demo appointment.

## Rehearse a dummy pilot

Run `npm.cmd run rehearse` to exercise the real HTTP board in isolated, in-memory
20- and 30-person scenarios. Each checks approvals, due and deduplicated reminder
previews, reviewed .ics cancellation, one mocked Maps search, and a fresh
replacement draft. It does not read local app state, read a provider key, send
email, or make a live search. The signed-in ledger and Mailpit capture are
covered separately by the opt-in PostgreSQL and Mailpit tests.
