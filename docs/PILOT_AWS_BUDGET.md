# Hosted pilot: cost and access decision (December 25, 2026)

This is a proposal, not a deployment or an AWS quote. The existing private
Stockholm staging instance remains unchanged. The local Docker/Postgres
rehearsal passed on December 25. Public regional list prices have now been
verified; account-specific credits, taxes and actual usage remain unknown.
Obtain explicit approval before provisioning or opening participant access.

## Recommended topology

Use a separate, temporary dummy-only EC2 origin in a private Stockholm
subnet with encrypted gp3 storage and isolated Postgres/account volumes.
Use CloudFront pay-as-you-go VPC Origins directly to EC2, with no public
IP or direct internet ingress to the instance. The assigned CloudFront
domain avoids a domain purchase. Use WAF for rate-based login/register and
global protection; allowlist only participant APIs and static routes, require
viewer HTTPS, forward the exact Host, Origin and cookies to the origin, and
disable caching. Allow POST in the participant behavior and use a request
policy that preserves viewer Host rather than rewriting it to the private
origin DNS name. Verify login, owner actions and independent sessions via
the actual edge with zero cache TTLs and no session cookie replay. Viewer
HTTPS does not guarantee origin HTTPS: explicitly review the private-hop
protocol and certificate design before provisioning; the local self-signed
rehearsal certificate is not a production origin certificate. Use a fresh
pilot state, not the staging database.
Do not expose a sandbox, SSM, Postgres, or operator recovery via the edge.

Use a recent SSM Agent and the ssm and ssmmessages interface endpoints in
one AZ, plus an S3 gateway endpoint for private release delivery. Confirm
whether ec2messages is needed with the selected AMI/agent. Prepare a
checksummed image bundle and private artifact bucket (with scoped instance
read and separate deploy write access) rather than presuming a private
host can fetch GitHub, npm or Docker Hub. Verify bootstrap and package
delivery before closing provisioning access. Prove a cold boot with no
public egress from the private artifact bundle, including the PostgreSQL
image and Docker dependencies; do not rely on a first Docker Hub or
pull-through-cache pull. No NAT by default; if it is required, stop and
reprice. No new IAM scopes or changes to the existing
staging deployment role until reviewed. No real emails, calendar, provider
keys, real roster or data in this rehearsal.

## Planning envelope (USD, before tax)

Seven days / 168 hours, no commitment, no account credits assumed. For
comparison, 730 hours is a full month. These are public on-demand list
rates, not a binding AWS quote. The December 24 Stockholm EC2 catalog
confirms Linux shared-tenancy t3.small at $0.0216/hour (SKU
RZ2CPJT3JCVWXCQM), and gp3 at $0.0836/GB-month (H33YTQG3Y9XKNSF3).
The December 14 Stockholm AmazonVPC catalog confirms interface endpoints at
$0.0105/hour each and $0.01/GB for the first data tier. WAF through January
31 is $5 per ACL/month + $1/rule/month, prorated hourly, plus $0.60/million
requests. Plan for two ordinary rate-limit rules and 100,000 inspected
requests/week (roughly 430,000/month), no premium rules.

| Component | Unit rate/assumption | 7 days | 730 hours |
|---|---:|---:|---:|
| t3.small Linux x86 on demand | $0.0216/h | $3.63 | $15.77 |
| 20 GB gp3 | $0.0836/GB-month | $0.38 | $1.67 |
| Two SSM interface endpoints, one AZ | 2 x $0.0105/h | $3.53 | $15.33 |
| Basic WAF | ACL + 2 rules + request estimate | $1.67 | $7.26 |
| S3/release traffic, logging, snapshots, edge usage reserve | illustrative | $4.00 | $8.00 |
| **Estimated incremental total** | | **$13.21** | **$48.03** |

A third SSM interface endpoint would add about $1.76/week or $7.67/month;
no additional AZ, NAT, public IPv4, load balancer, premium WAF rules or
persistent AMI/snapshot planned. Specify T3 standard credits (not
unlimited) to avoid surplus credit charges; test the actual small host.
Restrict log retention and size; never log auth tokens or invite codes.
The reserve is an allowance, not a guaranteed charge. Account eligibility,
tax, excess traffic and retention can change the total. These figures
exclude private staging and unrelated account spend. AWS Budgets alerts
are not hard spending caps; use $10/$15 warning thresholds, stop/review
if projected spend exceeds $20, and teardown by day seven, sooner if
the dummy rehearsal passes.

Sources: [AWS regional EC2 price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-north-1/index.csv),
[Stockholm VPC price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonVPC/current/eu-north-1/index.json),
and [current WAF pricing](https://aws.amazon.com/waf/pricing/).
CloudFront pay-as-you-go VPC Origins has no distinct feature surcharge;
CloudFront free usage is shared across the account. The flat-rate Business
plan is not required for this work. WAF pricing changes February 1, 2027:
recheck before any longer real pilot. AWS links:

- [CloudFront prices and free tier](https://aws.amazon.com/cloudfront/pricing/)
- [CloudFront FAQ](https://aws.amazon.com/cloudfront/faqs/)
- [EC2 T3 examples](https://aws.amazon.com/ec2/instance-types/t3/)
- [EBS pricing](https://aws.amazon.com/ebs/pricing/)
- [PrivateLink pricing](https://aws.amazon.com/privatelink/pricing/)
- [VPC pricing (including S3 gateway endpoint)](https://aws.amazon.com/vpc/pricing/)
- [Current and upcoming WAF prices](https://aws.amazon.com/waf/pricing/)
- [WAF pricing change announcement](https://aws.amazon.com/blogs/security/introducing-aws-waf-simplified-pricing/)
- [Stockholm VPC Origin design](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-vpc-origins.html)
- [SSM VPC endpoints](https://docs.aws.amazon.com/systems-manager/latest/userguide/setup-create-vpc.html)
- [Origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html)

## Implementation and rollback sequence (not deployed)

1. Review the exact release from the current local checkout and build Linux
   amd64 images. Export FairSlot and PostgreSQL images, the pinned Docker
   engine/Compose dependencies or a proven base AMI, and checksums. Put
   only the reviewed bundle into a private encrypted S3 bucket; no .env,
   local state, credentials, provider keys or actual participants.
2. Provision a distinct, tagged pilot VPC/subnet and one t3.small on-demand
   instance with IMDSv2 and encrypted delete-on-termination volume. Attach
   the VPC internet gateway required by CloudFront without creating a
   public route, public IP, NAT or SSH ingress. Give its instance profile
   only SSM management and read access to the exact release objects. Use
   SSM control/data interface endpoints and S3 gateway routing; verify
   the selected AMI/agent and cold boot before opening the edge.
3. Build the production-specific Compose profile using the verified local
   profile as a baseline, but bind the origin listener ONLY to the
   instance's private address instead of localhost. Pin images and
   prevent pulls from the public internet. Keep Postgres internal. The
   app starts with a placeholder origin and edge disabled until the
   CloudFront-assigned hostname is known. Configure the exact origin and
   verify healthy before enabling the edge.
4. Create a pay-as-you-go CloudFront VPC Origin using the private EC2
   DNS name and the chosen private HTTP port. Restrict its security
   group to the CloudFront managed origin-facing source during creation,
   then to the VPC-origin service-managed security group. No direct
   public requests can reach EC2. Viewer HTTPS uses CloudFront's assigned
   certificate/domain; the proposed private hop is **HTTP**, not TLS,
   for this strictly dummy-only rehearsal. If end-to-end TLS is required
   for real users, use a separately verified origin certificate and DNS
   design; do not enroll real users on this temporary topology.
5. Associate two WAF rate rules before enabling edge traffic, set
   viewer safe methods/POST and disabled caching (zero TTL), preserve
   exact Host/Origin/cookies, disallow extra routes and do not cache
   authenticated errors or redirects. Verify the app's Host/Origin
   checks and secure session cookies through the actual endpoint.
   Plan a small test for shared-NAT accounts; do not bypass rate rules.
6. Rehearse 30 dummy sign-ins, 29 simultaneous votes, late cutoff,
   rejection of owner impersonation, owner-approved confirmation,
   persistence across restart, reset/revocation, privacy/isolation and
   desktop/mobile login. Check no external emails, calendars or providers.
   Record counts, latency and any failures without credentials or PII.
7. Terminate early once verified or after seven days: disable edge,
   remove CloudFront distribution and VPC origin, WAF rules/ACL, instance
   and both private interface endpoints, ephemeral volumes/artifacts and
   pilot-specific role/security resources, in dependency order. Do not
   delete existing FairSlot staging resources. Check by tagged inventory
   that no billable pilot resource remains. Account billing can lag;
   reconcile after charges post. The eventual real-participant pilot
   requires separate enrollment, privacy and spending approval.

## Railguard before actual hosting

Recommend a maximum seven-day dummy-only rehearsal budget target of $20
incremental before tax, subject to verified pricing and the explicit
approval of the final topology and spend. If the estimate exceeds that,
stop and review. Establish resource tagging, a dated disable/teardown
plan and rollback prior to deployment; alerts alone do not stop billing.
Disable CloudFront and remove the temporary origin, endpoints, instance,
unused volumes and artifacts at the end, following an approved teardown
plan. Confirm nothing remains chargeable. Do not alter the private staging
deployment. A hosted 30-account rehearsal and browser checks precede any
separate real roster and reminder approval.
