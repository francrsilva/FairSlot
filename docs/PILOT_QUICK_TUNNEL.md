# Temporary free HTTPS rehearsal

This is a dummy-only, disposable alternative to the proposed AWS HTTPS
pilot. It does not deploy to or modify AWS, existing staging, the regular
local app, router configuration, or real calendar/email/search providers.

Run on the PC with Docker Desktop running:

```powershell
npm.cmd run docker:quick-tunnel -- up
```

The script creates a randomly named Compose project with its own PostgreSQL
and account volumes, localhost port 4195, and a Cloudflare Quick Tunnel
connector from the official image (resolved to its digest). The connector
is attached only to the project app's loopback network, not the database
network, and has no host mounts, credentials or Docker socket. The app
uses the provider-off and invite-only HTTPS profile, and accepts only
the exact generated trycloudflare.com hostname and viewer Origin. The
database remains private. The tunnel carries public HTTPS traffic to the
dummy app over private Docker HTTP, not end-to-end TLS.

Once the hostname is assigned, the script tests anonymous access, blocked
routes, cross-origin rejection, secure no-store sessions, 30 independent
dummy sign-ins, 29 concurrent votes, owner authority and recovery through
the HTTPS URL. It closes the tested event and issues two fresh dummy
one-time invitations for manual testing. It never uses real addresses or
a real roster. Keep the invitations private; the URL itself is reachable
by anyone and is not an authentication mechanism.

To close the link and remove only this disposable project's synthetic
data, run:

```powershell
npm.cmd run docker:quick-tunnel -- down
```

The script tracks its random project in an ignored local state file. It
does not remove unrelated containers, images, networks or volumes. If
any test fails it tries to close the tunnel and clean up the exact project.
A new run after cleanup produces a new temporary URL.

Cloudflare Quick Tunnels are intended for development/test only, with no
uptime guarantee, up to 200 concurrent in-flight requests and no SSE.
They require the PC and tunnel process to remain running. Neither this
link nor the dummy credential flow is approved for real users or
production data. There is no AWS WAF in this free configuration.

[Official Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)