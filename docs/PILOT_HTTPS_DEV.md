# Invite-only HTTPS application boundary

Integrated on the local Windows checkout with the event-owner, Lisbon
candidate-time, real-clock and post-lock deadline changes on December 25,
2026. This is an app-side, dummy-only mode; the existing AWS private staging
deployment and Compose configuration remain unchanged. No public URL exists.

## What the boundary does

With `FAIRSLOT_PILOT_ORIGIN` unset, local behavior is unchanged. For the future
dummy-only edge set the exact canonical viewer origin, for example
`https://fairslot.example.com` (no path, port or trailing slash). Startup
requires the existing providers-off staging profile. A separate pilot
configuration must pass this variable explicitly; use a fresh isolated
database and account volume. Enable `FAIRSLOT_PILOT_REAL_CLOCK=1` for custom
candidate times; legacy sample rounds remain simulated.

The edge must enforce TLS, forward the exact viewer Host and Origin plus
cookies, disable caching, and be the only route to the origin port. The app
does not trust X-Forwarded-Host or X-Forwarded-Proto. The health probe is
allowed only with a localhost Host from a loopback peer, not the public
hostname. Session cookies use Secure, HttpOnly and SameSite=Strict; allowed
viewer responses use no-store. Wrong hosts and nonmatching mutation origins
are rejected. Public routes are limited to the participant shell, assets,
invite registration, login/logout/session, board and read-only planner.

The signed-in board receives an explicit pilot flag. It hides calendar
links, dummy reminder settings, external venue search and fictional
replacement suggestions. The server independently blocks those routes and
synthetic replacement actions. Manual cancellation and owner-reviewed
replacement still work; no live provider call, email or booking happens.
Only the event owner may choose a proposal, and the quorum, current
availability and exact deadline still apply.

## Rehearse locally

```sh
npm test
npm run pilot:preflight
npm run pilot:https-rehearse
```

The optional TLS rehearsal requires OpenSSL 1.1.1+ on PATH, or an executable
path in `FAIRSLOT_TEST_OPENSSL`. It generates a disposable self-signed
certificate in an ignored directory, validates it in the test client only,
and starts a loopback HTTPS reverse proxy forwarding to an in-memory app.
It never installs a trust root, opens public ports, reads .env, or persists
dummy credentials. It verifies two independently authenticated sessions,
certificate validation, cookie flags, origin checks, no-store responses,
route isolation and logout. The ordinary HTTP contract suite tests the
owner-only actions, impersonation rejection and exact server deadline
behind the configured hostname. The live-Postgres lock race has now passed
in the separate Docker rehearsal below. Actual CloudFront/browser HTTPS
traversal still requires separate verification.

## Dedicated local Docker origin

A standalone profile, compose.https-pilot.yaml, uses its own Compose project,
image, Postgres volume, account/state volume and database password. It binds
only to 127.0.0.1:4184 by default, keeps Postgres internally networked, uses an
empty Compose env file, and sets the provider-off and real-clock flags.
It deliberately does not install or run a production TLS proxy.

On a machine with local Docker Desktop running, set the exact intended dummy
viewer origin (the domain below is only a placeholder):

```powershell
$env:FAIRSLOT_PILOT_ORIGIN = "https://fairslot.example.com"
npm.cmd run docker:https-pilot -- up
npm.cmd run docker:https-pilot -- invite m02
npm.cmd run docker:https-pilot -- down
```

Issue all dummy invitations before the rehearsal starts. The CLI stops the
web app before changing the file-based account store with a one-off
container, then starts the app again. All existing sessions are invalidated,
so use a maintenance window. Reissuing an invitation invalidates the old
code. To revoke an unused invitation or recover a registered dummy account:

```powershell
npm.cmd run docker:https-pilot -- revoke m02
npm.cmd run docker:https-pilot -- reset m02 --confirm-dummy-reset
```

Identity recovery invalidates the old credential and creates a new 24-hour
one-time code for the same member ID. It preserves any event ownership and
votes in the separate Postgres ledger; it never creates a new member or
confers organizer permissions. There is no public recovery endpoint and no
mail is sent. Only use this with verified dummy identities; a real
identity-recovery procedure and out-of-band verification are separate gates.

Do not share codes or point a real domain at this profile yet. A TLS proxy
must forward the exact viewer Host and Origin; direct access to the origin
port is not a participant entry point. The full isolated Docker check is:

```powershell
npm.cmd run docker:https-pilot:smoke
```

The smoke command creates a random disposable Compose project (port 4194 by
default), tests the actual PostgreSQL cutoff race, serialization and recovery,
then registers 30 dummy users, submits 29 concurrent votes, checks owner-only
confirmation and credential recovery preserving the confirmed round, and
removes only its own containers and volumes. It is not a hosted test. The
Compose configuration was verified, and 59 default tests passed (7 opt-in
skipped). On December 25 the Docker 28.2.2 engine recovered and the full
disposable smoke exited successfully: five database checks passed with none
skipped, including the actual queued-vote cutoff and idempotent confirmation.
All 30 dummy users registered, 29 concurrent votes were recorded, unauthorized
actions were rejected, the owner confirmed, and credential recovery preserved
the event owner, confirmed vote count and revision after app restart. The
disposable containers, networks and both volumes were removed. The test
used a local HTTP origin with the expected viewer headers; it did not traverse
CloudFront or exercise a real invitation, calendar or email.

Before deploying a participant-facing URL, verify edge-level throttling,
invite revocation/recovery, access from desktop and phone, actual proxy
header forwarding/cache behavior and rollback. Existing per-account
throttling and bounded hashing concurrency are not an edge DoS defense.
The current app uses dummy addresses and does not add a real roster or
send invitations. Real enrollment requires separate consent, invitation
distribution and retention decisions.

## Hosting budget gate

Compare CloudFront pay-as-you-go with VPC Origins before choosing a flat-rate
plan. The flat-rate Business tier is not a necessary consequence of choosing
VPC Origins. See https://aws.amazon.com/cloudfront/pricing/ and
https://aws.amazon.com/cloudfront/faqs/. Check current account allowances and
regional prices; the feature's lack of a separate surcharge does not make
the deployment free. Include EC2, volumes, backups, administration, release
delivery, egress, edge requests and logging/WAF. A required VPC internet
gateway attachment does not itself give the private origin outbound internet.
Compare private endpoints and prebuilt, checksummed image delivery before
choosing NAT. Document teardown and get explicit cost approval first.
