# ADR-0003: Hosting — Vercel + Supabase as starting candidate

- Status: **Proposed** (blueprint §3.2, §19; "candidate, validate region, cost, compliance")
- Date: 2026-11-20
- Decided by: pending product owner
- Blueprint refs: §3.3 (hosting region, residency, backup objectives), §13.4, §18.4, §19

## Context
Fast deployment path wanted for the pilot. Region, data residency, reliability, pricing and RPO/RTO
are not yet decided, and no paid service may be activated without explicit approval.

## Options considered
1. Vercel (web) + Supabase (database/auth/realtime).
2. Self-managed container hosting + managed Postgres.
3. Another managed platform.

## Decision
_Pending._ Proposed: start local-only (Supabase local stack in Docker) and create hosted projects
only when the product owner approves the plan, region and cost.

## Consequences
- Development and early spikes need no paid account.
- Separate hosted projects for staging and production, with separate secrets (blueprint §18.1).
- RPO/RTO and a tested restore are required before any pilot (blueprint §18.4).

## Evidence needed
Region/residency requirement for the pilot country; cost model at low/expected/peak load
(blueprint §13.4).

## Input from slice 03a (2026-12-07, not a decision)
The customer claim rate-limits by IP, device and branch (ADR-0006). Measured locally: a bare `next start` passes
the client's own `x-forwarded-for` through unchanged, so without a proxy in front a client can choose its per-IP
key (and drop the device cookie); the branch limit stays the hard backstop. `apps/web/src/modules/claims/client-ip.ts`
trusts the **last** `x-forwarded-for` entry, which is right behind exactly one proxy that sets or appends it
(Vercel, nginx and similar). The hosting decision must name the trusted client-IP header and update that one
function. Owner decision 2026-12-07: keep, document, defer to this ADR.

## Update 2026-12-10 (still Proposed)
Research for ADR-0004 found that **Vercel Hobby is limited to non-commercial personal use**, so it can host development and staging
only; a commercial pilot would need Vercel Pro (about $20 per user per month) or another host whose free terms allow commercial use
(not yet verified for any candidate). The background worker no longer depends on the web host (ADR-0004: Supabase-native). The
database side has its own pilot requirement: a Free Supabase project pauses after a week of low activity, so a pilot needs Pro
(about $25 a month). Both are paid services and need the owner's explicit approval, to be asked when a pilot restaurant exists.

