# Private FairSlot staging

Use this profile with dummy accounts only. It binds the app to the host's
loopback interface on port 4182. It opens no public HTTP port and publishes no
Postgres port. No email, Google Calendar, Places, Tavily, or model keys are
loaded. This is not a public URL for the pilot group.

## Run locally

Requires Node.js and current Docker Engine with Docker Compose V2. Run from
the repository root:

```sh
npm run docker:staging
npm run docker:staging:smoke
```

The smoke test creates a separate disposable project on port 4183 and removes
only that project's volumes. It verifies an invite, sign-in, permissions, a
vote surviving restart, and logs without account credentials. Neither the
regular demo nor its Postgres database is reused.

Open http://127.0.0.1:4182/pilot in a browser on the same machine. Issue an
invite with `npm run docker:staging -- invite m01` for the dummy organizer or
`m02` through `m30` for dummy participants. Give the test user the one-time
code privately. The invite command restarts the single app process to load
the new invite, which signs out existing sessions. Do not issue invites
mid-rehearsal. Passwords and invites are hashed; accounts and votes survive
restart. Session tokens do not. Use an arbitrary test password, never a real
account password.

Postgres gets a random credential stored in the checkout's ignored
`.fairslot-state/staging-db-password` (created with mode 0600 on Linux).
Protect the checkout, volumes and Docker access on the host. Docker admins
can inspect container environment variables. Do not run `compose config`
into logs, copy the secret to the repo, or treat this as production secret
management. Request logs contain a generated request ID, a route category,
method, status and elapsed time, not request payloads or credentials.
See them with `npm run docker:staging -- logs`.

Stop with `npm run docker:staging -- down`; data is retained. Do not delete
the DB credential while retaining the existing database volume.

## On an authorized AWS host

Use a dedicated EC2 instance already managed by Systems Manager, with Docker,
Compose V2 and Node.js. Do not open inbound rules for FairSlot, Postgres, or
SSH for this setup. Bring over reviewed source only, not a local .env, data
volume, or credentials. Run the same start and smoke checks on the host.
Use an IAM identity restricted to the intended staging instance for access.

From a client with the AWS CLI and Session Manager plugin:

```sh
aws ssm start-session --target YOUR_STAGING_INSTANCE --document-name AWS-StartPortForwardingSession --parameters '{ "portNumber":["4182"], "localPortNumber":["4182"] }'
```

Then use http://127.0.0.1:4182/pilot on that client. The HTTP connection is
only to localhost; transport to the instance is inside the authenticated SSM
session. Do not expose this profile through a public reverse proxy. Close
the tunnel when done. A normal mobile browser will not reach this endpoint
on its own; choosing access for real testers is a separate step.

References: [AWS Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html)
and [port-forwarding sessions](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html).
