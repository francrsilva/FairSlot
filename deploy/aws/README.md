# Automatic deployment to private AWS staging

The **FairSlot checks** workflow deploys a push to this repository's `main`
only after both the application tests and Rust parity job succeed. An
operator can also run the same workflow manually from the Actions tab
with `main` selected; the same checks apply. Pull
requests and forks cannot deploy. The server verifies that the tested SHA
is still the tip of `main`, skips superseded runs, and serializes changes
with a host lock. The app remains loopback-only; this adds no inbound
network rule, public URL, permanent AWS access key, or live integration.

## Enable once

1. On the existing Stockholm host, install `deploy/aws/fairslot-deploy-staging.sh`
   as root at `/usr/local/sbin/fairslot-deploy-staging` with mode 0755. Keep
   the existing `/opt/fairslot-staging` checkout and its database credential
   as the initial rollback target. The deploy helper accepts only a full
   SHA and fetches only from this project's GitHub repository.
2. In AWS, reuse (or create if absent) the GitHub OIDC provider
   `https://token.actions.githubusercontent.com` with audience
   `sts.amazonaws.com`. Create a separate deploy role using the example
   trust and permissions documents in this directory; replace their
   placeholders with the actual AWS account and staging instance IDs. The
   trust example pins FairSlot's immutable GitHub owner and repository IDs.
   Do not grant the role generic shell documents, EC2 network operations,
   IAM writes, or access to other instances. 'GetCommandInvocation' is
   needed for polling and uses the AWS region condition.
3. Create the SSM Command document `FairSlot-DeployStaging` from
   `fairslot-ssm-document.json` in Stockholm. Confirm the agent supports
   ENV_VAR parameter interpolation (3.3.2746.0 or later). The workflow
   pins version 1. Treat document, helper, workflow and IAM policy changes
   as deployment access changes.
4. Protect `main` and review deploy/build-file changes. Push the reviewed
   staging changes and confirm the ordinary CI jobs pass. The deploy job
   stays skipped until both repository variables
   `FAIRSLOT_STAGING_ROLE_ARN` and `FAIRSLOT_STAGING_INSTANCE_ID` are set.
   These values are identifiers, not credentials. The next eligible push
   will use the GitHub OIDC token for temporary AWS access. To verify the
   current revision without making a new commit, run the workflow manually.
5. On the first enabled run, verify the revision reported by the deploy
   job and the loopback health response. If the role, document, or host
   isn't ready, remove a repository variable to disable automatic deploys.

Releases and the current revision marker live under `/opt/fairslot-cd`.
The Compose project and database volumes stay the same between releases.
An unhealthy release triggers a best-effort restart of the prior code
and the workflow remains failed. This does not roll back stored data or
SQL schema changes: any future migration in this path must be backward
compatible. A single-instance deployment can briefly interrupt the app
and sign testers out. Keep using dummy users only.

References: [GitHub OIDC for AWS](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services)
and [AWS Systems Manager document guidance](https://docs.aws.amazon.com/systems-manager/latest/userguide/documents-creating-content.html).
